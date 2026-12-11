// Revenue Intelligence — análise automática (regras puras da fila: quem entra, quantas tentativas, quanto gasta por dia).
// A análise em si é a mesma do botão do administrador (`ri_analyze`): não existe um segundo motor.
import { RI_FRAGMENT_CHARS } from "./revenue-intel.ts";

export const RI_AUTO_KEY = "ri_auto_analysis";
export type AutoConfig = { enabled: boolean; daily_limit: number; max_attempts: number; enabled_at: string | null; day: string | null; used: number; updated_by: string | null };
const int = (v: unknown, min: number, max: number, fallback: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
/** Configuração guardada (padrão: desligada, 10 análises por dia, 3 tentativas por reunião). */
// deno-lint-ignore no-explicit-any
export function autoConfig(meta: any): AutoConfig {
  const m = meta && typeof meta === "object" ? meta : {};
  return { enabled: m.enabled === true, daily_limit: int(m.daily_limit, 1, 50, 10), max_attempts: int(m.max_attempts, 1, 5, 3), enabled_at: typeof m.enabled_at === "string" ? m.enabled_at : null, day: typeof m.day === "string" ? m.day : null, used: int(m.used, 0, 10_000, 0), updated_by: typeof m.updated_by === "string" ? m.updated_by : null };
}
/** Dia de São Paulo (o limite diário vira à meia-noite local). */
export const spDay = (now: Date) => new Date(now.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
/** Quantas análises automáticas ainda cabem hoje. */
export const autoBudget = (c: AutoConfig, now: Date) => Math.max(0, c.daily_limit - (c.day === spDay(now) ? c.used : 0));
/** Registra uma análise no gasto do dia (conta também quando a análise falha: a chamada foi feita). */
export const autoSpend = (c: AutoConfig, now: Date): AutoConfig => ({ ...c, day: spDay(now), used: (c.day === spDay(now) ? c.used : 0) + 1 });

export type AutoRow = { source: string; status: string; chars: number | null; auto_status: string | null; auto_attempts: number | null; auto_next_at: string | null; created_at: string; happened_at: string | null };
export type AutoReason = "ok" | "desligada" | "origem_manual" | "fragmento" | "ja_tratada" | "anterior_a_ativacao" | "tentativas_esgotadas" | "aguardando_nova_tentativa" | "reuniao_nao_terminou";
/**
 * A reunião entra na fila automática? Só transcrições do Meet completas, importadas depois de ligar a chave,
 * ainda não analisadas, com tentativas sobrando. Trechos nunca são analisados como reunião.
 */
export function autoEligible(r: AutoRow, c: AutoConfig, now: Date): AutoReason {
  if (!c.enabled) return "desligada";
  if (r.source !== "meet") return "origem_manual";
  if ((r.chars ?? 0) < RI_FRAGMENT_CHARS) return "fragmento";
  if (r.status !== "importada" && r.status !== "erro") return "ja_tratada";
  // Erro de uma análise pedida à mão não é refeito sozinho.
  if (r.status === "erro" && r.auto_status !== "falhou") return "ja_tratada";
  if (c.enabled_at && new Date(r.created_at).getTime() < new Date(c.enabled_at).getTime()) return "anterior_a_ativacao";
  if ((r.auto_attempts ?? 0) >= c.max_attempts) return "tentativas_esgotadas";
  if (r.auto_next_at && new Date(r.auto_next_at).getTime() > now.getTime()) return "aguardando_nova_tentativa";
  if (r.happened_at && new Date(r.happened_at).getTime() > now.getTime()) return "reuniao_nao_terminou";
  return "ok";
}
/** Espera antes da próxima tentativa: 30 min, 1 h, 2 h… até 24 h. */
export const autoBackoffMin = (attempts: number) => Math.min(24 * 60, 30 * 2 ** Math.max(0, attempts - 1));
/** O que gravar na fila depois de uma tentativa. */
export function autoAfter(ok: boolean, attempts: number, c: AutoConfig, now: Date, error?: string) {
  if (ok) return { auto_status: "concluida", auto_next_at: null, auto_error: null };
  const exhausted = attempts >= c.max_attempts;
  return { auto_status: exhausted ? "esgotada" : "falhou", auto_next_at: exhausted ? null : new Date(now.getTime() + autoBackoffMin(attempts) * 60_000).toISOString(), auto_error: String(error ?? "Falha na análise.").slice(0, 300) };
}
