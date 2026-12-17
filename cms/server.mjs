import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import sharp from 'sharp';
import { directusClient } from './directus.mjs';
import { mailingRoute, publicMailingPage } from './mailing.mjs';
import { marketingRoute, unsubscribe } from './marketing.mjs';
import { cleanLink, cleanRichText, inspectPage, pageId, imageTypes, videoTypes, mediaFields, maxVideo } from './content.mjs';

const api = directusClient(process.env.DIRECTUS_URL);
const preview = new URL(process.env.PREVIEW_URL);
const own = new URL(process.env.STUDIO_URL).origin;
const editorEmail = process.env.STUDIO_EDITOR_EMAIL?.toLowerCase();
const sharedKey = process.env.NEWSLETTER_PROXY_KEY;
const sessions = new Map();
const limits = new Map();
const guid = /^[a-f\d-]{36}$/i;
const pageKey = /^[a-f\d]{32}$/;
const mailingPages = ['/admin/mail', '/admin/buffer', '/admin/calendar'];
const assets = new Map([
  ...mailingPages.map(path => [path, ['index.html', 'text/html']]),
  ['/mailing.js', ['mailing.js', 'text/javascript']], ['/mailing.css', ['mailing.css', 'text/css']],
  ['/', ['index.html', 'text/html']], ['/studio.js', ['studio.js', 'text/javascript']],
  ['/inbox', ['index.html', 'text/html']], ['/inbox/', ['index.html', 'text/html']],
  ['/visual-editor.js', ['visual-editor.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']], ['/mindmap.js', ['mindmap.js', 'text/javascript']],
  ['/mindmap.css', ['mindmap.css', 'text/css']],
  ['/channel-manager.js', ['channel-manager.js', 'text/javascript']],
  ['/channel-manager.css', ['channel-manager.css', 'text/css']],
]);
const socialSites = {
  facebook: ['facebook.com', 'www.facebook.com'], instagram: ['instagram.com', 'www.instagram.com'],
  linkedin: ['linkedin.com', 'www.linkedin.com'], tiktok: ['tiktok.com', 'www.tiktok.com'],
};
const allow = (test, status = 400, message = 'Solicitud no válida.') => {
  if (!test) throw Object.assign(new Error(message), { status, public: true });
};
const string = (value, max) => {
  allow(typeof value === 'string' && value.length <= max);
  return value.trim();
};
const equal = (a, b) => Boolean(b && typeof a === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b)));
const send = (res, data, status = 200) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};
const cookie = (value, age) => `uvb_studio=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Strict${own.startsWith('https:') ? '; Secure' : ''}`;
const items = (type, id) => '/items/uvb_' + type + (id ? '/' + encodeURIComponent(id) : '');
const sha = value => createHash('sha256').update(value).digest('hex');

function rate(name, max, ms) {
  const now = Date.now();
  const bucket = limits.get(name) ?? { count: 0, until: now + ms };
  if (now >= bucket.until) { bucket.count = 0; bucket.until = now + ms; }
  allow(bucket.count < max, 429, 'Inténtalo más tarde.');
  bucket.count++;
  limits.set(name, bucket);
}
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of sessions) if (entry.expires <= now) sessions.delete(key);
  for (const [key, entry] of limits) if (entry.until <= now) limits.delete(key);
}, 60000).unref();

async function read(req, max) {
  allow(Number(req.headers['content-length'] ?? 0) <= max, 413);
  const chunks = [];
  let bytes = 0;
  for await (const piece of req) {
    bytes += piece.length;
    allow(bytes <= max, 413);
    chunks.push(piece);
  }
  return Buffer.concat(chunks);
}
async function json(req, max = 1000000) {
  allow(/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''), 415);
  return JSON.parse(await read(req, max));
}
async function companion(id) {
  allow(pageKey.test(id));
  const manifest = await fetch(new URL('/_studio/pages.json', preview), { signal: AbortSignal.timeout(8000) });
  allow(manifest.ok, 503, 'La vista previa de Astro no está disponible.');
  const page = (await manifest.json()).find(row => row.id === id && row.id === pageId(row.path));
  allow(page, 404, 'Página no encontrada.');
  const response = await fetch(new URL('/_studio/pages/' + id + '.html', preview), { signal: AbortSignal.timeout(10000) });
  allow(response.ok && new URL(response.url).origin === preview.origin, 503, 'La vista previa de Astro no está disponible.');
  return { page, html: await response.text() };
}

