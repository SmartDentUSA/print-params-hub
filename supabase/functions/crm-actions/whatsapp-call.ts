/** Regras de ligação: a conta precisa pertencer ao responsável, nunca ao administrador que clicou. */
export type CallOwner = { id: string; nome_completo: string | null; piperun_owner_id: string | null; whatsapp_number: string | null; evolution_phone: string | null; notification_phone: string | null };
export type CallAccount = { zernio_account_id: string; handle: string | null; display_name: string | null; active: boolean };
const digits = (value: string | null) => (value ?? "").replace(/\D/g, "");
const norm = (value: string | null) => (value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
export function responsibleForCall(rows: CallOwner[], ownerId: number | string | null, ownerName: string | null): CallOwner | null {
  const matches = ownerId != null && String(ownerId) !== ""
    ? rows.filter((r) => Number(r.piperun_owner_id) === Number(ownerId))
    : rows.filter((r) => !!norm(ownerName) && norm(r.nome_completo) === norm(ownerName));
  return matches.length === 1 ? matches[0] : null;
}
export function accountForCall(owner: CallOwner, accounts: CallAccount[]): CallAccount | null {
  const phones = [owner.whatsapp_number, owner.evolution_phone].map(digits).filter((p) => p.length >= 10);
  const matches = accounts.filter((a) => a.active && phones.includes(digits(a.handle)));
  return matches.length === 1 ? matches[0] : null;
}
export type CallPermission = { actions?: Array<{ action_name: string; can_perform_action: boolean }> };
export function callAllowed(permission: CallPermission, action: "start_call" | "send_call_permission_request"): boolean {
  return permission.actions?.some((a) => a.action_name === action && a.can_perform_action === true) ?? false;
}
export async function zernioCallRequest(path: string, init: RequestInit = {}): Promise<Record<string, any>> {
  const key = Deno.env.get("ZERNIO_API_KEY");
  if (!key) throw new Error("A Zernio não está configurada para chamadas.");
  const response = await fetch(`https://zernio.com/api/v1${path}`, {
    ...init, signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...init.headers },
  });
  const text = await response.text();
  let data: Record<string, any>;
  try { data = JSON.parse(text); } catch { data = {}; }
  if (!response.ok || data.success === false) {
    const detail = String(data.error?.message ?? data.error ?? data.message ?? text).slice(0, 600);
    console.error(`[crm-call] Zernio ${response.status}: ${detail}`);
    throw new Error(`Zernio (${response.status}): ${detail}`);
  }
  return data;
}