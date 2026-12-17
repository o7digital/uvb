import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { directusClient } from './directus.mjs';
import { pageId } from './content.mjs';
import { studioPages } from '../astro/src/official/catalog.mjs';

const url = 'https://directus-dev-ab5ce578.up.railway.app';
const access = JSON.parse(await readFile(homedir() + '/.local/share/uvb-studio/access.json', 'utf8'));
const api = directusClient(url, access.adminToken);
const field = (field, type = 'string', schema = {}, meta = {}) => ({
  field, type, schema: { is_nullable: true, ...schema },
  meta: { interface: { text: 'input-rich-text-html', json: 'input-code', timestamp: 'datetime' }[type] ?? 'input', ...meta },
});
const id = field('id', 'string', { is_primary_key: true, is_nullable: false, max_length: 128 });
const state = field('status', 'string', { default_value: 'draft', is_nullable: false });
const serial = field('revision', 'integer', { default_value: 0, is_nullable: false });
const definitions = {
  uvb_pages: ['description', 'Páginas del sitio', [field('path'), field('title'), field('draft', 'json'), serial]],
  uvb_publications: ['public', 'Contenido para la vista previa', [field('published', 'json')]],
  uvb_campaigns: ['mail', 'Boletín · campañas', [field('title'), field('body', 'text'), state]],
  uvb_subscribers: ['group', 'Boletín · suscriptores', [field('email', 'string', { is_unique: true, is_nullable: false }), field('source'), field('consented_at', 'timestamp'), field('status', 'string', { default_value: 'subscribed' })]],
  uvb_social_profiles: ['hub', 'Redes · perfiles', [field('platform'), field('url')]],
  uvb_social_drafts: ['edit_note', 'Redes · borradores', [field('title'), field('platform'), field('body', 'text'), state]],
  uvb_editorial: ['account_tree', 'Mapa mental · documentos', [field('kind'), field('title'), field('body', 'json'), serial]],
  uvb_deliveries: ['outbox', 'Historial de envíos', [field('provider'), field('reference'), field('target'), state, field('remote_id'), field('created', 'timestamp')]],
  uvb_newsletter_optouts: ['unsubscribe', 'Boletín · bajas', [field('created', 'timestamp')]],
  uvb_mail_workspaces: ['mail', 'Mailing · editor CRM', [field('body', 'json'), serial]],
  uvb_mail_agendas: ['event', 'Mailing · agendas en preparación', [field('body', 'json')]],
  uvb_mail_shares: ['public', 'Mailing · agendas y boletines publicados', [field('kind'), field('month_key'), field('reference'), field('body', 'json')]],
  uvb_mail_buffer: ['hub', 'Mailing · enlaces Buffer', [field('organization'), field('body', 'json')]],
  uvb_connections: ['key', 'Credenciales cifradas', [field('secret', 'text')]],
};

const existing = await api('/collections');
for (const [collection, [icon, label, fields]] of Object.entries(definitions)) {
  if (existing.some(row => row.collection === collection)) continue;
  await api('/collections', { method: 'POST', body: {
    collection, schema: {}, fields: [id, ...fields],
    meta: { icon, accountability: 'all', translations: [{ language: 'es-ES', translation: label }] },
  } });
}
await api('/settings', { method: 'PATCH', body: { project_name: 'UVB Studio', project_color: '#076838', default_language: 'es-ES' } });

async function seed(collection, items) {
  const rows = await api('/items/' + collection + '?fields=id&limit=100');
  const known = new Set(rows.map(row => row.id));
  const missing = items.filter(row => !known.has(row.id));
  if (missing.length) await api('/items/' + collection, { method: 'POST', body: missing });
}
await seed('uvb_pages', Object.entries(studioPages).map(([path, page]) => ({
  id: pageId(path), path, title: page.title, draft: {}, published: {}, revision: 0,
})));
await seed('uvb_social_profiles', [
  ['facebook', 'Facebook', 'https://www.facebook.com/univalledelbravo/'],
  ['instagram', 'Instagram', 'https://www.instagram.com/univalledelbravo/'],
  ['tiktok', 'TikTok', 'https://www.tiktok.com/@univalledelbravo'],
  ['linkedin', 'LinkedIn', 'https://www.linkedin.com/company/universidadvalledelbravo'],
].map(([id, platform, url]) => ({ id, platform, url })));

async function service(name, token, grants) {
  const named = '?filter[name][_eq]=' + encodeURIComponent(name);
  const [existingPolicy] = await api('/policies' + named);
  const policy = existingPolicy ?? await api('/policies', { method: 'POST', body: { name, app_access: false, admin_access: false } });
  const permissions = await api('/permissions?filter[policy][_eq]=' + policy.id);
  for (const [collection, action, fields] of grants) {
    if (!permissions.some(row => row.collection === collection && row.action === action)) {
      await api('/permissions', { method: 'POST', body: { collection, action, fields, policy: policy.id } });
    }
  }
  const [existingRole] = await api('/roles' + named);
  const role = existingRole ?? await api('/roles', { method: 'POST', body: { name, policies: [{ policy: policy.id }] } });
  const [existingUser] = await api('/users?filter[role][_eq]=' + role.id + '&fields=id');
  if (!existingUser) await api('/users', { method: 'POST', body: { first_name: name, role: role.id, status: 'active', token } });
}
await service('UVB Website Build', access.buildToken, [
  ['uvb_publications', 'read', ['*']],
  ['uvb_social_profiles', 'read', ['*']],
  ['uvb_mail_shares', 'read', ['*']],
  ['directus_files', 'read', ['*']],
]);
await service('UVB Newsletter Intake', access.newsletterWriteToken ?? access.newsletterToken, [
  ['uvb_subscribers', 'create', ['*']],
  ['uvb_newsletter_optouts', 'create', ['*']],
]);
console.log('UVB collections, initial records and private service identities verified.');
