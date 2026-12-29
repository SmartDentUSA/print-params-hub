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
 * inteira e cada negócio custa até 3: de dia sobra folga para os leads novos.
 */
export function batchSize(now: Date): number {
  const h = saoPauloHour(now);
  return h >= 21 || h < 7 ? 28 : 10;
}

export type RemoteRow = { id: string; status: string; stage_id: number | null };

/** Linha enxuta da listagem do PipeRun; devolve null quando não há código numérico. */
export function remoteRow(d: Record<string, unknown>): RemoteRow | null {
  const id = String(d?.id ?? "");
  if (!/^\d+$/.test(id)) return null;
  const s = String(d?.status ?? "0");
  const status = s === "1" || s === "won" ? "ganha" : s === "2" || s === "3" || s === "lost" ? "perdida" : "aberta";
  const stage = Number(d?.stage_id);
  return { id, status, stage_id: Number.isFinite(stage) && stage > 0 ? stage : null };
}

export type State = {
  idx: number; page: number; pass: number; listing_done: boolean; finished: boolean;
  totals: Record<string, { remote: number | null; listed: number; enqueued: number; not_in_remote: number }>;
  started_at: string; finished_at?: string | null;
};

export function initialState(now: Date): State {
  return { idx: 0, page: 1, pass: 1, listing_done: false, finished: false, totals: {}, started_at: now.toISOString(), finished_at: null };
}

/** Depois que a fila esvazia: nova conferência completa ou encerramento. */
export function afterDrain(state: State, now: Date, failures = 0): State {
  if (failures > 0) return state;
  if (state.pass < MAX_PASSES) return { ...state, pass: state.pass + 1, idx: 0, page: 1, listing_done: false };
  return { ...state, finished: true, finished_at: now.toISOString() };
}
