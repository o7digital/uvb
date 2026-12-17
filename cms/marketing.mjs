import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { BlockList } from 'node:net';
import { parseFragment } from 'parse5';
import nodemailer from 'nodemailer';

const env = process.env;
const get = (type, id) => '/items/uvb_' + type + (id ? '/' + encodeURIComponent(id) : '');
const hash = value => createHash('sha256').update(value).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status, public: true });
const email = value => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const privateAddresses = new BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) privateAddresses.addSubnet(address, prefix);
const fallback = {
  mailchimp: () => ({ apiKey: env.UVB_MAILCHIMP_API_KEY, audienceId: env.UVB_MAILCHIMP_AUDIENCE_ID, serverPrefix: env.UVB_MAILCHIMP_SERVER_PREFIX }),
  smtp: () => ({ host: env.UVB_SMTP_HOST, port: Number(env.UVB_SMTP_PORT ?? 587), user: env.UVB_SMTP_USER, password: env.UVB_SMTP_PASSWORD, from: env.UVB_SMTP_FROM }),
  buffer: () => ({ token: env.UVB_BUFFER_TOKEN, organization: env.UVB_BUFFER_ORGANIZATION }),
};

function vaultKey() {
  if (!/^[a-f0-9]{64}$/.test(env.STUDIO_CONNECTION_KEY ?? '')) throw fail(503, 'Falta configurar el almacén privado de conexiones.');
  return Buffer.from(env.STUDIO_CONNECTION_KEY, 'hex');
}

export async function connection(call, name) {
  const [row] = await call(get('connections') + '?filter[id][_eq]=' + name + '&fields=secret');
  if (!row) return fallback[name]();
  const data = Buffer.from(row.secret, 'base64');
  const decrypt = createDecipheriv('aes-256-gcm', vaultKey(), data.subarray(0, 12));
  decrypt.setAAD(Buffer.from(name));
  decrypt.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decrypt.update(data.subarray(28)), decrypt.final()]));
}

export async function saveConnection(call, name, value) {
  const iv = randomBytes(12);
  const encrypt = createCipheriv('aes-256-gcm', vaultKey(), iv);
  encrypt.setAAD(Buffer.from(name));
  const ciphertext = Buffer.concat([encrypt.update(JSON.stringify(value)), encrypt.final()]);
  const secret = Buffer.concat([iv, encrypt.getAuthTag(), ciphertext]).toString('base64');
  const [row] = await call(get('connections') + '?filter[id][_eq]=' + name + '&fields=id');
  await call(get('connections', row?.id), { method: row ? 'PATCH' : 'POST', body: row ? { secret } : { id: name, secret } });
}

const mailReady = config => Boolean(config.host && config.user && config.password && email(config.from) && env.NEWSLETTER_PROXY_KEY);

async function sender(config) {
  const { host, port, user, password } = config;
  if (!mailReady(config) || ![465, 587].includes(port) || typeof host !== 'string' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host) || !/[a-z]/i.test(host)) throw fail(400, 'Usa un servidor SMTP público, con TLS y puerto 465 o 587.');
  const addresses = await lookup(host, { all: true, family: 4 });
  if (!addresses.length || addresses.some(result => privateAddresses.check(result.address))) throw fail(400, 'El servidor SMTP debe usar una dirección pública.');
  return nodemailer.createTransport({ host: addresses[0].address, port, secure: port === 465, requireTLS: port !== 465,
    tls: { servername: host }, auth: { user, pass: password }, connectionTimeout: 12000, socketTimeout: 25000 });
}

export async function buffer(query, config) {
  if (!config.token) throw fail(409, 'Conecta la cuenta Buffer de UVB.');
  const response = await fetch('https://api.buffer.com', {
    method: 'POST', headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }), redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  const value = await response.json();
  if (!response.ok || value.errors?.length || !value.data) throw fail(502, 'Buffer rechazó la operación. Revisa la cuenta, los permisos y el canal.');
  return value.data;
}

export async function channels(config) {
  const { account } = await buffer('query { account { organizations { id name } } }', config);
  const organizations = account?.organizations ?? [];
  const organization = config.organization ? organizations.find(o => o.id === config.organization) : organizations.length === 1 ? organizations[0] : null;
  if (!organization) throw fail(409, 'Configura el identificador de la organización Buffer de UVB.');
  const data = await buffer(`query { channels(input:{organizationId:${JSON.stringify(organization.id)}}) { id name displayName service } }`, config);
  return { organization, channels: data.channels ?? [] };
}

