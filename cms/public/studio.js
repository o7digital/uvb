import { mountVisualEditor } from './visual-editor.js';

const byId = id => document.getElementById(id);
const screen = byId('screen');
const notice = byId('status');
let profile;
let current;
let unmount;
let dirty = false;
let noticeTimer;
const isInbox = () => location.pathname === '/inbox/' || location.pathname === '/inbox';
const mailingPaths = ['/admin/mail', '/admin/calendar', '/admin/buffer'];
const initialView = () => isInbox() ? 'inbox' : ({
  '/admin/mail': 'newsletter', '/admin/calendar': 'calendar', '/admin/buffer': 'social',
})[location.pathname] ?? 'editor';
const setStatus = (message, error = false) => {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.toggleAttribute('data-error', error);
  if (message && current === 'inbox') noticeTimer = setTimeout(() => setStatus(''), 9000);
};
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function showSession(user) {
  profile = user;
  byId('login').hidden = Boolean(user);
  byId('workspace').hidden = !user;
  if (!user) {
    unmount?.();
    unmount = undefined;
    screen.replaceChildren();
    dirty = false;
  } else byId('open-preview').href = user.preview;
}

async function request(path, data, method = data === undefined ? 'GET' : 'POST') {
  const isForm = data instanceof FormData;
  const response = await fetch(path, {
    method,
    headers: data === undefined || isForm ? {} : { 'Content-Type': 'application/json' },
    body: data === undefined || isForm ? data : JSON.stringify(data),
  });
  const payload = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== '/api/login') showSession(null);
    throw new Error(payload.error ?? 'La operación no pudo completarse.');
  }
  return payload;
}

async function task(operation, target) {
  if (target) target.disabled = true;
  try { await operation(); }
  catch (error) { setStatus(error.message, true); }
  finally { if (target) target.disabled = false; }
}

byId('sign-in').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  button.disabled = true;
  byId('login-status').textContent = '';
  try {
    await request('/api/login', Object.fromEntries(new FormData(form)));
    form.reset();
    showSession(await request('/api/session'));
    await show(initialView(), new URLSearchParams(location.search).get('campaign') || undefined);
  } catch (error) {
    byId('login-status').textContent = error.message;
  } finally { button.disabled = false; }
});
byId('logout').addEventListener('click', () => {
  if (dirty && !confirm('¿Salir sin guardar los cambios?')) return;
  void task(async () => { await request('/api/logout', {}); showSession(null); });
});

window.addEventListener('beforeunload', event => {
  if (dirty) { event.preventDefault(); event.returnValue = ''; }
});
window.addEventListener('uvb:session-expired', () => showSession(null));

