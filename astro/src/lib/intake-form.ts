type IntakeKind = 'admissions' | 'alumni';
type Values = Record<string, string | boolean>;
const endpoint = 'https://formspree.io/f/xpprpwqe';
const subjects = {
  admissions: 'Solicitud de información UVB Reynosa',
  alumni: 'Registro de exalumnos UVB',
};

export function mountIntakeForm(form: HTMLFormElement, kind: IntakeKind, read: () => Values, options: {
  lang?: 'es' | 'en';
  successPath?: string;
} = {}) {
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!submit) return;
  const en = options.lang === 'en';
  const messages = en ? {
    sending: 'Sending…',
    sent: 'Your request was sent.',
    invalid: 'Check the required fields and try again.',
    unavailable: 'The form is temporarily unavailable. Please try again later.',
    delivery: 'We could not confirm sending. Please try again.',
  } : {
    sending: 'Enviando…',
    sent: kind === 'alumni' ? 'Tu registro se ha enviado.' : 'Tu solicitud se ha enviado.',
    invalid: 'Revisa los campos obligatorios e inténtalo nuevamente.',
    unavailable: 'El formulario no está disponible por el momento. Inténtalo más tarde.',
    delivery: 'No pudimos confirmar el envío. Inténtalo nuevamente.',
  };
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !form.reportValidity()) return;
    const data = new FormData();
    data.set('subject', subjects[kind]);
    data.set('kind', kind);
    data.set('page', location.pathname);
    for (const [key, value] of Object.entries(read())) {
      if (value !== '') data.set(key, String(value));
    }

    let status = form.querySelector<HTMLParagraphElement>('.uvb-form-status');
    if (!status) {
      status = document.createElement('p');
      status.className = 'uvb-form-status';
      status.setAttribute('role', 'status');
      form.append(status);
    }
    submit.disabled = true;
    status.textContent = messages.sending;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: data,
        redirect: 'error',
        signal: AbortSignal.timeout(16000),
      });
      if (!response.ok) {
        status.textContent = [400, 422].includes(response.status) ? messages.invalid
          : [429, 503].includes(response.status) ? messages.unavailable
          : messages.delivery;
        return;
      }
      if (options.successPath) {
        location.assign(options.successPath);
      } else {
        form.reset();
        form.dispatchEvent(new Event('change'));
        status.textContent = messages.sent;
      }
    } catch {
      status.textContent = messages.delivery;
    } finally {
      submit.disabled = false;
    }
  });
  submit.disabled = false;
}
