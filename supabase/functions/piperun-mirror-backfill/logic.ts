// Regras puras da carga histórica dos funis do PipeRun para o CRM do Sistema B.

/** Funis espelhados por completo, na ordem em que são lidos. */
export const BACKFILL_PIPELINES = [83896, 72938] as const; // CS Onboarding, Funil Estagnados
export const PAGES_PER_TICK = 3;
export const PAGE_SIZE = 200;
export const MAX_PASSES = 2;
export const TICK_BUDGET_MS = 42_000;
export const SYNC_CHUNK = 8;

/** Hora cheia em São Paulo (0-23). */
export function saoPauloHour(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(now)) % 24;
}

/**
 * Negócios por minuto. O PipeRun aceita cerca de 120 consultas por minuto para a conta
 * inteira. Negócio já ligado a uma ficha custa 1 consulta (novo custa até 3): o consumo
 * fica no mesmo teto de antes e de dia sobra folga para os leads novos.
 */
export function batchSize(now: Date): number {
  const h = saoPauloHour(now);
  return h >= 21 || h < 7 ? 70 : 28;
}

export type RemoteRow = {
  id: string; status: string; stage_id: number | null; owner_id: number | null;
  person_id: number | null; company_id: number | null; updated_at: string | null;
};

/** Linha enxuta da listagem do PipeRun; devolve null quando não há código numérico. */
export function remoteRow(d: Record<string, unknown>): RemoteRow | null {
  const id = String(d?.id ?? "");
  if (!/^\d+$/.test(id)) return null;
  const s = String(d?.status ?? "0");
  const status = s === "1" || s === "won" ? "ganha" : s === "2" || s === "3" || s === "lost" ? "perdida" : "aberta";
  const code = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
  return { id, status, stage_id: code(d?.stage_id), owner_id: code(d?.owner_id), person_id: code(d?.person_id),
    company_id: code(d?.company_id), updated_at: d?.updated_at ? String(d.updated_at) : null };
}

export type State = {
  idx: number; page: number; pass: number; listing_done: boolean; finished: boolean;
  totals: Record<string, { remote: number | null; listed: number; enqueued: number; not_in_remote: number }>;
  started_at: string; finished_at?: string | null;
  relists?: number; gaps?: Record<string, number>; blocked?: string | null; cooldown_until?: string | null;
};
export const MAX_RELISTS = 3;
export const COOLDOWN_MS = 90_000;

export function initialState(now: Date): State {
  return { idx: 0, page: 1, pass: 1, listing_done: false, finished: false, totals: {}, started_at: now.toISOString(), finished_at: null };
}

/**
 * Fim da listagem de um funil. Negócio que muda de funil durante a leitura desloca as páginas
 * e pode esconder outro: se os códigos vistos não cobrem o total, lê o funil de novo (soma os códigos).
 */
export function afterLastPage(state: State, pipelineId: number, seen: number, remote: number | null): { state: State; close: boolean } {
  const gap = Math.max(0, (remote ?? 0) - seen);
  const relists = state.relists ?? 0;
  if (gap > 0 && relists < MAX_RELISTS) return { state: { ...state, page: 1, relists: relists + 1 }, close: false };
  const idx = state.idx + 1;
  return { close: true, state: { ...state, idx, page: 1, relists: 0, listing_done: idx >= BACKFILL_PIPELINES.length,
    gaps: { ...(state.gaps ?? {}), [String(pipelineId)]: gap } } };
}

/** Depois que a fila esvazia: nova conferência completa, bloqueio ou encerramento. */
export function afterDrain(state: State, now: Date, check: { failures: number; divergences: number; files: number }): State {
  if (check.failures > 0) return { ...state, blocked: "falhas_na_carga" };
  if (state.pass < MAX_PASSES) return { ...state, pass: state.pass + 1, idx: 0, page: 1, listing_done: false, blocked: null };
  if (check.divergences > 0) return { ...state, blocked: "divergencias" };
  if (Object.values(state.gaps ?? {}).some((n) => n > 0)) return { ...state, blocked: "listagem_incompleta" };
  if (check.files > 0) return { ...state, blocked: "anexos_pendentes" };
  return { ...state, finished: true, finished_at: now.toISOString(), blocked: null };
}

/** Situação do item na fila depois de uma tentativa. Limite do PipeRun (429) só adia. */
export function nextQueueState(status: number | undefined, attempts: number): { status: "pending" | "failed"; attempts: number } {
  if (status === 429) return { status: "pending", attempts: Math.max(0, attempts - 1) };
  return { status: attempts >= 3 ? "failed" : "pending", attempts };
}