async function show(view, draftId) {
  if (!profile) return;
  if (dirty && !confirm('¿Descartar los cambios sin guardar?')) return;
  const route = { newsletter: '/admin/mail', social: '/admin/buffer', calendar: '/admin/calendar' }[view];
  if (route && !(view === 'social' && draftId) && !mailingPaths.includes(location.pathname)) {
    dirty = false;
    location.assign(route + (draftId ? '?campaign=' + encodeURIComponent(draftId) : ''));
    return;
  }
  unmount?.();
  unmount = undefined;
  dirty = false;
  current = view;
  byId('workspace').classList.toggle('channel-fullscreen', view === 'inbox');
  screen.classList.toggle('nd-admin', view === 'inbox');
  if (view === 'inbox' && !isInbox()) history.replaceState(null, '', '/inbox/');
  else if (route && mailingPaths.includes(location.pathname)) history.replaceState(null, '', route + (draftId ? '?campaign=' + encodeURIComponent(draftId) : ''));
  else if (view !== 'inbox' && (isInbox() || mailingPaths.includes(location.pathname))) history.replaceState(null, '', '/');
  for (const button of document.querySelectorAll('[data-view]')) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  setStatus('');
  screen.replaceChildren();
  if (view === 'editor') return editor();
  if (view === 'inbox') {
    const { mountChannelManager } = await import('/channel-manager.js');
    if (!profile || current !== 'inbox') return;
    unmount = mountChannelManager(screen, {
      user: profile.user,
      notify: setStatus,
      onBack: () => void task(() => show('editor')),
      onConnections: () => void task(() => show('connections')),
    });
    return;
  }
  if (view === 'newsletter-list') return newsletter(draftId);
  if (view === 'social' && draftId) return social(draftId);
  if (route) {
    const { mountMailing } = await import('/mailing.js');
    if (!profile || view !== current) return;
    unmount = mountMailing(screen, {
      campaignId: draftId,
      view: view === 'social' ? 'buffer' : view === 'calendar' ? 'calendar' : 'mail',
      onDirty: changed => { dirty = changed; },
    });
    return;
  }
  if (view === 'connections') return connectionsView();
  const { mountMindMap } = await import('/mindmap.js');
  if (current !== 'map') return;
  const map = mountMindMap(screen, {
    brand: 'Temas UVB', topics: ['Admisiones', 'Campus y comunidad', 'Boletín y redes'], authors: ['Universidad Valle del Bravo'],
    transport: (path, body, method) => request('/api/editorial/' + path, body, method),
    onDirty: changed => { dirty = changed; },
    onCampaign: (kind, id) => void task(() => show(kind, id)),
  });
  unmount = () => map.destroy();
}
for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => void task(() => show(button.dataset.view), button));
}

async function editor() {
  const pages = await request('/api/pages');
  if (current !== 'editor') return;
  mountVisualEditor(screen, pages, {
    request, notice: setStatus, previewOrigin: profile.preview,
    markDirty: changed => { dirty = changed; },
  });
}

function draftEditor(target, rows, endpoint, profiles, draftId) {
  target.innerHTML = `<h2>Borradores</h2><div class="toolbar"><label>Documento<select id="choose-draft"><option value="">Nuevo borrador</option>${rows.map(row => `<option value="${html(row.id)}">${html(row.title)}</option>`).join('')}</select></label></div>
  <form id="draft-form"><label>Título<input name="title" required maxlength="150"></label>
  ${profiles ? `<label>Red<select name="platform">${profiles.map(profile => `<option value="${html(profile.id)}">${html(profile.platform)}</option>`).join('')}</select></label><label>Texto<textarea name="body" required maxlength="12000"></textarea></label>` :
    '<div><label id="newsletter-editor-label">Contenido</label><div class="tools"><button id="bold-newsletter" type="button" class="secondary">Negrita</button><button id="italic-newsletter" type="button" class="secondary">Cursiva</button></div><div class="editor-body" id="newsletter-body" contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="newsletter-editor-label"></div></div>'}
  <div class="tools"><button type="submit">Guardar borrador</button>${profiles ? '<button type="button" id="copy-draft" class="secondary">Copiar texto</button>' : ''}</div></form>`;
  const form = byId('draft-form');
  const picker = byId('choose-draft');
  const body = profiles ? form.elements.body : byId('newsletter-body');
  if (!profiles) {
    body.addEventListener('paste', event => { event.preventDefault(); document.execCommand('insertText', false, event.clipboardData.getData('text/plain')); });
    for (const [id, name] of [['bold-newsletter','bold'],['italic-newsletter','italic']]) {
      byId(id).addEventListener('mousedown', event => event.preventDefault());
      byId(id).addEventListener('click', () => document.execCommand(name));
    }
  }
  let active = '';
  function selectDraft() {
    if (dirty && !confirm('¿Descartar los cambios sin guardar?')) { picker.value = active; return; }
    active = picker.value;
    const row = rows.find(item => item.id === active);
    form.elements.title.value = row?.title ?? '';
    if (profiles) {
      form.elements.platform.value = row?.platform ?? profiles[0]?.id ?? '';
      body.value = row?.body ?? '';
    } else body.textContent = '';
    if (!profiles && row) {
      const htmlDoc = new DOMParser().parseFromString(row.body, 'text/html');
      for (const node of htmlDoc.body.childNodes) {
        if (node.nodeType === Node.TEXT_NODE || ['B','STRONG','EM','I','BR','U','SUB','SUP','SPAN'].includes(node.nodeName)) {
          body.append(node.nodeType === Node.TEXT_NODE ? document.createTextNode(node.textContent) :
            Object.assign(document.createElement(node.nodeName.toLowerCase()), { textContent: node.textContent }));
        } else body.append(document.createTextNode(node.textContent));
      }
    }
    dirty = false;
  }
  picker.addEventListener('change', selectDraft);
  if (draftId && rows.some(row => row.id === draftId)) {
    picker.value = draftId;
    selectDraft();
  }
  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    void task(async () => {
      const data = Object.fromEntries(new FormData(form));
      if (!profiles) data.body = body.innerHTML;
      if (active) data.id = active;
      const saved = await request(endpoint, data);
      const row = rows.findIndex(item => item.id === saved.id);
      if (row < 0) { rows.push(saved); picker.add(new Option(saved.title, saved.id)); }
      else { rows[row] = saved; picker.selectedOptions[0].text = saved.title; }
      picker.value = active = saved.id;
      dirty = false;
      setStatus('Borrador guardado en Directus.');
    }, event.submitter);
  });
  byId('copy-draft')?.addEventListener('click', event => void task(async () => {
    await navigator.clipboard.writeText(body.value);
    setStatus('Texto copiado.');
  }, event.currentTarget));
  return () => {
    if (!active || dirty) throw new Error('Selecciona un borrador guardado y guarda los cambios antes de continuar.');
    return active;
  };
}

