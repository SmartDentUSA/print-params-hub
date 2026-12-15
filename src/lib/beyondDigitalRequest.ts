/** Auth recovery is restricted to staff actions, never phone-code verification. */
export class BdAuthenticationError extends Error {
  constructor() {
    super("Sua sessão expirou ou não foi reconhecida. Entre novamente para acessar a comunidade.");
    this.name = "BdAuthenticationError";
  }
}

type SessionResult = { data: { session: { access_token: string } | null }; error?: unknown };
type RequestDependencies = {
  url: string;
  anonKey: string;
  auth: { getSession: () => Promise<SessionResult>; refreshSession: () => Promise<SessionResult> };
  fetch: typeof fetch;
};

export async function bdAuthenticatedRequest<T>(body: Record<string, unknown>, deps: RequestDependencies, opts: { staffOnly?: boolean } = {}): Promise<T> {
  const staffAction = opts.staffOnly === true || (typeof body.action === "string" && body.action.startsWith("admin_"));
  const { data } = await deps.auth.getSession();
  let token = data.session?.access_token;
  // Never send the public key as if it were a staff session.
  if (staffAction && !token) throw new BdAuthenticationError();
  const send = () => deps.fetch(deps.url, {
    method: "POST",
    headers: { apikey: deps.anonKey, Authorization: `Bearer ${token ?? deps.anonKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let res = await send();
  // A rejected session has not authorized the action; retry once with a renewed JWT.
  if (staffAction && res.status === 401) {
    const renewed = await deps.auth.refreshSession();
    token = renewed.data.session?.access_token;
    if (renewed.error || !token) throw new BdAuthenticationError();
    res = await send();
  }
  if (staffAction && res.status === 401) throw new BdAuthenticationError();
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.ok === false) {
    throw new Error(typeof json?.error === "string" ? json.error : "Não foi possível concluir agora. Tente novamente.");
  }
  return json as T;
}