import type { CrmSellerAccess } from "./api";

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;

const lastDigits = (value: unknown): string | null => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
};

/** Aceita também o formato antigo da equipe, sem derrubar a aba durante uma atualização do servidor. */
export function normalizeSellerAccess(payload: unknown): CrmSellerAccess[] {
  const rows = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? (payload as { sellers?: unknown }).sellers
      : null;
  if (!Array.isArray(rows)) throw new Error("O servidor respondeu num formato inesperado. Atualize a página e tente novamente.");

  return rows.map((value) => {
    if (!value || typeof value !== "object") throw new Error("Uma pessoa da equipe veio num formato inválido. Tente novamente.");
    const row = value as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id) throw new Error("Uma pessoa da equipe veio sem identificação. Tente novamente.");
    const count = Number(row.open_deals ?? 0);
    return {
      id: row.id,
      name: text(row.name) ?? text(row.nome_completo) ?? "Membro da equipe",
      role: text(row.role),
      enabled: row.enabled === true || row.crm_enabled === true,
      has_owner_code: typeof row.has_owner_code === "boolean"
        ? row.has_owner_code
        : /^\d+$/.test(String(row.piperun_owner_id ?? "")),
      open_deals: Number.isFinite(count) ? count : 0,
      email: text(row.email),
      phone_end: text(row.phone_end)
        ?? lastDigits(row.whatsapp_number)
        ?? lastDigits(row.evolution_phone)
        ?? lastDigits(row.notification_phone),
    };
  });
}
