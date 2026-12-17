import { createHash, randomUUID } from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import { channels, claim, connection, marketingRoute, saveConnection, update } from './marketing.mjs';
import { bufferMailingRoute } from './mailing-buffer.mjs';

const root = '/items/uvb_';
const workspaceCollection = root + 'mail_workspaces';
const agendaCollection = root + 'mail_agendas';
const sharesCollection = root + 'mail_shares';
const studio = 'studio';
const mexicoDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Mexico_City' });
const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const languages = ['es', 'en', 'zh'];
const localizedFields = ['title', 'date', 'venue', 'category', 'description'];
const textFields = ['subject', 'headline', 'preheader', 'eyebrow', 'body', 'bodyHtml', 'heroImage', 'cta', 'ctaUrl', 'sendWindow', 'segment', 'goal', 'lastVerified'];
const eventFields = ['title', 'date', 'venue', 'category', 'description', 'url', 'sourceLabel', 'imageUrl', 'posterUrl', 'socialText', 'month', 'sortDate'];
const brandingFields = ['accountLabel', 'fromName', 'fromEmail', 'replyTo', 'reservationUrl', 'websiteUrl', 'address', 'phone', 'heroImage'];
const sites = { reynosa: 'UVB Reynosa', tampico: 'UVB Tampico' };
const monthPattern = /^20\d{2}-(0[1-9]|1[0-2])$/;
const idPattern = /^[a-z0-9][a-z0-9-]{0,126}$/i;
const fail = (status, message) => Object.assign(new Error(message), { status, public: true });
const requireValue = (value, message = 'Vérifiez les données du mailing.', status = 400) => { if (!value) throw fail(status, message); };
const str = (value, max = 1500) => typeof value === 'string' ? value.slice(0, max) : '';
const strings = (value, keys, max = 1500) => Object.fromEntries(keys.filter(key => typeof value?.[key] === 'string').map(key => [key, str(value[key], max)]));
const timestamp = () => new Date().toISOString();
const currentMonth = () => mexicoDate.format(new Date()).slice(0, 7);
const digest = value => createHash('sha256').update(value).digest('hex');
const idQuery = id => '?filter[id][_eq]=' + encodeURIComponent(id) + '&limit=1';
const get = async (call, collection, id) => (await call(collection + idQuery(id)))[0];
const write = (call, collection, existing, data) => call(collection + (existing ? '/' + existing.id : ''), {
  method: existing ? 'PATCH' : 'POST', body: data,
});
const campaignMonth = campaign => {
  const index = months.indexOf(campaign?.month);
  return index >= 0 && Number.isInteger(campaign.year) ? `${campaign.year}-${String(index + 1).padStart(2, '0')}` : '';
};
const https = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
};
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function normalizedCampaign(campaign) {
  requireValue(idPattern.test(campaign?.id ?? '') && monthPattern.test(campaignMonth(campaign)));
  const events = Array.isArray(campaign.events) ? campaign.events.slice(0, 80).map(event => {
    requireValue(idPattern.test(event?.id ?? ''));
    return { id: event.id, ...Object.fromEntries(eventFields.map(key => [key, str(event[key], 5000)])) };
  }) : [];
  return {
    id: campaign.id, month: campaign.month, year: campaign.year, ...strings(campaign, textFields, 100000),
    status: ['DRAFT', 'SAVED', 'MAILCHIMP'].includes(campaign.status) ? campaign.status : 'DRAFT',
    events, highlights: Array.isArray(campaign.highlights) ? campaign.highlights.slice(0, 15).map(value => str(value, 500)) : [],
    mailchimp: { campaignType: 'regular', utmCampaign: str(campaign.mailchimp?.utmCampaign, 100), tags: ['newsletter'], mergeTags: {} },
  };
}

function legacyCampaign(row) {
  const key = /^(20\d{2}-\d{2})/.exec(row.date_created ?? '')?.[1] ?? currentMonth();
  return {
    id: row.id, month: months[Number(key.slice(5)) - 1], year: Number(key.slice(0, 4)), status: 'DRAFT',
    headline: row.title, subject: row.title, bodyHtml: row.body,
    body: sanitizeHtml(row.body.replace(/<br\s*\/?\s*>/gi, '\n'), { allowedTags: [], allowedAttributes: {} }),
  };
}

