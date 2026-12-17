const root = document.querySelector<HTMLElement>('[data-olivia]');
if (root) {
  const copy = JSON.parse(root.dataset.copy ?? '{}');
  const dialog = root.querySelector('dialog')!;
  const form = root.querySelector('form')!;
  const input = form.querySelector('textarea')!;
  const checkbox = form.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const reset = root.querySelector<HTMLButtonElement>('[data-reset]')!;
  const log = root.querySelector<HTMLElement>('[data-messages]')!;
  const status = root.querySelector<HTMLElement>('[data-status]')!;
  const url = '/api/olivia/';
  let visitor = crypto.randomUUID();
  let started = false;
  const seen = new Set<string>();
  type Message = { role: 'user' | 'assistant'; text: string; sources?: string[]; attachment?: { id: string; name: string } };
  let messages: Message[] = [];

  function render() {
    log.replaceChildren();
    for (const message of [{ role: 'assistant', text: copy.greeting } as Message, ...messages]) {
      const line = document.createElement('p');
      line.dir = 'auto';
      line.className = 'olivia-' + message.role;
      line.textContent = message.text;
      if (message.attachment) {
        const link = document.createElement('a');
        link.href = `${url}?${new URLSearchParams({ visitor, attachment: message.attachment.id })}`;
        link.download = link.textContent = message.attachment.name;
        if (message.text) line.append(document.createElement('br'));
        line.append(link);
      }
      log.append(line);
      if (message.sources?.length) {
        const links = document.createElement('div');
        links.className = 'olivia-sources';
        links.append(copy.sources + ' ');
        for (const source of [...new Set(message.sources)].slice(0, 4)) {
          if (!/^\/(?!\/)[a-z0-9/-]*$/i.test(source)) continue;
          const link = document.createElement('a');
          link.href = source;
          link.textContent = source === '/' ? 'UVB' : source.split('/').filter(Boolean).at(-1)!.replaceAll('-', ' ');
          links.append(link);
        }
        log.append(links);
      }
    }
    log.scrollTop = log.scrollHeight;
  }
  function presence(state: 'online' | 'offline') {
    for (const badge of root!.querySelectorAll<HTMLElement>('[data-presence]')) {
      badge.dataset.presence = state;
      badge.textContent = copy[state];
    }
  }
  async function health() {
    try {
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      const data = await response.json();
      presence(response.ok && data.available && data.version === '3.6.0' ? 'online' : 'offline');
    } catch { presence('offline'); }
  }
  async function checkConversation() {
    if (!dialog.open || !started || reset.disabled) return;
    const id = visitor;
    try {
      const response = await fetch(`${url}?visitor=${id}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok) return;
      const thread = await response.json();
      if (id !== visitor) return;
      let changed = false;
      for (const message of thread.messages ?? []) {
        if (typeof message.id !== 'string' || typeof message.content !== 'string' || seen.has(message.id)) continue;
        seen.add(message.id);
        const file = message.attachment;
        const attachment = typeof file?.id === 'string' && /^[a-f0-9-]{36}$/i.test(file.id) && typeof file.name === 'string'
          ? { id: file.id, name: file.name } : undefined;
        messages.push({ role: 'assistant', text: message.content, attachment });
        changed = true;
      }
      if (changed) render();
    } catch { /* The next poll can recover from a connection interruption. */ }
  }
  window.setInterval(() => void checkConversation(), 8000);
  root.querySelector('[data-open]')?.addEventListener('click', () => { dialog.showModal(); void checkConversation(); });
  root.querySelector('[data-close]')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!event.repeat && !submit.disabled) form.requestSubmit(submit);
  });
  reset.addEventListener('click', () => {
    visitor = crypto.randomUUID();
    started = false;
    seen.clear();
    messages = [];
    checkbox.checked = false;
    status.textContent = '';
    input.value = '';
    render();
    input.focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || !checkbox.checked || submit.disabled) return;
    submit.disabled = reset.disabled = true;
    status.textContent = copy.thinking;
    messages.push({ role: 'user', text: message });
    input.value = '';
    render();
    try {
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, consent: true, language: root.dataset.language, visitor, page: location.pathname, title: document.title }),
        signal: AbortSignal.timeout(58000),
      });
      const data = await response.json();
      if (!response.ok || data.version !== '3.6.0' || typeof data.reply !== 'string') throw new Error(response.status === 409 ? 'closed' : 'unavailable');
      started = true;
      if (data.reply) messages.push({ role: 'assistant', text: data.reply, sources: Array.isArray(data.sources) ? data.sources : [] });
      messages = messages.slice(-24);
      presence('online');
      status.textContent = data.status === 'manual' ? copy.team : '';
    } catch (error) {
      messages.pop();
      if (!input.value) input.value = message;
      status.textContent = error instanceof Error && error.message === 'closed' ? copy.closed : copy.error;
    } finally {
      submit.disabled = reset.disabled = false;
      render();
      input.focus();
    }
  });
  render();
  submit.disabled = false;
  void health();
}
