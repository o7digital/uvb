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
  type Message = { role: 'user' | 'assistant'; text: string; sources?: string[] };
  let messages: Message[] = [];

  function render() {
    log.replaceChildren();
    for (const message of [{ role: 'assistant', text: copy.greeting } as Message, ...messages]) {
      const line = document.createElement('p');
      line.dir = 'auto';
      line.className = 'olivia-' + message.role;
      line.textContent = message.text;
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
  root.querySelector('[data-open]')?.addEventListener('click', () => dialog.showModal());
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
        body: JSON.stringify({ message, consent: true, language: root.dataset.language, visitor }),
        signal: AbortSignal.timeout(58000),
      });
      const data = await response.json();
      if (!response.ok || data.version !== '3.6.0' || typeof data.reply !== 'string') throw new Error('Olivia failure');
      messages.push({ role: 'assistant', text: data.reply, sources: Array.isArray(data.sources) ? data.sources : [] });
      messages = messages.slice(-24);
      presence('online');
      status.textContent = '';
    } catch {
      messages.pop();
      if (!input.value) input.value = message;
      status.textContent = copy.error;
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
