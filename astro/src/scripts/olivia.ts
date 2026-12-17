const root = document.querySelector<HTMLElement>('[data-olivia]');
if (root) {
  const copy: Record<string, string> = JSON.parse(root.dataset.copy ?? '{}');
  const launcher = root.querySelector<HTMLButtonElement>('[data-open]')!;
  const dialog = root.querySelector('dialog')!;
  const form = dialog.querySelector('form')!;
  const input = form.querySelector('textarea')!;
  const consent = form.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const reset = form.querySelector<HTMLButtonElement>('[data-reset]')!;
  const messages = dialog.querySelector<HTMLElement>('[data-messages]')!;
  const greeting = messages.firstElementChild!;
  const status = dialog.querySelector<HTMLElement>('[data-status]')!;
  const presence = dialog.querySelector<HTMLElement>('[data-presence]')!;
  const api = '/api/olivia/';
  const version = '3.6.0';
  let visitor = crypto.randomUUID();
  let busy = false;
  let started = false;
  const seen = new Set<string>();

  function setPresence(state: 'connecting' | 'online' | 'offline') {
    presence.dataset.presence = state;
    presence.textContent = copy[state];
  }

  async function checkPresence() {
    try {
      const response = await fetch(api, { cache: 'no-store', signal: AbortSignal.timeout(9000) });
      const health = await response.json();
      if (!busy) setPresence(response.ok && health.available && health.version === version ? 'online' : 'offline');
    } catch {
      if (!busy) setPresence('offline');
    }
  }

  function updateControls() {
    submit.disabled = busy || !consent.checked || !input.value.trim();
    reset.disabled = busy;
  }

  function addMessage(text: string, user = false) {
    const message = document.createElement('p');
    message.className = 'uvb-olivia__message';
    if (user) message.classList.add('uvb-olivia__message--user');
    message.dir = 'auto';
    message.textContent = text;
    messages.append(message);
    messages.scrollTop = messages.scrollHeight;
    return message;
  }

  async function checkConversation() {
    if (!dialog.open || !started || busy) return;
    const activeVisitor = visitor;
    try {
      const response = await fetch(`${api}?visitor=${activeVisitor}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok || activeVisitor !== visitor) return;
      const thread = await response.json();
      if (activeVisitor !== visitor) return;
      for (const message of thread.messages ?? []) {
        if (typeof message.id !== 'string' || typeof message.content !== 'string' || seen.has(message.id)) continue;
        seen.add(message.id);
        const line = addMessage(message.content);
        const attachment = message.attachment;
        if (typeof attachment?.id === 'string' && /^[a-f0-9-]{36}$/i.test(attachment.id) && typeof attachment.name === 'string') {
          const link = document.createElement('a');
          link.href = `${api}?${new URLSearchParams({ visitor: activeVisitor, attachment: attachment.id })}`;
          link.textContent = attachment.name;
          link.download = attachment.name;
          if (message.content) line.append(document.createElement('br'));
          line.append(link);
        }
      }
    } catch { /* The next poll can recover from a connection interruption. */ }
  }
  window.setInterval(() => void checkConversation(), 8000);

  function addSources(sources: unknown) {
    if (!Array.isArray(sources)) return;
    const list = document.createElement('div');
    list.className = 'uvb-olivia__sources';
    for (const path of new Set(sources)) {
      if (typeof path !== 'string' || !/^\/(?!\/)[a-z0-9/-]*$/i.test(path)) continue;
      const link = document.createElement('a');
      link.href = path.startsWith('/tampico/') ? 'https://tampico.uvb.edu.mx' + path.slice('/tampico'.length) : path;
      link.textContent = path.split('/').filter(Boolean).at(-1)?.replaceAll('-', ' ') ?? 'UVB';
      link.target = '_blank';
      link.rel = 'noopener';
      list.append(link);
      if (list.childElementCount === 4) break;
    }
    if (list.childElementCount) {
      list.prepend(copy.sources + ' ');
      messages.append(list);
      messages.scrollTop = messages.scrollHeight;
    }
  }

  launcher.addEventListener('click', () => {
    dialog.showModal();
    void checkConversation();
    if (presence.dataset.presence !== 'online' && !busy) {
      setPresence('connecting');
      void checkPresence();
    }
  });
  dialog.querySelector('[data-close]')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  input.addEventListener('input', updateControls);
  consent.addEventListener('change', updateControls);
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!event.repeat && !submit.disabled) form.requestSubmit(submit);
  });

  reset.addEventListener('click', () => {
    visitor = crypto.randomUUID();
    started = false;
    seen.clear();
    messages.replaceChildren(greeting);
    form.reset();
    status.textContent = '';
    updateControls();
    input.focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || busy || !consent.checked) return;

    busy = true;
    const sent = addMessage(message, true);
    input.value = '';
    updateControls();
    status.textContent = copy.thinking;
    let delivered = false;

    try {
      const response = await fetch(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, consent: true, language: root.dataset.language, visitor, page: location.pathname, title: document.title }),
        signal: AbortSignal.timeout(58000),
      });
      if (response.status === 429) {
        status.textContent = copy.rateLimit;
        return;
      }
      if (response.status === 409) {
        status.textContent = copy.closed;
        return;
      }
      const data = await response.json();
      if (!response.ok || data.version !== version || typeof data.reply !== 'string') throw new Error('Olivia did not reply');
      if (data.reply) addMessage(data.reply);
      addSources(data.sources);
      delivered = started = true;
      setPresence('online');
      status.textContent = data.status === 'manual' ? copy.team : '';
    } catch {
      status.textContent = copy.retry;
    } finally {
      if (!delivered) {
        sent.remove();
        if (!input.value) input.value = message;
      }
      busy = false;
      updateControls();
      if (dialog.open && document.activeElement === document.body) input.focus();
    }
  });
}