function showDeliveries(provider, remote = []) {
  const target = byId('delivery-list');
  return request('/api/marketing/deliveries').then(({ deliveries }) => {
    if (!target?.isConnected) return;
    const statuses = new Map(remote.map(post => [post.id, post.status]));
    const rows = deliveries.filter(row => row.provider === provider);
    target.innerHTML = rows.length ? `<table><thead><tr><th>Destino</th><th>Estado</th><th>Fecha</th></tr></thead><tbody>${rows.map(row => `<tr><td>${html(row.target)}</td><td>${html(statuses.get(row.remote_id) ?? row.status)}</td><td>${html(new Date(row.created).toLocaleString('es-MX'))}</td></tr>`).join('')}</tbody></table>` : '<p>Aún no hay envíos registrados.</p>';
  });
}

async function connectionsView() {
  const config = await request('/api/marketing/connections');
  if (current !== 'connections') return;
  screen.innerHTML = `<h1>Conexiones</h1><div class="cards">
    <form class="panel" data-connection="buffer"><h2>Buffer <small>${config.buffer ? 'Conectado' : 'Pendiente'}</small></h2>
      <label>Clave personal de Buffer<input type="password" name="token" autocomplete="new-password" maxlength="512" ${config.buffer ? '' : 'required'}></label>
      <label>ID de la organización<input name="organization" value="${html(config.organization)}" maxlength="200"></label>
      <a href="https://publish.buffer.com/settings/api" target="_blank" rel="noopener noreferrer">Abrir configuración de Buffer ↗</a>
      <button type="submit">Verificar y guardar Buffer</button></form>
    <form class="panel" data-connection="smtp"><h2>Remitente SMTP <small>${config.smtp ? 'Conectado' : 'Pendiente'}</small></h2>
      <label>Servidor SMTP<input name="host" value="${html(config.host)}" maxlength="253" required></label><label>Puerto TLS<select name="port"><option ${config.port === 587 ? 'selected' : ''}>587</option><option ${config.port === 465 ? 'selected' : ''}>465</option></select></label>
      <label>Usuario<input name="user" value="${html(config.user)}" maxlength="254" required></label>
      <label>Contraseña o clave SMTP<input type="password" name="password" maxlength="512" autocomplete="new-password" ${config.smtp ? '' : 'required'}></label>
      <label>Correo remitente de UVB<input name="from" type="email" value="${html(config.from)}" maxlength="254" required></label>
      <button type="submit">Verificar y guardar SMTP</button></form></div>`;
  for (const form of screen.querySelectorAll('[data-connection]')) form.addEventListener('submit', event => {
    event.preventDefault();
    void task(async () => {
      const data = Object.fromEntries(new FormData(form));
      await request('/api/marketing/connections', { ...data, provider: form.dataset.connection });
      setStatus('Conexión verificada y guardada.');
      await connectionsView();
    }, event.submitter);
  });
}

