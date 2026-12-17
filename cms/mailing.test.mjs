import test from 'node:test';
import assert from 'node:assert/strict';
import { mailingRoute, publicMailingPage } from './mailing.mjs';

function directusFixture() {
  const tables = new Map();
  return async (endpoint, { method = 'GET', body } = {}) => {
    const url = new URL(endpoint, 'https://directus.example');
    const [, , collection, id] = url.pathname.split('/');
    if (!tables.has(collection)) tables.set(collection, new Map());
    const rows = tables.get(collection);
    if (method === 'GET') {
      if (id) return structuredClone(rows.get(id));
      return structuredClone([...rows.values()].filter(row => [...url.searchParams].every(([key, value]) => {
        const field = key.match(/^filter\[(\w+)\]\[_eq\]$/)?.[1];
        return !field || row[field] === value;
      })));
    }
    const row = { ...rows.get(id), ...structuredClone(body) };
    rows.set(id || row.id, row);
    return structuredClone(row);
  };
}

const studio = 'https://studio.example';
const request = (call, path, method = 'GET', body) => mailingRoute(new URL('/api/mailing' + path, studio), method, call, body);
const sample = {
  id: 'month-2026-12', month: 'Diciembre', year: 2026, headline: 'Aprender en UVB',
  subject: 'Agenda UVB', body: 'Primera versión', events: [],
};

test('saves CRM campaigns with revision checks and preserves incoming MindMap drafts', async () => {
  const call = directusFixture();
  await call('/items/uvb_campaigns', { method: 'POST', body: { id: 'plan-editorial', title: 'Idea pendiente', body: 'Primera línea<br>Más detalle' } });
  const settings = (await request(call, '/tenant/settings')).settings.marketingSetup;
  assert.equal(settings.newsletterCampaigns[0].id, 'plan-editorial');
  assert.equal(settings.newsletterCampaigns[0].body, 'Primera línea\nMás detalle');
  const result = await request(call, '/tenant/settings', 'PATCH', { marketingSetup: { revision: 0, newsletterCampaigns: [sample] } });
  assert.equal(result.settings.marketingSetup.revision, 1);
  await assert.rejects(request(call, '/tenant/settings', 'PATCH', { marketingSetup: { revision: 0, newsletterCampaigns: [] } }), { status: 409 });
  const saved = (await request(call, '/tenant/settings')).settings.marketingSetup;
  assert.equal(saved.newsletterCampaigns.length, 2);
  assert.equal(saved.newsletterCampaigns[0].headline, sample.headline);
  assert.equal(saved.mailchimp.apiKey, '');
  assert.equal(saved.buffer.apiKey, '');
});

test('keeps share URLs stable and exposes only the sanitized published snapshot', async () => {
  const call = directusFixture();
  const payload = { campaignId: sample.id, campaign: sample, html: '<table><tr><td>Primera versión</td></tr></table><script>invisible()</script>' };
  const share = await request(call, '/publications', 'POST', payload);
  const url = new URL('/agenda/' + share.monthKey + '/' + share.id, studio);
  const original = await publicMailingPage(call, url);
  assert.equal(original.status, 200);
  assert.match(original.html, /Primera versión/);
  assert.doesNotMatch(original.html, /invisible|<script/i);
  await request(call, '/tenant/settings', 'PATCH', { marketingSetup: { revision: 0, newsletterCampaigns: [{ ...sample, body: 'Cambio privado' }] } });
  assert.doesNotMatch((await publicMailingPage(call, url)).html, /Cambio privado/);
  const updated = await request(call, '/publications', 'POST', { ...payload, html: '<p>Nueva versión pública</p><img src="http://private.example/avatar.png">' });
  assert.equal(updated.id, share.id);
  const publicPage = await publicMailingPage(call, url);
  assert.match(publicPage.html, /Nueva versión pública/);
  assert.doesNotMatch(publicPage.html, /private.example/);
});

test('validates the three agenda languages and leaves the live month private until approval', async () => {
  const call = directusFixture();
  const month = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Mexico_City' }).format(new Date()).slice(0, 7);
  const path = '/website-agendas?agendaId=reynosa&month=' + month;
  const page = new URL('/agenda/reynosa/?lang=en', studio);
  const localized = { es: 'Orientación', en: 'Orientation', zh: '入学指导' };
  const event = { id: 'event-1', sortDate: month + '-02', url: 'https://uvb.example/orientation',
    title: localized, date: localized, venue: localized, category: localized, description: localized };
  const incomplete = await request(call, path, 'PUT', { campaignId: sample.id, events: [{ ...event, title: { es: localized.es } }] });
  await assert.rejects(request(call, path + '&action=approve', 'POST', { expectedUpdatedAt: incomplete.updatedAt }), { status: 400 });
  const draft = await request(call, path, 'PUT', { campaignId: sample.id, expectedUpdatedAt: incomplete.updatedAt, events: [event] });
  assert.doesNotMatch((await publicMailingPage(call, page)).html, /Orientation/);
  const approved = await request(call, path + '&action=approve', 'POST', { expectedUpdatedAt: draft.updatedAt });
  assert.equal(approved.status, 'LIVE');
  assert.match((await publicMailingPage(call, page)).html, /Orientation/);
  assert.doesNotMatch((await publicMailingPage(call, new URL('/agenda/tampico/?lang=en', studio))).html, /Orientation/);
});
