const sites = { all: 'Todos los sitios', institutional: 'UVB institucional', reynosa: 'Reynosa', tampico: 'Tampico', unassigned: 'Conversaciones anteriores' };
const modes = { ai: 'Olivia IA', manual: 'Equipo UVB', closed: 'Cerrada' };
const date = value => value ? new Date(value).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' }) : '';

export function mountInbox(screen, { request, notice }) {
  screen.innerHTML = `
    <div class="editor-header"><div><h1>Inbox de Olivia IA</h1><p>Conversaciones y seguimiento por sitio</p></div><button id="refresh-inbox" type="button" class="secondary">Actualizar</button></div>
    <div class="toolbar"><label>Sitio<select id="inbox-site">${Object.entries(sites).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></label>
      <label>Origen<select id="inbox-channel"><option value="all">Todos los entornos</option><option value="production">Sitio público</option><option value="preview">Vista previa</option><option value="unassigned">Sin registrar</option></select></label></div>
    <section class="inbox-layout">
      <div class="panel inbox-list"><label>Buscar conversación<input id="inbox-search" type="search" placeholder="Mensaje o página"></label><div id="inbox-rows" aria-label="Conversaciones"></div></div>
      <div class="panel inbox-thread"><h2 id="inbox-title">Selecciona una conversación</h2><div id="inbox-messages" role="log"></div>
        <form id="inbox-reply" hidden><label>Responder como equipo<textarea name="reply" maxlength="4000" required></textarea></label><button type="submit">Enviar respuesta</button></form></div>
      <form class="panel inbox-follow" id="inbox-follow" hidden><h2>Seguimiento</h2><p id="inbox-page"></p><label>Atención<select name="mode"><option value="ai">Olivia IA</option><option value="manual">Equipo UVB</option><option value="closed">Cerrada</option></select></label>
        <label>Nota interna<textarea name="note" maxlength="4000"></textarea></label><button type="submit">Guardar seguimiento</button></form>
    </section>`;
  const byId = id => screen.querySelector('#' + id);
  const rows = byId('inbox-rows');
  const messages = byId('inbox-messages');
  const follow = byId('inbox-follow');
  const reply = byId('inbox-reply');
  let conversations = [];
  let selected = '';
  let alive = true;
  let editing = false;
  let refreshSequence = 0;
  const filters = { 'inbox-site': 'all', 'inbox-channel': 'all' };

  function mayLeaveThread() {
    if (editing && !confirm('¿Descartar la nota sin guardar?')) return false;
    return !reply.elements.reply.value || confirm('¿Descartar la respuesta sin enviar?');
  }

  function renderList() {
    const query = byId('inbox-search').value.toLocaleLowerCase();
    rows.replaceChildren();
    for (const row of conversations.filter(item => `${item.last_message} ${item.page ?? ''}`.toLocaleLowerCase().includes(query))) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary inbox-conversation';
      button.setAttribute('aria-current', String(row.id === selected));
      const title = document.createElement('strong');
      title.textContent = sites[row.site] ?? 'Visitante del sitio';
      const snippet = document.createElement('span');
      snippet.textContent = row.last_message;
      const status = document.createElement('small');
      status.textContent = `${modes[row.mode] ?? ''} · ${date(row.updated)}`;
      button.append(title, snippet, status);
      button.addEventListener('click', () => {
        if (row.id === selected || !mayLeaveThread()) return;
        selected = row.id;
        editing = false;
        reply.reset();
        renderList();
        void loadThread().catch(error => notice(error.message, true));
      });
      rows.append(button);
    }
    if (!rows.childElementCount) rows.textContent = 'No hay conversaciones con estos filtros.';
  }

  async function loadThread() {
    if (!selected) return;
    const id = selected;
    const { conversation, messages: history } = await request('/api/inbox/' + id);
    if (!alive || id !== selected) return;
    follow.hidden = reply.hidden = false;
    const row = conversations.find(item => item.id === id);
    byId('inbox-title').textContent = sites[row?.site] ?? 'Visitante del sitio';
    byId('inbox-page').textContent = conversation.page ?? row?.page ?? 'Página sin registrar';
    if (!editing) {
      follow.elements.mode.value = conversation.mode;
      follow.elements.note.value = conversation.note;
    }
    const atBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 45;
    messages.replaceChildren(...history.map(entry => {
      const bubble = document.createElement('article');
      bubble.className = 'inbox-message ' + (entry.role === 'user' ? 'visitor' : entry.role === 'operator' ? 'operator' : 'assistant');
      const label = document.createElement('strong');
      label.textContent = entry.role === 'user' ? 'Visitante' : entry.role === 'operator' ? 'Equipo UVB' : 'Olivia IA';
      const text = document.createElement('p');
      text.textContent = entry.content;
      const time = document.createElement('small');
      time.textContent = date(entry.created);
      bubble.append(label, text, time);
      return bubble;
    }));
    if (atBottom) messages.scrollTop = messages.scrollHeight;
  }

  async function refresh() {
    const version = ++refreshSequence;
    const filter = new URLSearchParams({ site: byId('inbox-site').value, channel: byId('inbox-channel').value });
    const result = await request('/api/inbox?' + filter);
    if (!alive || version !== refreshSequence) return;
    conversations = result.conversations;
    renderList();
    await loadThread();
  }
  const run = operation => void operation().catch(error => notice(error.message, true));
  byId('refresh-inbox').addEventListener('click', () => run(refresh));
  for (const id of Object.keys(filters)) byId(id).addEventListener('change', event => {
    const control = event.currentTarget;
    if (!mayLeaveThread()) { control.value = filters[id]; return; }
    filters[id] = control.value;
    selected = '';
    editing = false;
    reply.reset();
    follow.reset();
    messages.replaceChildren();
    rows.replaceChildren();
    byId('inbox-title').textContent = 'Selecciona una conversación';
    follow.hidden = reply.hidden = true;
    run(refresh);
  });
  byId('inbox-search').addEventListener('input', renderList);
  follow.addEventListener('input', () => { editing = true; });
  for (const form of [follow, reply]) form.addEventListener('submit', event => {
    event.preventDefault();
    if (!selected) return;
    const button = event.submitter;
    const id = selected;
    button.disabled = true;
    run(async () => {
      try {
        await request('/api/inbox/' + id, Object.fromEntries(new FormData(form)), 'PATCH');
        if (id === selected && form === reply) reply.reset();
        if (id === selected && form === follow) editing = false;
        await refresh();
        notice(form === reply ? 'Respuesta enviada a la conversación.' : 'Seguimiento guardado.');
      } finally { button.disabled = false; }
    });
  });
  run(refresh);
  const timer = setInterval(() => { if (document.visibilityState === 'visible') run(refresh); }, 12000);
  return () => { alive = false; clearInterval(timer); };
}