async function readSettings(call) {
  const [record, mail, social, marketing, legacy] = await Promise.all([
    get(call, workspaceCollection, studio),
    connection(call, 'mailchimp'),
    connection(call, 'buffer'),
    marketingRoute('/api/marketing/connections', 'GET', call),
    call(root + 'campaigns?limit=250&fields=id,title,body,status&sort=title'),
  ]);
  const stored = record?.body ?? {};
  const campaigns = stored.newsletterCampaigns ?? [];
  const known = new Set(campaigns.map(row => row.id));
  return {
    provider: 'MAILCHIMP', ...stored, revision: record?.revision ?? 0,
    newsletterCampaigns: [...campaigns, ...legacy.filter(row => !known.has(row.id)).map(legacyCampaign)],
    mailchimp: { apiKey: '', serverPrefix: mail.serverPrefix ?? '', audienceId: mail.audienceId ?? '', configured: Boolean(mail.apiKey) },
    buffer: { apiKey: '', organizationId: social.organization ?? '', configured: Boolean(social.token) },
    smtpConfigured: marketing.smtp,
  };
}

async function saveSettings(call, settings) {
  requireValue(settings && Array.isArray(settings.newsletterCampaigns) && settings.newsletterCampaigns.length <= 300);
  const record = await get(call, workspaceCollection, studio);
  requireValue(settings.revision === (record?.revision ?? 0), 'Ce workspace a changé. Rechargez le studio avant de sauvegarder.', 409);
  const campaigns = settings.newsletterCampaigns.map(normalizedCampaign);
  requireValue(new Set(campaigns.map(row => row.id)).size === campaigns.length);
  const body = {
    ...record?.body, ...strings(settings, brandingFields),
    gallery: Array.isArray(settings.gallery) ? settings.gallery.map(https).filter(Boolean).slice(0, 12) : [],
    newsletterCampaigns: campaigns,
  };
  if (settings.mailchimp) {
    const existing = await connection(call, 'mailchimp');
    const apiKey = str(settings.mailchimp.apiKey, 400).trim() || existing.apiKey;
    const serverPrefix = str(settings.mailchimp.serverPrefix, 20).trim().toLowerCase() || apiKey?.match(/-(us\d{1,3})$/i)?.[1]?.toLowerCase() || '';
    const audienceId = str(settings.mailchimp.audienceId, 100).trim();
    if (apiKey) {
      requireValue(/^us\d{1,3}$/.test(serverPrefix), 'Indiquez le préfixe serveur Mailchimp, par exemple us21.');
      if (apiKey !== existing.apiKey || serverPrefix !== existing.serverPrefix || audienceId !== existing.audienceId) {
        await saveConnection(call, 'mailchimp', { apiKey, serverPrefix, audienceId });
      }
    }
  }
  if (settings.buffer) {
    const existing = await connection(call, 'buffer');
    const next = {
      token: str(settings.buffer.apiKey, 1000).trim() || existing.token,
      organization: str(settings.buffer.organizationId, 150).trim(),
    };
    if (next.token && (next.token !== existing.token || next.organization !== (existing.organization ?? ''))) {
      const { organization } = await channels(next);
      await saveConnection(call, 'buffer', { ...next, organization: organization.id });
    }
  }
  await write(call, workspaceCollection, record, { id: studio, body, revision: (record?.revision ?? 0) + 1 });
  return readSettings(call);
}