async function newsletter(draftId) {
  const [{ campaigns, subscribers }, connections] = await Promise.all([request('/api/newsletter'), request('/api/marketing/connections')]);
  if (current !== 'newsletter-list') return;
  screen.innerHTML = `<h1>Mailing · Boletín</h1><section id="campaigns" class="panel"></section>
    <section class="panel"><div class="editor-header"><h2>Envío por SMTP</h2><button id="refresh-delivery" type="button" class="secondary">Actualizar historial</button></div>
      <p>${connections.smtp ? 'Remitente UVB conectado' : 'SMTP pendiente · configura el remitente autorizado de UVB.'}</p>
      ${connections.smtp ? '' : '<button id="mail-connections" type="button" class="secondary">Configurar SMTP</button>'}
      <form id="mail-send"><label>Correo de prueba<input type="email" name="testEmail" maxlength="254"></label><div class="tools"><button type="submit" value="test" ${connections.smtp ? '' : 'disabled'}>Enviar prueba</button><button type="submit" value="list" ${connections.smtp ? '' : 'disabled'}>Enviar a suscriptores</button></div></form><div id="delivery-list"></div></section>
    <section class="panel"><h2>Suscripciones</h2>${subscribers.length ?
      `<table><thead><tr><th>Correo</th><th>Fecha</th><th>Estado</th></tr></thead><tbody>${subscribers.map(item => `<tr><td>${html(item.email)}</td><td>${html(new Date(item.consented_at).toLocaleDateString('es-MX'))}</td><td>${html(item.status)}</td></tr>`).join('')}</tbody></table>` : '<p>Aún no hay suscripciones.</p>'}</section>`;
  const selected = draftEditor(byId('campaigns'), campaigns, '/api/newsletter/campaign', null, draftId);
  byId('mail-connections')?.addEventListener('click', event => void task(() => show('connections'), event.currentTarget));
  byId('refresh-delivery').addEventListener('click', event => void task(() => showDeliveries('smtp'), event.currentTarget));
  byId('mail-send').addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    void task(async () => {
      const id = selected();
      const test = event.submitter.value === 'test';
      const testEmail = form.elements.testEmail.value.trim();
      if (test && !testEmail) throw new Error('Indica un correo de prueba.');
      if (!test && !confirm('¿Enviar esta campaña a todos los suscriptores activos de UVB?')) return;
      await request('/api/marketing/mail/send', test ? { id, testEmail } : { id, confirm: true });
      setStatus(test ? 'Correo de prueba entregado al servidor SMTP.' : 'Envío iniciado. Consulta el historial de la campaña.');
      await showDeliveries('smtp');
    }, event.submitter);
  });
  await showDeliveries('smtp');
}

