import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const cookieName = 'uvb_olivia';
const version = '3.6.0';
const maxBodyLength = 12000;
const sessionLifetime = 86400;
const visitorId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key = () => process.env.UVB_OLIVIA_KEY;
const sign = value => createHmac('sha256', key()).update(value).digest('hex');

function result(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function call(path, body, raw = false) {
  const base = process.env.UVB_OLIVIA_URL;
  if (!base?.startsWith('https://') || !key()) throw new Error('Olivia is unavailable');
  const response = await fetch(base.replace(/\/$/, '') + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key() },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(body ? 55000 : 7000),
    redirect: 'error',
  });
  return raw ? response : { ok: response.ok, status: response.status, data: response.ok ? await response.json() : null };
}

function readSession(request) {
  const stored = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const [id, expiry, signature] = (stored ?? '').split('.');
  const valid = /^[a-f0-9]{32}$/.test(id ?? '') && /^\d+$/.test(expiry ?? '') && Number(expiry) > Date.now() &&
    /^[a-f0-9]{64}$/.test(signature ?? '') && timingSafeEqual(Buffer.from(signature), Buffer.from(sign(id + '.' + expiry)));
  return valid ? id : null;
}

const conversation = (request, sessionId, visitor) => sign('conversation:' + new URL(request.url).host + ':' + sessionId + ':' + visitor).slice(0, 48);

export async function GET(request) {
  try {
    const params = request && new URL(request.url).searchParams;
    const visitor = params?.get('visitor');
    if (visitor) {
      if (!visitorId.test(visitor) || !key()) return result({ error: 'invalid' }, 400);
      const sessionId = readSession(request);
      const file = params.get('attachment');
      if (file) {
        if (!sessionId || !visitorId.test(file)) return result({ error: 'not_found' }, 404);
        const upstream = await call('/conversations/' + conversation(request, sessionId, visitor) + '/files/' + file, undefined, true);
        if (!upstream.ok) return result({ error: 'not_found' }, 404);
        return new Response(upstream.body, { headers: {
          'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
          'Content-Disposition': upstream.headers.get('content-disposition') ?? 'attachment',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "sandbox; default-src 'none'",
          'Cache-Control': 'private, no-store',
        } });
      }
      if (!sessionId) return result({ messages: [] });
      const { ok, data } = await call('/conversations/' + conversation(request, sessionId, visitor));
      return ok ? result(data) : result({ error: 'unavailable' }, 502);
    }
    const { ok, data } = await call('/health');
    const available = ok && data.site === 'uvb-dev' && data.version === version && data.provider_configured === true;
    return result({ available, version }, available ? 200 : 503);
  } catch {
    return result({ available: false }, 503);
  }
}

export async function POST(request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return result({ error: 'origin' }, 403);
  if (Number(request.headers.get('content-length') ?? 0) > maxBodyLength) return result({ error: 'invalid' }, 413);

  let payload;
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > maxBodyLength) return result({ error: 'invalid' }, 413);
    payload = JSON.parse(raw);
  } catch {
    return result({ error: 'invalid' }, 400);
  }

  const { message, consent, language, visitor } = payload ?? {};
  if (typeof message !== 'string' || !message.trim() || message.length > 2000 || consent !== true ||
      !['es', 'en'].includes(language) || typeof visitor !== 'string' ||
      !visitorId.test(visitor)) return result({ error: 'invalid' }, 400);
  if (!key() || !process.env.UVB_OLIVIA_URL) return result({ error: 'unavailable' }, 503);

  try {
    const sessionId = readSession(request) ?? randomBytes(16).toString('hex');
    const expiry = Date.now() + sessionLifetime * 1000;
    const cookie = `${cookieName}=${sessionId}.${expiry}.${sign(sessionId + '.' + expiry)}; Path=/api/olivia; HttpOnly; Secure; SameSite=Strict; Max-Age=${sessionLifetime}`;
    const page = typeof payload.page === 'string' && /^\/(?!\/)[a-z0-9/_%.-]{0,399}$/i.test(payload.page) ? payload.page : '/';
    const campus = page.replace(/^\/en(?=\/)/, '').split('/')[1];
    const { ok, status, data } = await call('/chat', {
      conversation_id: conversation(request, sessionId, visitor),
      session_id: sessionId,
      client_hash: createHash('sha256').update(request.headers.get('x-vercel-forwarded-for') ?? sessionId).digest('hex'),
      consent: true,
      message: message.trim(),
      language,
      page,
      title: typeof payload.title === 'string' ? payload.title.slice(0, 240) : undefined,
      site: ['reynosa', 'tampico'].includes(campus) ? campus : 'institutional',
      channel: 'production',
    });
    if (status === 429) return result({ error: 'rate_limit' }, 429);
    if (status === 409) return result({ error: 'closed' }, 409);
    if (!ok || data.clientCode !== 'uvb' || data.version !== version || typeof data.reply !== 'string') {
      return result({ error: 'unavailable' }, 502);
    }
    return result({ reply: data.reply, version, sources: data.sources, status: data.status ?? 'ai' }, 200, { 'Set-Cookie': cookie });
  } catch {
    return result({ error: 'unavailable' }, 502);
  }
}