const documents = new Set(['div', 'h1', 'h2', 'h3', 'span', 'hr', 'table', 'tbody', 'thead', 'tr', 'td', 'th', 'img', 'center']);
function newsletterHtml(value, keepUnsubscribe = false) {
  const html = sanitizeHtml(str(value, 700000), {
    allowedTags: [...new Set([...sanitizeHtml.defaults.allowedTags, ...documents])],
    allowedAttributes: { '*': ['class', 'style', 'lang'], a: ['href', 'target', 'rel'], img: ['src', 'alt', 'width', 'height'], table: ['width', 'align', 'cellpadding', 'cellspacing', 'role', 'border'], td: ['width', 'align', 'colspan', 'valign'] },
    allowedSchemes: ['https', 'mailto'],
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: {
          href: keepUnsubscribe && attribs.href === '*|UNSUB|*' ? '*|UNSUB|*' : https(attribs.href) || (/^mailto:[^\s@]+@[^\s@]+$/.test(attribs.href ?? '') ? attribs.href : ''),
          target: '_blank', rel: 'noopener noreferrer',
        },
      }),
      img: (tagName, attribs) => ({ tagName, attribs: { ...attribs, src: https(attribs.src) } }),
    },
    exclusiveFilter: info => info.tag === 'img' && !info.attribs.src,
    allowedStyles: {
      '*': Object.fromEntries(['background', 'background-color', 'border', 'border-top', 'border-radius', 'color', 'display', 'font-family', 'font-size', 'font-weight', 'height', 'letter-spacing', 'line-height', 'margin', 'max-width', 'padding', 'text-align', 'text-decoration', 'text-transform', 'vertical-align', 'width'].map(key => [key, [/^[#a-z\d., %'"-]+$/i]])),
    },
  });
  return keepUnsubscribe ? html : html.replace(/\*\|[^|]*\|\*/g, '');
}

const publicDocument = (title, body, lang = 'es') => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title><style>body{margin:0;background:#f4ead7;color:#183129;font-family:system-ui}img{max-width:100%;height:auto}main{max-width:72ch;margin:auto;padding:2rem}article{padding:1rem 0;border-top:1px solid #bbb}nav{display:flex;gap:1rem}a{color:inherit}@media(max-width:600px){td.stack{display:block;width:100%!important}td.pad{padding:20px!important}h1.hero-title{font-size:30px!important}}</style></head><body>${body}</body></html>`;

const summary = row => ({ id: row.id, campaignId: row.reference, monthKey: row.month_key, updatedAt: row.body.updatedAt });
async function publish(call, data) {
  const campaign = normalizedCampaign(data?.campaign);
  requireValue(data.campaignId === campaign.id && campaign.headline?.trim() && campaign.subject?.trim(), 'Complétez le titre et le sujet.');
  requireValue(campaign.body?.trim() || campaign.bodyHtml?.trim() || campaign.events.length > 0, 'Ajoutez le contenu du bulletin ou un événement avant publication.');
  requireValue(typeof data.html === 'string' && data.html.length > 20);
  const month = campaignMonth(campaign);
  const [previous] = await call(sharesCollection + '?filter[kind][_eq]=newsletter&filter[reference][_eq]=' + encodeURIComponent(campaign.id) + '&limit=1');
  const html = newsletterHtml(data.html);
  const row = await write(call, sharesCollection, previous, {
    id: previous?.id ?? randomUUID(), kind: 'newsletter', reference: campaign.id,
    month_key: previous?.month_key ?? month, body: { html, title: campaign.headline, updatedAt: timestamp() },
  });
  return summary(row);
}

function agendaValidation(events, monthKey) {
  const complete = Object.fromEntries(languages.map(lang => [lang, events.length > 0]));
  const issues = events.length ? [] : ['Ajoutez au moins un événement.'];
  for (const event of events) {
    const date = new Date(event.sortDate + 'T12:00:00Z');
    const name = event.title.es || 'Événement';
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== event.sortDate || event.sortDate.slice(0, 7) !== monthKey) issues.push(name + ' · Date hors de ce mois.');
    if (!event.url) issues.push(name + ' · Lien officiel HTTPS requis.');
    for (const lang of languages) {
      if (localizedFields.every(key => event[key][lang])) continue;
      complete[lang] = false;
      issues.push(name + ' · ' + lang.toUpperCase() + ' incomplet.');
    }
  }
  return { languages: complete, issues };
}

function agendaRecord(month, draft, approved) {
  const status = !approved ? 'DRAFT' : month > currentMonth() ? 'SCHEDULED' : month < currentMonth() ? 'ARCHIVED' : 'LIVE';
  const events = draft?.body.events ?? [];
  return {
    monthKey: month, events, status, campaignId: draft?.body.campaignId ?? '',
    updatedAt: draft?.body.updatedAt ?? null, approvedAt: approved?.body.updatedAt ?? null,
    hasPendingChanges: Boolean(approved && draft?.body.updatedAt !== approved.body.draftUpdatedAt),
    validation: agendaValidation(events, month),
  };
}

async function agendaRoute(call, url, method, payload) {
  const site = url.searchParams.get('agendaId');
  const month = url.searchParams.get('month');
  if (method === 'GET' && !site && !month) {
    const approved = await call(sharesCollection + '?filter[kind][_eq]=agenda&limit=-1&sort=month_key');
    return Object.entries(sites).map(([id, name]) => ({
      id, siteKey: id, name, origin: new URL(process.env.STUDIO_URL).origin, path: '/agenda/' + id + '/',
      months: approved.filter(row => row.reference === id).map(row => agendaRecord(row.month_key, null, row)),
    }));
  }
  requireValue(Object.hasOwn(sites, site) && monthPattern.test(month ?? ''));
  const id = site + '-' + month;
  let [draft, approved] = await Promise.all([get(call, agendaCollection, id), get(call, sharesCollection, id)]);
  if (method === 'GET') return agendaRecord(month, draft, approved);
  requireValue((payload?.expectedUpdatedAt || null) === (draft?.body.updatedAt ?? null), 'L’agenda a changé. Rechargez sa préparation.', 409);
  if (method === 'PUT') {
    requireValue(Array.isArray(payload.events) && payload.events.length <= 80 && idPattern.test(payload.campaignId ?? ''));
    const events = payload.events.map(event => {
      requireValue(idPattern.test(event?.id ?? ''));
      return {
        id: event.id, sortDate: str(event.sortDate, 10), sortTime: str(event.sortTime, 5), url: https(event.url),
        sourceLabel: str(event.sourceLabel), imageUrl: https(event.imageUrl), imageWidth: 720, imageHeight: 450,
        ...Object.fromEntries(localizedFields.map(key => [key, Object.fromEntries(languages.map(lang => [lang, str(event[key]?.[lang], 2000).trim()]))])),
      };
    });
    draft = await write(call, agendaCollection, draft, { id, body: { events, campaignId: payload.campaignId, updatedAt: timestamp() } });
  } else if (method === 'POST' && url.searchParams.get('action') === 'approve') {
    requireValue(draft && !agendaValidation(draft.body.events, month).issues.length, 'Complétez les trois versions de l’agenda avant validation.');
    requireValue(month >= currentMonth(), 'Choisissez le mois en cours ou un mois à venir.');
    const newsletter = payload.newsletter;
    if (newsletter?.campaignId === draft.body.campaignId && (newsletter.campaign?.body?.trim() || newsletter.campaign?.bodyHtml?.trim() || newsletter.campaign?.events?.length)) {
      await publish(call, newsletter);
    }
    const body = { events: draft.body.events, draftUpdatedAt: draft.body.updatedAt, updatedAt: timestamp() };
    approved = await write(call, sharesCollection, approved, { id, kind: 'agenda', month_key: month, reference: site, body });
  } else throw fail(404, 'Agenda indisponible.');
  return agendaRecord(month, draft, approved);
}

async function mailchimp(call, method, path, body) {
  const config = await connection(call, 'mailchimp');
  requireValue(config.apiKey && /^us\d{1,3}$/.test(config.serverPrefix ?? '') && /^[a-z0-9]+$/i.test(config.audienceId ?? ''), 'Connectez le compte Mailchimp et choisissez l’audience UVB.', 409);
  const endpoint = path.replace(':audience', config.audienceId);
  const response = await fetch(`https://${config.serverPrefix}.api.mailchimp.com/3.0${endpoint}`, {
    method, headers: { Authorization: 'Basic ' + Buffer.from('uvb:' + config.apiKey).toString('base64'), 'Content-Type': 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(15000), body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw fail(502, 'Mailchimp a refusé cette opération (' + response.status + '). Vérifiez l’audience et l’adresse expéditrice.');
  return response.json().catch(() => ({}));
}

async function draftMailchimp(call, payload) {
  const record = await get(call, workspaceCollection, studio);
  const setup = record?.body;
  const campaign = setup?.newsletterCampaigns.find(row => row.id === payload?.campaignId);
  requireValue(campaign && str(campaign.subject).trim() && str(payload.html, 700000).length > 20, 'Enregistrez la campagne avec son sujet.');
  const config = await connection(call, 'mailchimp');
  const from = setup.replyTo || setup.fromEmail;
  requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from ?? '') && setup.fromName, 'Renseignez l’expéditeur Mailchimp de l’UVB.');
  const key = digest('crm-mailchimp:' + config.serverPrefix + ':' + config.audienceId + ':' + campaign.id);
  const previous = await get(call, root + 'deliveries', key);
  let remoteId = previous?.remote_id;
  if (remoteId) {
    requireValue(/^[a-z0-9]+$/i.test(remoteId));
    const remote = await mailchimp(call, 'GET', '/campaigns/' + remoteId);
    requireValue(remote.status === 'save', 'Cette campagne Mailchimp a déjà été programmée ou envoyée.', 409);
    await mailchimp(call, 'PATCH', '/campaigns/' + remoteId, { settings: { subject_line: campaign.subject, preview_text: campaign.preheader || '', from_name: setup.fromName, reply_to: from } });
  } else {
    await mailchimp(call, 'GET', '/lists/:audience');
    requireValue(await claim(call, key, { provider: 'mailchimp', reference: campaign.id, target: config.audienceId }), 'Vérifiez le brouillon dans Mailchimp avant de réessayer.', 409);
    try {
      const remote = await mailchimp(call, 'POST', '/campaigns', {
        type: 'regular', recipients: { list_id: config.audienceId },
        settings: { title: str(payload.campaignTitle, 150), subject_line: campaign.subject, preview_text: campaign.preheader || '', from_name: setup.fromName, reply_to: from },
      });
      remoteId = remote.id;
      requireValue(/^[a-z0-9]+$/i.test(remoteId ?? ''), 'Mailchimp n’a pas confirmé le brouillon.', 502);
      await update(call, key, { status: 'draft', remote_id: remoteId });
    } catch (error) {
      // An ambiguous creation must be reconciled before another attempt.
      await update(call, key, { status: 'review' }).catch(() => {});
      throw error;
    }
  }
  await mailchimp(call, 'PUT', '/campaigns/' + remoteId + '/content', {
    html: publicDocument(campaign.headline, newsletterHtml(payload.html, true)),
    plain_text: str(payload.plainText, 100000),
  });
  await write(call, workspaceCollection, record, { revision: record.revision + 1, body: {
    ...setup, newsletterCampaigns: setup.newsletterCampaigns.map(row => row.id === campaign.id ? { ...row, status: 'MAILCHIMP' } : row),
  } });
  return { campaignId: remoteId, status: 'draft' };
}

export async function mailingRoute(url, method, call, payload) {
  const path = url.pathname.slice('/api/mailing'.length);
  if (path === '/tenant/settings' && method === 'GET') return { settings: { marketingSetup: await readSettings(call) } };
  if (path === '/tenant/settings' && method === 'PATCH') return { settings: { marketingSetup: await saveSettings(call, payload?.marketingSetup) } };
  if (path === '/publications' && method === 'GET') return (await call(sharesCollection + '?filter[kind][_eq]=newsletter&sort=-month_key&limit=-1')).map(summary);
  if (path === '/publications' && method === 'POST') return publish(call, payload);
  if (path === '/website-agendas') return agendaRoute(call, url, method, payload);
  if (path === '/tenant/newsletter/mailchimp/test' && method === 'POST') {
    const audience = await mailchimp(call, 'GET', '/lists/:audience');
    return { healthStatus: audience.name || 'UVB' };
  }
  if (path === '/tenant/newsletter/mailchimp/draft' && method === 'POST') return draftMailchimp(call, payload);
  if (path.startsWith('/tenant/social/buffer/')) return bufferMailingRoute(path.split('/').slice(4).join('/'), method, call, payload, {
    readCampaigns: async () => (await get(call, workspaceCollection, studio))?.body.newsletterCampaigns ?? [],
    currentMonth, campaignMonth,
  });
  throw fail(404, 'Route Mailing introuvable.');
}

export async function publicMailingPage(call, url) {
  const share = url.pathname.match(/^\/agenda\/(20\d{2}-\d{2})\/([a-f0-9-]{36})\/?$/i);
  const agenda = url.pathname.match(/^\/agenda\/(reynosa|tampico)\/?$/);
  if (share) {
    const row = await get(call, sharesCollection, share[2]);
    if (row?.kind === 'newsletter' && row.month_key === share[1]) return { status: 200, html: publicDocument(row.body.title, row.body.html) };
  }
  if (agenda) {
    const site = agenda[1];
    const lang = languages.includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : 'es';
    const title = { es: 'Agenda', en: 'Events', zh: '活动' }[lang] + ' · ' + sites[site];
    const row = await get(call, sharesCollection, site + '-' + currentMonth());
    const events = (row?.body.events ?? []).slice().sort((left, right) => (left.sortDate + left.sortTime).localeCompare(right.sortDate + right.sortTime));
    const cards = events.map(event => `<article><p>${escape(event.category[lang])} · ${escape(event.date[lang])}</p><h2><a href="${escape(event.url)}">${escape(event.title[lang])}</a></h2><p>${escape(event.venue[lang])}</p>${event.imageUrl ? `<img src="${escape(event.imageUrl)}" alt="" width="720" loading="lazy">` : ''}<p>${escape(event.description[lang])}</p></article>`).join('');
    const nav = '<nav aria-label="Languages">' + languages.map(code => `<a href="?lang=${code}">${{ es: 'Español', en: 'English', zh: '中文' }[code]}</a>`).join('') + '</nav>';
    const empty = { es: 'Aún no hay eventos publicados para este mes.', en: 'No events have been published for this month yet.', zh: '本月暂无已发布的活动。' }[lang];
    return { status: 200, html: publicDocument(title, `<main><h1>${escape(title)}</h1>${nav}${cards || `<p>${empty}</p>`}</main>`, lang) };
  }
  return { status: 404, html: publicDocument('UVB', '<main><h1>Publicación no disponible</h1></main>') };
}