async function social(draftId) {
  const [{ profiles, drafts }, connections] = await Promise.all([request('/api/social'), request('/api/marketing/connections')]);
  if (current !== 'social') return;
  screen.innerHTML = `<h1>Buffer Studio</h1><section id="social-drafts" class="panel"></section>
    <section class="panel"><div class="editor-header"><h2>Programación en Buffer</h2><button id="refresh-delivery" type="button" class="secondary">Actualizar estados</button></div><p id="buffer-connection">${connections.buffer ? 'Buscando canales de UVB…' : 'Buffer pendiente · conecta la organización de UVB.'}</p>
      ${connections.buffer ? '' : '<button id="buffer-connections" type="button" class="secondary">Conectar Buffer</button>'}
      <form id="buffer-post"><label>Canal de Buffer<select name="channelId" required disabled><option value="">Elige un canal</option></select></label>
        <label>Destino<select name="mode"><option value="draft">Guardar borrador en Buffer</option><option value="queue">Añadir a la cola</option><option value="scheduled">Programar fecha</option></select></label>
        <label id="buffer-date" hidden>Fecha y hora local<input name="dueAt" type="datetime-local"></label><label>URL HTTPS de imagen (opcional)<input name="imageUrl" type="url" maxlength="2048"></label><button type="submit" disabled>Enviar a Buffer</button></form><div id="delivery-list"></div></section>
    <details class="panel"><summary>Perfiles públicos</summary><div class="cards">${profiles.map(profile => `<form class="panel" data-profile="${html(profile.id)}"><label>${html(profile.platform)}<input type="url" name="url" value="${html(profile.url)}" required></label><div class="tools"><button type="submit">Guardar perfil</button><a href="${html(profile.url)}" target="_blank" rel="noopener noreferrer">Abrir perfil ↗</a></div></form>`).join('')}</div></details>`;
  for (const form of screen.querySelectorAll('[data-profile]')) {
    form.addEventListener('submit', event => {
      event.preventDefault();
      void task(async () => {
        const saved = await request('/api/social/profile', { id: form.dataset.profile, url: form.elements.url.value });
        form.querySelector('a').href = saved.url;
        setStatus('Perfil guardado en Directus.');
      }, event.submitter);
    });
  }
  const selected = draftEditor(byId('social-drafts'), drafts, '/api/social/draft', profiles, draftId);
  byId('buffer-connections')?.addEventListener('click', event => void task(() => show('connections'), event.currentTarget));
  const bufferForm = byId('buffer-post');
  bufferForm.elements.mode.addEventListener('change', event => { byId('buffer-date').hidden = event.target.value !== 'scheduled'; });
  bufferForm.addEventListener('submit', event => {
    event.preventDefault();
    void task(async () => {
      const data = Object.fromEntries(new FormData(bufferForm));
      data.id = selected();
      if (data.mode === 'scheduled') {
        if (!data.dueAt) throw new Error('Elige fecha y hora de publicación.');
        data.dueAt = new Date(data.dueAt).toISOString();
      }
      if (data.mode !== 'draft' && !confirm('¿Confirmas la programación de esta publicación?')) return;
      await request('/api/marketing/buffer/post', data);
      setStatus('Buffer recibió la publicación. Consulta su estado en el historial.');
      await showDeliveries('buffer');
    }, event.submitter);
  });
  byId('refresh-delivery').addEventListener('click', event => void task(async () => {
    const remote = connections.buffer ? await request('/api/marketing/buffer/status') : { posts: [] };
    await showDeliveries('buffer', remote.posts);
  }, event.currentTarget));
  if (connections.buffer) void task(async () => {
    const { organization, channels } = await request('/api/marketing/buffer/channels');
    if (!bufferForm.isConnected) return;
    byId('buffer-connection').textContent = organization.name + ' · ' + channels.length + ' canales';
    for (const channel of channels) bufferForm.elements.channelId.add(new Option(`${channel.displayName || channel.name} · ${channel.service}`, channel.id));
    bufferForm.elements.channelId.disabled = bufferForm.querySelector('button').disabled = channels.length === 0;
  });
  await showDeliveries('buffer');
}

try {
  showSession(await request('/api/session'));
  await task(() => show(initialView(), new URLSearchParams(location.search).get('campaign') || undefined));
} catch { showSession(null); }
