export async function mailingApi<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/mailing' + path, {
    ...init, headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
  });
  if (response.status === 401) window.dispatchEvent(new Event('uvb:session-expired'));
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(value.error ?? value.message ?? 'Le service Mailing est indisponible.');
  return value;
}
