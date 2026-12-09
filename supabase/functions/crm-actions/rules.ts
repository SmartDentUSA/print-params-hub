// Regras puras do CRM nativo (sem rede): posse do negócio e travas de etapa.

export function normName(v: unknown): string {
  return String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
}

export type Actor = { isAdmin: boolean; ownerId: number | null; name: string | null };
export type DealOwner = { owner_id: number | string | null; owner_name: string | null };

/** O negócio é do vendedor: pelo código do responsável; pelo nome só quando o negócio não tem código. */
export function ownsDeal(actor: Actor, deal: DealOwner): boolean {
  const dealOwner = deal.owner_id == null || deal.owner_id === "" ? null : Number(deal.owner_id);
  if (dealOwner != null && Number.isFinite(dealOwner)) return actor.ownerId != null && actor.ownerId === dealOwner;
  const a = normName(actor.name);
  return a.length > 0 && a === normName(deal.owner_name);
}

export function canAccessDeal(actor: Actor, deal: DealOwner): boolean {
  return actor.isAdmin || ownsDeal(actor, deal);
}

export type StageLocks = { display_name: string; allow_win: boolean; allow_lose: boolean };

/** Devolve o motivo do bloqueio (texto para o usuário) ou null quando o fechamento é permitido. */
export function closeBlock(stage: StageLocks | null, outcome: "won" | "lost"): string | null {
  if (!stage) return null;
  if (outcome === "won" && !stage.allow_win) return `A etapa "${stage.display_name}" não permite marcar como ganho. Avance o negócio antes.`;
  if (outcome === "lost" && !stage.allow_lose) return `A etapa "${stage.display_name}" não permite marcar como perdido.`;
  return null;
}

export const ACTIVITY_KINDS = ["ligacao", "reuniao", "follow_up", "tarefa"] as const;
export type ActivityKind = typeof ACTIVITY_KINDS[number];
export const ACTIVITY_LABEL: Record<ActivityKind, string> = {
  ligacao: "Ligação", reuniao: "Reunião", follow_up: "Follow-up", tarefa: "Tarefa",
};

/** Instante → "YYYY-MM-DD HH:mm:ss" no horário de São Paulo (formato aceito pelo PipeRun). */
export function piperunLocalDateTime(iso: string | Date): string {
  const d = new Date(iso);
  return new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
}

export function safeFileName(name: string): string {
  const base = String(name ?? "arquivo").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (base || "arquivo").slice(-120);
}
