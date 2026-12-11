interface Recaptcha {
  ready(callback: () => void): void;
  render(container: HTMLElement, options: { sitekey: string; size: 'invisible'; badge: 'bottomleft' | 'bottomright' }): number;
  execute(clientId: number, options: { action: string }): Promise<string>;
}

type IntakeKind = 'admissions' | 'alumni';
type Values = Record<string, string | boolean>;
const siteKey = import.meta.env.PUBLIC_UVB_RECAPTCHA_SITE_KEY;
let captchaClient: Promise<{ captcha: Recaptcha; id: number }> | undefined;

function requestCaptcha(badge: 'bottomleft' | 'bottomright') {
  if (!siteKey) return;
  captchaClient ??= new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = `https://www.google.com/recaptcha/api.js?render=explicit&hl=${document.documentElement.lang}`;
    tag.onerror = reject;
    tag.onload = () => {
      const captcha = (window as Window & { grecaptcha?: Recaptcha }).grecaptcha;
      if (!captcha) return reject();
      captcha.ready(() => {
        try {
          const container = document.createElement('div');
          document.body.append(container);
          const id = captcha.render(container, { sitekey: siteKey, size: 'invisible', badge });
          resolve({ captcha, id });
        } catch (error) {
          reject(error);
        }
      });
    };
    document.head.append(tag);
  });
  // Loading starts when the form is mounted. A failure is reported if the user tries to send.
  void captchaClient.catch(() => {});
  return captchaClient;
}

export function mountIntakeForm(form: HTMLFormElement, kind: IntakeKind, read: () => Values, options: {
  lang?: 'es' | 'en';
  badge?: 'bottomleft' | 'bottomright';
  successPath?: string;
} = {}) {
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!submit) return;
  const captcha = requestCaptcha(options.badge ?? 'bottomright');
  const en = options.lang === 'en';
  const messages = en ? {
    sending: 'Sending…',
    sent: 'Your request was sent.',
    invalid: 'Check the required fields and try again.',
    captcha: 'Verification failed. Please try again.',
    unavailable: 'The form is temporarily unavailable. Please try again later.',
    delivery: 'We could not confirm sending. Please try again.',
  } : {
    sending: 'Enviando…',
    sent: kind === 'alumni' ? 'Tu registro se ha enviado.' : 'Tu solicitud se ha enviado.',
    invalid: 'Revisa los campos obligatorios e inténtalo nuevamente.',
    captcha: 'No se completó la verificación. Inténtalo nuevamente.',
    unavailable: 'El formulario no está disponible por el momento. Inténtalo más tarde.',
    delivery: 'No pudimos confirmar el envío. Inténtalo nuevamente.',
  };
  let previousValues = '';
  let requestId = '';

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !form.reportValidity()) return;
    const values = { kind, page: location.pathname, ...read() };
    const serialized = JSON.stringify(values);
    if (serialized !== previousValues) {
      previousValues = serialized;
      requestId = crypto.randomUUID();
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
      let token = '';
      if (captcha) {
        try {
          const client = await captcha;
          token = await client.captcha.execute(client.id, { action: kind });
        } catch {
          status.textContent = messages.captcha;
          return;
        }
      }
      const response = await fetch('/api/solicitudes/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...values, requestId, captcha: token }),
        signal: AbortSignal.timeout(16000),
      });
      const result = await response.json();
      if (!response.ok || result.ok !== true) {
        status.textContent = result.code === 'invalid' ? messages.invalid
          : result.code === 'captcha' ? messages.captcha
          : result.code === 'unavailable' ? messages.unavailable
          : messages.delivery;
        return;
      }
      previousValues = '';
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
