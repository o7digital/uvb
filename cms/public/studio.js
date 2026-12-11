import { mountVisualEditor } from './visual-editor.js';

const byId = id => document.getElementById(id);
const screen = byId('screen');
const notice = byId('status');
let profile;
let current;
let unmount;
let dirty = false;
const setStatus = (message, error = false) => {
  notice.textContent = message;
  notice.toggleAttribute('data-error', error);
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
    await show('editor');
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

async function show(view) {
  if (!profile) return;
  if (dirty && !confirm('¿Descartar los cambios sin guardar?')) return;
  unmount?.();
  unmount = undefined;
  dirty = false;
  current = view;
  for (const button of document.querySelectorAll('[data-view]')) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  setStatus('');
  screen.replaceChildren();
  if (view === 'editor') return editor();
  if (view === 'newsletter') return newsletter();
  if (view === 'social') return social();
  const { mountMindMap } = await import('/mindmap.js');
  if (current !== 'map') return;
  const map = mountMindMap(screen, {
    brand: 'Temas UVB', topics: ['Admisiones', 'Campus y comunidad', 'Boletín y redes'], authors: ['Universidad Valle del Bravo'],
    transport: (path, body, method) => request('/api/editorial/' + path, body, method),
    onDirty: changed => { dirty = changed; },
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

function draftEditor(target, rows, endpoint, profiles) {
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
  picker.addEventListener('change', () => {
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
  });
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
}

async function newsletter() {
  const { campaigns, subscribers } = await request('/api/newsletter');
  if (current !== 'newsletter') return;
  screen.innerHTML = `<h1>Boletín</h1><section id="campaigns" class="panel"></section>
    <section class="panel"><h2>Suscripciones</h2>${subscribers.length ?
      `<table><thead><tr><th>Correo</th><th>Fecha</th></tr></thead><tbody>${subscribers.map(item => `<tr><td>${html(item.email)}</td><td>${html(new Date(item.consented_at).toLocaleDateString('es-MX'))}</td></tr>`).join('')}</tbody></table>` : '<p>Aún no hay suscripciones.</p>'}</section>`;
  draftEditor(byId('campaigns'), campaigns, '/api/newsletter/campaign');
}

async function social() {
  const { profiles, drafts } = await request('/api/social');
  if (current !== 'social') return;
  screen.innerHTML = `<h1>Redes sociales</h1><div class="cards">${profiles.map(profile => `<form class="panel" data-profile="${html(profile.id)}"><label>${html(profile.platform)}<input type="url" name="url" value="${html(profile.url)}" required></label><div class="tools"><button type="submit">Guardar perfil</button><a href="${html(profile.url)}" target="_blank" rel="noopener noreferrer">Abrir perfil ↗</a></div></form>`).join('')}</div><section id="social-drafts" class="panel"></section>`;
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
  draftEditor(byId('social-drafts'), drafts, '/api/social/draft', profiles);
}

try {
  showSession(await request('/api/session'));
  await task(() => show('editor'));
} catch { showSession(null); }
