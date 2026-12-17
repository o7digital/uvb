import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const cookieName = 'uvb_olivia';
const version = '3.6.0';
const maxBodyLength = 12000;
const sessionLifetime = 86400;
const key = () => process.env.UVB_OLIVIA_KEY;
const sign = value => createHmac('sha256', key()).update(value).digest('hex');

function result(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function call(path, body) {
  const base = process.env.UVB_OLIVIA_URL;
  if (!base?.startsWith('https://') || !key()) throw new Error('Olivia is unavailable');
  const response = await fetch(base.replace(/\/$/, '') + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key() },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(body ? 55000 : 7000),
    redirect: 'error',
  });
  return { ok: response.ok, status: response.status, data: response.ok ? await response.json() : null };
}

function readSession(request) {
  const stored = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const [id, expiry, signature] = (stored ?? '').split('.');
  const valid = /^[a-f0-9]{32}$/.test(id ?? '') && /^\d+$/.test(expiry ?? '') && Number(expiry) > Date.now() &&
    /^[a-f0-9]{64}$/.test(signature ?? '') && timingSafeEqual(Buffer.from(signature), Buffer.from(sign(id + '.' + expiry)));
  return valid ? id : randomBytes(16).toString('hex');
}

export async function GET() {
  try {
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
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(visitor)) return result({ error: 'invalid' }, 400);
  if (!key() || !process.env.UVB_OLIVIA_URL) return result({ error: 'unavailable' }, 503);

  try {
    const sessionId = readSession(request);
    const expiry = Date.now() + sessionLifetime * 1000;
    const cookie = `${cookieName}=${sessionId}.${expiry}.${sign(sessionId + '.' + expiry)}; Path=/api/olivia; HttpOnly; Secure; SameSite=Strict; Max-Age=${sessionLifetime}`;
    const { ok, status, data } = await call('/chat', {
      conversation_id: sign('conversation:' + new URL(request.url).host + ':' + sessionId + ':' + visitor).slice(0, 48),
      session_id: sessionId,
      client_hash: createHash('sha256').update(request.headers.get('x-vercel-forwarded-for') ?? sessionId).digest('hex'),
      consent: true,
      message: message.trim(),
      language,
    });
    if (status === 429) return result({ error: 'rate_limit' }, 429);
    if (!ok || data.clientCode !== 'uvb' || data.version !== version || typeof data.reply !== 'string') {
      return result({ error: 'unavailable' }, 502);
    }
    return result({ reply: data.reply, version, sources: data.sources }, 200, { 'Set-Cookie': cookie });
  } catch {
    return result({ error: 'unavailable' }, 502);
  }
}
