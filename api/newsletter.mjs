import { createHash } from 'node:crypto';

export async function POST(request) {
  const origin = new URL(request.url).origin;
  if (request.headers.get('origin') !== origin) return Response.json({ ok: false }, { status: 403 });
  const service = process.env.UVB_STUDIO_URL;
  const key = process.env.UVB_NEWSLETTER_TOKEN;
  if (!service || !key) return Response.json({ ok: false }, { status: 503 });
  try {
    if (Number(request.headers.get('content-length') ?? 0) > 4096) return Response.json({ ok: false }, { status: 413 });
    const raw = await request.text();
    if (raw.length > 4096) return Response.json({ ok: false }, { status: 413 });
    const { email, consent } = JSON.parse(raw);
    if (typeof email !== 'string' || email.length > 254 || consent !== true) return Response.json({ ok: false }, { status: 400 });
    const client = createHash('sha256').update(request.headers.get('x-vercel-forwarded-for') ?? 'local').digest('hex');
    const response = await fetch(new URL('/integrations/newsletter', service), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ email, consent, client }), signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    return Response.json({ ok: response.ok }, { status: response.ok ? 200 : response.status < 500 ? response.status : 502 });
  } catch {
    return Response.json({ ok: false }, { status: 502 });
  }
}