export async function claim(call, id, data) {
  try { return await call(get('deliveries'), { method: 'POST', body: { id, status: 'pending', created: new Date().toISOString(), ...data } }); }
  catch (error) {
    if (error.code !== 'RECORD_NOT_UNIQUE') throw error;
    return null;
  }
}
export const update = (call, id, body) => call(get('deliveries', id), { method: 'PATCH', body });
const sign = id => createHmac('sha256', env.NEWSLETTER_PROXY_KEY).update('uvb-unsubscribe:' + id).digest('hex');
const plain = node => node.nodeName === '#text' ? node.value : node.tagName === 'br' ? '\n' : (node.childNodes ?? []).map(plain).join('');

export async function unsubscribe(api, id, signature) {
  if (!env.NEWSLETTER_PROXY_KEY || !/^[a-f0-9]{64}$/.test(id) || !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(sign(id)), Buffer.from(signature))) throw fail(404, 'Enlace no válido.');
  try {
    await api(get('newsletter_optouts'), { token: env.NEWSLETTER_WRITE_TOKEN, method: 'POST', body: { id, created: new Date().toISOString() } });
  } catch (error) { if (error.code !== 'RECORD_NOT_UNIQUE') throw error; }
}

async function sendMail(config, row, contact, list) {
  const transport = await sender(config);
  const url = list ? new URL(`/unsubscribe/${contact.id}/${sign(contact.id)}`, env.STUDIO_URL).href : '';
  const html = row.body + (url ? `<p><a href="${url}">Cancelar suscripción</a></p>` : '');
  try {
    return await transport.sendMail({ from: { name: 'Universidad Valle del Bravo', address: config.from }, to: contact.email,
      subject: row.title, html, text: plain(parseFragment(html)) + (url ? '\n' + url : ''), ...(url ? { list: { unsubscribe: url }, headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}) });
  } finally { transport.close(); }
}

async function deliverList(call, config, campaignId, row, recipients, jobId) {
  let sent = 0;
  let review = 0;
  for (const contact of recipients) {
    const id = hash('smtp:' + campaignId + ':' + contact.id);
    try {
      const current = await call(get('subscribers', contact.id) + '?fields=status,consented_at');
      const optout = await call(get('newsletter_optouts') + '?filter[id][_eq]=' + contact.id + '&fields=id');
      if (current.status !== 'subscribed' || !current.consented_at || optout.length) continue;
      const claimed = await claim(call, id, { provider: 'smtp-recipient', reference: campaignId, target: contact.id });
      if (!claimed) continue;
      const result = await sendMail(config, row, contact, true);
      await update(call, id, { status: 'sent', remote_id: result.messageId });
      sent++;
    } catch {
      review++;
      await update(call, id, { status: 'review' }).catch(() => {});
    }
  }
  await update(call, jobId, { status: review ? 'review' : 'sent', target: `${sent} enviados · ${review} por revisar` });
}