let queue = Promise.resolve();
function serial(work) {
  const task = queue.then(work);
  queue = task.catch(() => {});
  return task;
}

async function editorial(call, action, method, payload) {
  if (action === 'access' && method === 'GET') return { enabled: true };
  const type = action.split('/')[0];
  allow(['drafts', 'maps'].includes(type), 404);
  const kind = type === 'maps' ? 'map' : 'draft';
  const rows = await call(items('editorial') + '?filter[kind][_eq]=' + kind + '&limit=100');
  const unpack = row => ({ ...row.body, id: row.id, revision: row.revision });
  if (method === 'GET') return { [type]: rows.map(unpack) };
  allow(method === 'POST', 405);
  const id = string(payload.id, 128);
  allow(/^[a-z\d:_-]{1,128}$/i.test(id));
  return serial(async () => {
    const old = (await call(items('editorial') + '?filter[id][_eq]=' + encodeURIComponent(id)))[0];
    allow(!old || old.kind === kind, 409, 'Abre de nuevo el documento.');
    if (action === 'drafts/prepare' && old) return unpack(old);
    allow((payload.revision ?? 0) === (old?.revision ?? 0), 409, 'El documento cambió. Abre la última versión o guarda una copia.');
    if (action.endsWith('/delete')) {
      allow(old, 404);
      await call(items('editorial', id), { method: 'PATCH', body: { kind: 'archived' } });
      return { ok: true };
    }
    const title = string(payload.title, 150);
    allow(title);
    let body;
    if (kind === 'map') {
      allow(Array.isArray(payload.nodes) && payload.nodes.length <= 200 &&
        Array.isArray(payload.edges) && payload.edges.length <= 450 &&
        Array.isArray(payload.strokes) && payload.strokes.length <= 200);
      body = { title, root: string(payload.root, 128), nodes: payload.nodes, edges: payload.edges, strokes: payload.strokes };
    } else {
      allow(['article', 'social'].includes(payload.kind));
      body = { kind: payload.kind, title, body: string(payload.body, 30000), author: string(payload.author, 150) };
    }
    const next = { kind, title, body, revision: (old?.revision ?? 0) + 1 };
    const row = old
      ? await call(items('editorial', id), { method: 'PATCH', body: next })
      : await call(items('editorial'), { method: 'POST', body: { id, ...next } });
    return unpack(row);
  });
}

async function intake(req, res) {
  allow(equal(req.headers.authorization, sharedKey && 'Bearer ' + sharedKey), 401);
  const body = await json(req);
  const email = string(body.email, 254).toLowerCase();
  allow(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && body.consent === true);
  rate('newsletter:' + string(body.client, 64), 8, 3600000);
  try {
    await api(items('subscribers'), { token: process.env.NEWSLETTER_WRITE_TOKEN, method: 'POST', body: {
      id: sha(email), email, source: 'Sitio UVB', consented_at: new Date().toISOString(),
    } });
  } catch (error) {
    if (error.code !== 'RECORD_NOT_UNIQUE') throw error;
  }
  return send(res, { ok: true });
}

function channelUser() {
  return { id: sha(editorEmail), email: editorEmail, name: 'Equipo UVB', role: 'owner' };
}

