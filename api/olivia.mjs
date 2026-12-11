import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const cookieName = 'uvb_olivia';
const result = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const key = () => process.env.UVB_OLIVIA_KEY;
const sign = value => createHmac('sha256', key()).update(value).digest('hex');

async function call(path, body) {
  const base = process.env.UVB_OLIVIA_URL;
  if (!base || !key() || !base.startsWith('https://')) throw new Error('Olivia is unavailable');
  const response = await fetch(base.replace(/\/$/, '') + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key() },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(55000), redirect: 'error',
  });
  return { ok: response.ok, status: response.status, data: await response.json() };
}

export async function GET() {
  try {
    const health = await call('/health');
    const available = health.ok && health.data.site === 'uvb-dev' && health.data.version === '3.6.0' && health.data.provider_configured;
    return result({ available: Boolean(available), version: '3.6.0' }, available ? 200 : 503);
  } catch {
    return result({ available: false }, 503);
  }
}

export async function POST(request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return result({ error: 'origin' }, 403);
  try {
    if (!key()) return result({ error: 'unavailable' }, 503);
    if (Number(request.headers.get('content-length') ?? 0) > 12000) return result({ error: 'invalid' }, 413);
    const raw = await request.text();
    if (raw.length > 12000) return result({ error: 'invalid' }, 413);
    const { message, consent, language, visitor } = JSON.parse(raw);
    if (typeof message !== 'string' || !message.trim() || message.length > 2000 || consent !== true ||
        !['es', 'en'].includes(language) || !/^[a-f\d-]{36}$/i.test(visitor)) return result({ error: 'invalid' }, 400);

    const stored = request.headers.get('cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    const [existing, expiry, signature] = (stored ?? '').split('.');
    const valid = /^[\da-f]{32}$/.test(existing ?? '') && /^\d+$/.test(expiry ?? '') && Number(expiry) > Date.now() &&
      /^[\da-f]{64}$/.test(signature ?? '') && timingSafeEqual(Buffer.from(signature), Buffer.from(sign(existing + '.' + expiry)));
    const sessionId = valid ? existing : randomBytes(16).toString('hex');
    const expiration = Date.now() + 86400000;
    const cookie = `${cookieName}=${sessionId}.${expiration}.${sign(sessionId + '.' + expiration)}; Path=/api/olivia/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400`;
    const reply = await call('/chat', {
      conversation_id: sign('conversation:' + sessionId + ':' + visitor).slice(0, 48),
      session_id: sessionId,
      client_hash: createHash('sha256').update(request.headers.get('x-vercel-forwarded-for') ?? sessionId).digest('hex'),
      consent: true, message: message.trim(), language,
    });
    if (!reply.ok) return result({ error: 'unavailable' }, reply.status === 429 ? 429 : 502);
    if (reply.data.clientCode !== 'uvb' || reply.data.version !== '3.6.0' || typeof reply.data.reply !== 'string') return result({ error: 'upstream' }, 502);
    return result({ reply: reply.data.reply, version: reply.data.version, sources: reply.data.sources }, 200, { 'Set-Cookie': cookie });
  } catch {
    return result({ error: 'unavailable' }, 502);
  }
}
