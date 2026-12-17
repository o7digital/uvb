export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T = Record<string, unknown>>(
  path: string,
  body?: unknown,
  method?: string,
): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
  });
  const value = await response
    .json()
    .catch(() => ({ error: "No se pudo conectar con el espacio." }));
  if (!response.ok) {
    if (response.status === 401 && path.startsWith("admin/"))
      window.dispatchEvent(new Event("uvb:session-expired"));
    throw new ApiError(
      value.error || value.message || "No se pudo completar la acción.",
      response.status,
    );
  }
  return value as T;
}
