const admissions = {
  subject: 'Solicitud de información UVB Reynosa',
  required: { program: 'Programa de interés' },
  optional: { school: 'Escuela de procedencia', message: 'Mensaje' },
};

const alumni = {
  subject: 'Registro de exalumnos UVB',
  required: { campus: 'Campus', level: 'Nivel educativo', occupation: 'Ocupación', reunion: 'Interés en reunión' },
  optional: { year: 'Año de graduación', degree: 'Carrera' },
};

const commonFields = { name: 'Nombre completo', email: 'Correo electrónico', phone: 'Teléfono / WhatsApp' };
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const emailAddress = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const maxBody = 24_000;

const reply = (status, code) => Response.json(code ? { code } : { ok: true }, {
  status,
  headers: { 'Cache-Control': 'no-store' },
});

export async function POST(request) {
  const { hostname, origin } = new URL(request.url);
  if (request.headers.get('origin') !== origin) return reply(403, 'origin');
  if (request.headers.get('content-type')?.split(';', 1)[0] !== 'application/json') {
    return reply(415, 'invalid');
  }

  let form;
  try {
    if (Number(request.headers.get('content-length')) > maxBody) return reply(413, 'invalid');
    const raw = await request.text();
    if (raw.length > maxBody) return reply(413, 'invalid');
    form = JSON.parse(raw);
  } catch {
    return reply(400, 'invalid');
  }

  const config = form?.kind === 'admissions' ? admissions : form?.kind === 'alumni' ? alumni : null;
  if (!config || form.consent !== true || typeof form.requestId !== 'string' || !uuid.test(form.requestId)) {
    return reply(400, 'invalid');
  }

  const required = { ...commonFields, ...config.required };
  const fields = { ...required, ...config.optional };
  const values = new Map();
  for (const key of Object.keys(fields)) {
    const value = form[key] ?? '';
    const limit = key === 'message' ? 6000 : key === 'phone' ? 40 : 254;
    if (typeof value !== 'string' || value.length > limit || (Object.hasOwn(required, key) && !value.trim())) {
      return reply(400, 'invalid');
    }
    values.set(key, value.trim());
  }

  if (!emailAddress.test(values.get('email')) || !/[0-9]/.test(values.get('phone'))) {
    return reply(400, 'invalid');
  }
  if (config === alumni && !['Si', 'No'].includes(values.get('reunion'))) return reply(400, 'invalid');
  if (typeof form.page !== 'string' || !/^\/[\w/-]{0,230}$/.test(form.page)) return reply(400, 'invalid');
  if (config === admissions && !form.page.includes('/oferta-educativa/') && !values.get('message')) {
    return reply(400, 'invalid');
  }

  const { RESEND_API_KEY, UVB_FORM_FROM, UVB_ALUMNI_TO, UVB_RECAPTCHA_SECRET } = process.env;
  const recipient = config === admissions ? 'admisiones@uvb.edu.mx' : UVB_ALUMNI_TO;
  if (!RESEND_API_KEY || !UVB_FORM_FROM || !recipient || !UVB_RECAPTCHA_SECRET) return reply(503, 'unavailable');
  if (typeof form.captcha !== 'string' || !form.captcha || form.captcha.length > 4096) {
    return reply(403, 'captcha');
  }

  try {
    const verification = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: UVB_RECAPTCHA_SECRET, response: form.captcha }),
      signal: AbortSignal.timeout(6000),
    });
    if (!verification.ok) return reply(503, 'unavailable');
    const assessment = await verification.json();
    if (assessment['error-codes']?.some(code => ['missing-input-secret', 'invalid-input-secret'].includes(code))) {
      return reply(503, 'unavailable');
    }
    if (!assessment.success || assessment.hostname !== hostname || assessment.action !== form.kind || !(assessment.score >= 0.5)) {
      return reply(403, 'captcha');
    }

    const text = [
      ...[...values].filter(([, value]) => value).map(([key, value]) => `${fields[key]}: ${value}`),
      `Página de origen: ${form.page}`,
      'Aviso de Privacidad aceptado.',
    ].join('\n');
    const sent = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `uvb/${form.kind}/${form.requestId}`,
      },
      body: JSON.stringify({
        from: UVB_FORM_FROM,
        to: [recipient],
        reply_to: values.get('email'),
        subject: config.subject,
        text,
      }),
    });
    if (!sent.ok || !(await sent.json()).id) return reply(502, 'delivery');
    return reply(200);
  } catch {
    return reply(502, 'delivery');
  }
}
