export function directusClient(base, credential) {
  if (!base) throw new Error('DIRECTUS_URL is missing');
  const origin = new URL(base).origin;
  return async (path, { method = 'GET', body, token = credential, raw = false, range, timeout = 15000 } = {}) => {
    const headers = new Headers({ Accept: 'application/json' });
    if (token) headers.set('Authorization', 'Bearer ' + token);
    if (range) headers.set('Range', range);
    if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
    const response = await fetch(origin + path, {
      method, headers, redirect: 'error', signal: AbortSignal.timeout(timeout),
      body: body instanceof FormData || body === undefined ? body : JSON.stringify(body),
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      throw Object.assign(new Error('Directus ' + response.status), {
        status: response.status, code: failure.errors?.[0]?.extensions?.code,
      });
    }
    if (raw) return response;
    if (response.status === 204) return null;
    return (await response.json()).data;
  };
}