async function prepareChannelAttachment(body) {
  allow(typeof body?.name === 'string' && typeof body.base64 === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(body.base64), 400, 'Archivo inválido.');
  if (!/\.(jpe?g|png|webp)$/i.test(body.name)) return body;
  const bytes = Buffer.from(body.base64, 'base64');
  allow(bytes.length <= 2000000, 413, 'El archivo supera los 2 MB.');
  try {
    const image = sharp(bytes, { limitInputPixels: 16000000 });
    if (!['jpeg', 'png', 'webp'].includes((await image.metadata()).format)) throw new Error();
    const normalized = await image.rotate().resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 87 }).toBuffer();
    return { name: body.name.replace(/\.[^.]+$/, '.jpg'), base64: normalized.toString('base64') };
  } catch {
    allow(false, 400, 'Usa una imagen JPG, PNG o WebP válida.');
  }
}

async function oliviaChannel(url, req, res) {
  const base = process.env.UVB_OLIVIA_URL;
  const token = process.env.UVB_OLIVIA_INBOX_KEY;
  allow(base?.startsWith('https://') && token, 503, 'Falta la conexión privada con Olivia IA.');
  const path = url.pathname.slice('/api/admin/channel/'.length);
  allow(/^(?:settings|conversations(?:\/[a-f\d]{48}(?:\/(?:status|read|tags|profile|notes|attachments|reply|suggestion))?)?|files\/[a-f\d-]{36})$/.test(path), 404);
  const user = channelUser();
  if (path.endsWith('/attachments')) rate('olivia-files:' + user.id, 30, 3600000);
  if (path.endsWith('/suggestion')) rate('olivia-assist:' + user.id, 10, 3600000);
  const attachment = path.endsWith('/attachments');
  const input = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await json(req, attachment ? 2900000 : 100000) : undefined;
  const body = attachment && req.method === 'POST' ? await prepareChannelAttachment(input) : input;
  const response = await fetch(base.replace(/\/$/, '') + '/admin/channel/' + path + url.search, {
    method: req.method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-UVB-Actor': user.id },
    body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(path.endsWith('/suggestion') ? 55000 : 20000),
  });
  if (response.ok && path.startsWith('files/')) {
    res.writeHead(response.status, {
      'Content-Type': response.headers.get('content-type') ?? 'application/octet-stream',
      'Content-Disposition': response.headers.get('content-disposition') ?? 'attachment',
      'Content-Security-Policy': "sandbox; default-src 'none'",
    });
    return await pipeline(Readable.fromWeb(response.body), res);
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return send(res, data);
  const status = response.status >= 500 || response.status === 401 ? 502 : response.status;
  return send(res, { error: typeof data.detail === 'string' && status < 500 ? data.detail : 'Olivia IA no pudo completar la operación.' }, status);
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'same-origin');
  try {
    const url = new URL(req.url, own);
    const path = url.pathname;
    const method = req.method;
    if (path === '/health') return send(res, { ok: true });
    if (path === '/integrations/newsletter' && method === 'POST') return await intake(req, res);
    const cancellation = path.match(/^\/unsubscribe\/([a-f0-9]{64})\/([a-f0-9]{64})$/);
    if (cancellation && ['GET', 'POST'].includes(method)) {
      if (method === 'POST') await unsubscribe(api, cancellation[1], cancellation[2]);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy', "default-src 'none'; form-action 'self'; frame-ancestors 'none'");
      return res.end('<!doctype html><html lang="es"><meta charset="utf-8"><title>Boletín UVB</title><main><h1>Boletín UVB</h1>' +
        (method === 'POST' ? '<p>Tu suscripción fue cancelada.</p>' : '<form method="post"><button>Cancelar suscripción al boletín</button></form>') + '</main>');
    }
    if (method === 'GET' && path.startsWith('/agenda/')) {
      const page = await publicMailingPage((endpoint) => api(endpoint, { token: process.env.UVB_MAIL_PUBLIC_TOKEN }), url);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src https:; object-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
      res.writeHead(page.status);
      return res.end(page.html);
    }
    if (assets.has(path) && method === 'GET') {
      const [filename, contentType] = assets.get(path);
      res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:${mailingPages.includes(path) ? ' https:' : ''}; object-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'`);
      res.writeHead(200, { 'Content-Type': contentType + '; charset=utf-8' });
      return res.end(await readFile(new URL('./public/' + filename, import.meta.url)));
    }

    if (method !== 'GET') allow(req.headers.origin === own, 403);
    const sessionId = (req.headers.cookie ?? '').split(';').map(part => part.trim()).find(part => part.startsWith('uvb_studio='))?.slice(11);
    const session = sessions.get(sessionId);
    if (path === '/api/login' && method === 'POST') {
      rate('login:' + (req.headers['x-real-ip'] ?? req.socket.remoteAddress), 10, 900000);
      const payload = await json(req);
      const email = string(payload.email, 254).toLowerCase();
      const password = string(payload.password, 512);
      allow(email === editorEmail && password, 401, 'Correo o contraseña incorrectos.');
      const credentials = await api('/auth/login', { method: 'POST', body: { email, password, mode: 'json' } });
      sessions.delete(sessionId);
      const id = randomBytes(32).toString('hex');
      const age = Math.min(1800, Math.floor(credentials.expires / 1000));
      sessions.set(id, { token: credentials.access_token, expires: Date.now() + age * 1000 });
      res.setHeader('Set-Cookie', cookie(id, age));
      return send(res, { email });
    }

    allow(session?.expires > Date.now(), 401, 'Inicia sesión en UVB Studio.');
    const call = (endpoint, options) => api(endpoint, { ...options, token: session.token });
    if (path === '/api/session' && method === 'GET') return send(res, { email: editorEmail, preview: preview.origin, user: channelUser() });
    if (path === '/api/logout' && method === 'POST') {
      sessions.delete(sessionId);
      res.setHeader('Set-Cookie', cookie('', 0));
      return send(res, { ok: true });
    }
    if (path.startsWith('/api/admin/channel/')) return await oliviaChannel(url, req, res);
    if (path.startsWith('/api/mailing/')) {
      const payload = ['POST', 'PATCH', 'PUT'].includes(method) ? await json(req, 3500000) : undefined;
      const run = () => mailingRoute(url, method, call, payload);
      return send(res, await (method === 'GET' ? run() : serial(run)));
    }
    if (path.startsWith('/api/marketing/')) return send(res, await marketingRoute(path, method, call, method === 'POST' ? await json(req) : undefined));
    if (path === '/api/pages' && method === 'GET') return send(res, await call(items('pages') + '?fields=id,path,title,revision&limit=100'));
    if (path === '/api/seo/access' && method === 'POST') {
      rate('seo:' + (req.headers['x-real-ip'] ?? req.socket.remoteAddress), 8, 900000);
      const { password } = await json(req);
      allow(equal(sha(string(password, 512)), process.env.STUDIO_SEO_PASSWORD_HASH), 403, 'Contraseña SEO incorrecta.');
      session.seoUntil = Date.now() + 900000;
      return send(res, { until: session.seoUntil });
    }
    if (path.startsWith('/api/seo/') && method === 'GET') {
      const id = path.split('/').at(-1);
      const { page, html } = await companion(id);
      const { fields } = inspectPage(html, page.path);
      const row = await call(items('pages', id));
      return send(res, { until: session.seoUntil ?? 0, fields: Object.entries(fields).filter(([, field]) => field.type === 'seo')
        .map(([key, field]) => ({ key, label: field.label, max: field.max, value: row.draft?.[key]?.value ?? field.value })) });
    }
    if (path.startsWith('/api/preview/') && method === 'GET') {
      const id = path.split('/').at(-1);
      const { page, html } = await companion(id);
      const row = await call(items('pages', id));
      const images = new Map(Object.values(row.draft ?? {}).filter(field => mediaFields.has(field.type) && guid.test(field.value)).map(field => [field.value, own + '/api/media/' + field.value]));
      const rendered = inspectPage(html, page.path, row.draft ?? {}, { annotate: true, images }).html;
      res.setHeader('Content-Security-Policy', `default-src 'none'; img-src ${preview.origin} ${own} data:; style-src ${preview.origin} 'unsafe-inline'; font-src ${preview.origin} data:; media-src ${preview.origin} ${own}; base-uri ${preview.origin}; frame-ancestors 'self'; form-action 'none'`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(rendered.replace('<head>', '<head><base href="' + preview.origin + '/">'));
    }

    if (path.startsWith('/api/pages/') && method === 'POST') {
      const id = path.split('/').at(-1);
      const { page, html } = await companion(id);
      const payload = await json(req);
      const { fields } = inspectPage(html, page.path);
      return send(res, await serial(async () => {
        const row = await call(items('pages', id));
        allow(payload.revision === row.revision, 409, 'La página cambió. Vuelve a abrirla antes de guardar.');
        const edits = { ...(row.draft ?? {}) };
        for (const [key, edit] of Object.entries(payload.changes ?? {})) {
          allow(fields[key] && edit?.type === fields[key].type);
          if (fields[key].zone === 'seo') allow(session.seoUntil > Date.now(), 403, 'Desbloquea el SEO antes de guardar los cambios en rojo.');
          if (mediaFields.has(edit.type)) {
            allow(guid.test(edit.value));
            const file = await call('/files/' + edit.value + '?fields=type');
            allow((edit.type === 'video' ? videoTypes : imageTypes).has(file.type));
          }
          let value = edit.value;
          if (edit.type === 'text') value = cleanRichText(value);
          if (edit.type === 'link') {
            value = cleanLink(value);
            allow(value, 400, 'Usa un enlace válido.');
          }
          if (edit.type === 'placeholder') value = string(value, 240);
          if (edit.type === 'seo') value = string(value, fields[key].max);
          edits[key] = { type: edit.type, value };
        }
        const publication = payload.publish && (await call(items('publications') + '?filter[id][_eq]=' + id + '&fields=id,published'))[0];
        if (payload.publish && !(session.seoUntil > Date.now())) {
          allow(Object.entries(edits).every(([key, edit]) => fields[key]?.zone !== 'seo' || edit.value === publication?.published?.[key]?.value),
            403, 'Desbloquea el SEO antes de publicar los cambios en rojo.');
        }
        const saved = await call(items('pages', id), { method: 'PATCH', body: { draft: edits, revision: row.revision + 1 } });
        if (!payload.publish) return { revision: saved.revision };
        const exists = Boolean(publication);
        const body = { published: edits };
        await call(items('publications', exists ? id : undefined), { method: exists ? 'PATCH' : 'POST', body: exists ? body : { id, ...body } });
        const hook = process.env.PREVIEW_DEPLOY_HOOK;
        if (!hook) return { revision: saved.revision, publication: 'ready' };
        const result = await fetch(hook, { method: 'POST', signal: AbortSignal.timeout(10000), redirect: 'error' }).catch(() => null);
        return { revision: saved.revision, publication: result?.ok ? 'queued' : 'ready' };
      }));
    }

    if (['/api/images', '/api/media'].includes(path) && method === 'POST') {
      const type = req.headers['content-type'];
      allow(/^multipart\/form-data;/.test(type ?? ''), 415);
      const form = await new Response(await read(req, path === '/api/images' ? 12000000 : maxVideo + 16384), { headers: { 'Content-Type': type } }).formData();
      const file = form.get('file');
      allow(file instanceof File && (imageTypes.has(file.type) || videoTypes.has(file.type)) && file.size > 0);
      const video = videoTypes.has(file.type);
      allow(file.size <= (video ? maxVideo : 12000000), 413, 'El archivo supera el límite de carga.');
      if (video) {
        const header = Buffer.from(await file.slice(0, 12).arrayBuffer());
        allow(file.type === 'video/mp4' ? header.toString('ascii', 4, 8) === 'ftyp' : header.subarray(0, 4).toString('hex') === '1a45dfa3',
          415, 'Elige un video MP4 o WebM válido.');
      }
      const upload = new FormData();
      upload.append('file', file);
      const row = await call('/files', { method: 'POST', body: upload, timeout: 90000 });
      return send(res, { id: row.id });
    }
    if ((path.startsWith('/api/image/') || path.startsWith('/api/media/')) && method === 'GET') {
      const id = path.split('/').at(-1);
      allow(guid.test(id));
      const image = await call('/assets/' + id, { raw: true, range: req.headers.range, timeout: 90000 });
      const type = image.headers.get('content-type')?.split(';')[0];
      allow(imageTypes.has(type) || videoTypes.has(type), 415);
      const headers = { 'Content-Type': type };
      for (const name of ['accept-ranges', 'content-range', 'content-length']) {
        if (image.headers.has(name)) headers[name] = image.headers.get(name);
      }
      res.writeHead(image.status, headers);
      return await pipeline(Readable.fromWeb(image.body), res);
    }

    if (path.startsWith('/api/editorial/')) {
      if (path === '/api/editorial/dispatch' && method === 'POST') {
        const input = await json(req);
        allow(guid.test(input.id) && ['newsletter', 'social'].includes(input.kind));
        const type = input.kind === 'newsletter' ? 'campaigns' : 'social_drafts';
        const title = string(input.title, 150);
        const content = string(input.body, 12000);
        allow(title && content);
        return send(res, await serial(async () => {
          const [previous] = await call(items(type) + '?filter[id][_eq]=' + input.id);
          if (previous) return previous;
          const body = { id: input.id, title, status: 'draft', body: content };
          if (type === 'social_drafts') body.platform = 'facebook';
          else body.body = content.replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]).replaceAll('\n', '<br>');
          return call(items(type), { method: 'POST', body });
        }));
      }
      return send(res, await editorial(call, path.slice('/api/editorial/'.length), method, method === 'POST' ? await json(req) : null));
    }
    if (path === '/api/newsletter' && method === 'GET') {
      const [campaigns, subscribers, optouts] = await Promise.all([call(items('campaigns') + '?limit=100'),
        call(items('subscribers') + '?fields=id,email,consented_at,status&limit=500'), call(items('newsletter_optouts') + '?fields=id&limit=-1')]);
      const revoked = new Set(optouts.map(row => row.id));
      return send(res, { campaigns, subscribers: subscribers.map(({ id, ...row }) => ({ ...row, status: revoked.has(id) ? 'unsubscribed' : row.status })) });
    }
    if (path === '/api/social' && method === 'GET') {
      return send(res, { profiles: await call(items('social_profiles') + '?limit=10'), drafts: await call(items('social_drafts') + '?limit=100') });
    }
    if (path === '/api/social/profile' && method === 'POST') {
      const input = await json(req);
      const url = new URL(string(input.url, 500));
      allow(url.protocol === 'https:' && !url.username && !url.password && socialSites[input.id]?.includes(url.hostname));
      return send(res, await call(items('social_profiles', input.id), { method: 'PATCH', body: { url: url.href } }));
    }
    const collection = { '/api/newsletter/campaign': 'campaigns', '/api/social/draft': 'social_drafts' }[path];
    if (collection && method === 'POST') {
      const input = await json(req);
      const id = input.id;
      allow(!id || guid.test(id));
      const title = string(input.title, 150);
      const content = string(input.body, 12000);
      allow(title && content);
      const body = { title, body: cleanRichText(content), status: 'draft' };
      if (collection === 'social_drafts') {
        allow(Object.hasOwn(socialSites, input.platform));
        body.platform = input.platform;
        body.body = content;
      }
      return send(res, await call(items(collection, id), { method: id ? 'PATCH' : 'POST', body: id ? body : { id: randomUUID(), ...body } }));
    }

    return send(res, { error: 'Ruta no encontrada.' }, 404);
  } catch (error) {
    if (res.headersSent) return res.end();
    const status = error.status ?? (error instanceof SyntaxError || error instanceof TypeError ? 400 : 502);
    const message = error.public ? error.message
      : status === 401 ? 'Sesión o credenciales no válidas.'
      : status === 403 ? 'Acceso restringido.'
      : status === 400 ? 'Revisa los datos enviados.'
      : 'La operación no pudo completarse.';
    if (status >= 500) console.error('Studio request failed:', error.message);
    return send(res, { error: message }, status);
  }
});
server.listen(Number(process.env.PORT ?? 8080), '0.0.0.0');