export async function marketingRoute(path, method, call, body) {
  if (path === '/api/marketing/connections' && method === 'GET') {
    const [smtp, bufferConfig] = await Promise.all([connection(call, 'smtp'), connection(call, 'buffer')]);
    return { smtp: mailReady(smtp), buffer: Boolean(bufferConfig.token), organization: bufferConfig.organization ?? '',
      host: smtp.host ?? '', port: smtp.port, user: smtp.user ?? '', from: smtp.from ?? '' };
  }
  if (path === '/api/marketing/connections' && method === 'POST') {
    if (!['buffer', 'smtp'].includes(body?.provider)) throw fail(400, 'Elige una conexión.');
    const name = body.provider;
    const old = await connection(call, name);
    const value = (key, limit) => {
      const text = typeof body[key] === 'string' ? body[key].trim() : '';
      if (text.length > limit) throw fail(400, 'Revisa los datos de la conexión.');
      return text;
    };
    if (name === 'buffer') {
      const next = { token: value('token', 512) || old.token, organization: value('organization', 200) };
      const verified = await channels(next);
      await saveConnection(call, name, { ...next, organization: verified.organization.id });
    } else {
      const next = { host: value('host', 253), port: Number(body.port), user: value('user', 254), password: value('password', 512) || old.password, from: value('from', 254) };
      const transport = await sender(next);
      try { await transport.verify(); }
      catch { throw fail(409, 'El servidor SMTP no confirmó la conexión. Revisa el acceso y TLS.'); }
      finally { transport.close(); }
      await saveConnection(call, name, next);
    }
    return { ok: true };
  }
  if (path === '/api/marketing/deliveries' && method === 'GET') return { deliveries: await call(get('deliveries') + '?filter[provider][_neq]=smtp-recipient&sort=-created&limit=100') };
  if (path === '/api/marketing/buffer/channels' && method === 'GET') return channels(await connection(call, 'buffer'));
  if (path === '/api/marketing/buffer/status' && method === 'GET') {
    const config = await connection(call, 'buffer');
    const { organization } = await channels(config);
    const data = await buffer(`query { posts(first:100,input:{organizationId:${JSON.stringify(organization.id)}}) { edges { node { id status dueAt } } } }`, config);
    return { posts: (data.posts?.edges ?? []).map(edge => edge.node) };
  }
  if (method !== 'POST' || !/^[a-f0-9-]{36}$/i.test(body?.id ?? '')) throw fail(400, 'Guarda el borrador antes de continuar.');
  if (path === '/api/marketing/buffer/post') {
    const row = await call(get('social_drafts', body.id));
    const config = await connection(call, 'buffer');
    const destination = (await channels(config)).channels.find(channel => channel.id === body.channelId);
    if (!destination) throw fail(400, 'Elige un canal autorizado de Buffer.');
    if (!['draft', 'queue', 'scheduled'].includes(body.mode)) throw fail(400, 'Elige el destino de la publicación.');
    const due = body.mode === 'scheduled' ? new Date(body.dueAt) : null;
    if (due && !(due.getTime() > Date.now() + 60000)) throw fail(400, 'Elige una fecha futura.');
    let asset = '';
    if (body.imageUrl) {
      const url = new URL(body.imageUrl);
      if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048) throw fail(400, 'Introduce una URL HTTPS para la imagen.');
      asset = `{image:{url:${JSON.stringify(url.href)}}}`;
    }
    const when = due ? `customScheduled,dueAt:${JSON.stringify(due.toISOString())}` : 'addToQueue';
    const input = `channelId:${JSON.stringify(destination.id)},text:${JSON.stringify(row.body)},schedulingType:automatic,mode:${when},saveToDraft:${body.mode === 'draft'},assets:[${asset}]`;
    const id = hash('buffer:' + row.id + ':' + input);
    if (!await claim(call, id, { provider: 'buffer', reference: row.id, target: destination.displayName || destination.name })) throw fail(409, 'Esta operación ya está registrada. Consulta el historial antes de reintentar.');
    try {
      const { createPost } = await buffer(`mutation { createPost(input:{${input}}) { ... on PostActionSuccess { post { id status dueAt } } ... on MutationError { message } } }`, config);
      if (!createPost?.post?.id) throw fail(502, 'Buffer no confirmó la publicación. Revisa el canal.');
      await update(call, id, { status: createPost.post.status, remote_id: createPost.post.id });
      return { status: createPost.post.status };
    } catch (error) {
      await update(call, id, { status: 'review' }).catch(() => {});
      throw error;
    }
  }
  if (path === '/api/marketing/mail/send') {
    const config = await connection(call, 'smtp');
    if (!mailReady(config)) throw fail(409, 'Configura el remitente SMTP de UVB antes de enviar.');
    const row = await call(get('campaigns', body.id));
    if (body.testEmail) {
      if (!email(body.testEmail)) throw fail(400, 'Indica un correo de prueba válido.');
      await sendMail(config, row, { email: body.testEmail }, false);
      return { status: 'sent' };
    }
    if (body.confirm !== true) throw fail(400, 'Confirma el envío a la lista de UVB.');
    const subscribers = await call(get('subscribers') + '?filter[status][_eq]=subscribed&filter[consented_at][_nnull]=true&fields=id,email&limit=-1');
    const optouts = new Set((await call(get('newsletter_optouts') + '?fields=id&limit=-1')).map(row => row.id));
    const recipients = subscribers.filter(contact => email(contact.email) && !optouts.has(contact.id));
    if (!recipients.length) throw fail(409, 'No hay suscriptores con consentimiento.');
    const jobId = hash('smtp-list:' + body.id);
    if (!await claim(call, jobId, { provider: 'smtp', reference: body.id, target: `${recipients.length} suscriptores` })) throw fail(409, 'Esta campaña ya está en el historial de envíos.');
    void deliverList(call, config, body.id, row, recipients, jobId).catch(() => console.error('UVB newsletter delivery requires review:', jobId));
    return { status: 'pending' };
  }
  throw fail(404, 'Ruta no encontrada.');
}
