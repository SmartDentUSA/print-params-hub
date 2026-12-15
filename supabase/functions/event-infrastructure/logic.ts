// Regras puras do painel de infraestrutura do evento (sem acesso a rede ou banco).
import { z } from "npm:zod@3";

export const RESOURCE_KEYS = [
  "cadastro", "drive", "formularios", "landing", "links", "qr_codes", "campanhas",
  "palestrantes", "programacao", "tv", "comunidade", "brindes", "indicadores",
] as const;

export const MANUAL_STATES = ["nao_aplicavel", "em_validacao", "homologado"] as const;

export const BodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("get"), event_id: z.string().uuid() }),
  z.object({ action: z.literal("complete"), event_id: z.string().uuid() }),
  z.object({
    action: z.literal("set_state"),
    event_id: z.string().uuid(),
    resource: z.enum(RESOURCE_KEYS),
    state: z.enum(MANUAL_STATES).nullable(),
    note: z.string().trim().max(500).optional(),
  }),
]);

export type StepResult = { resource: string; result: string; purpose?: string; detail?: unknown; error?: string };

/** A pasta do Drive só é criada quando o banco a sinalizou como pendente e o evento usa Drive. */
export function shouldCreateDrive(results: StepResult[], eventType: string | null, driveManualState: string | null): boolean {
  if (eventType === "campanha_promocional") return false;
  if (driveManualState === "nao_aplicavel") return false;
  return results.some((r) => r.resource === "drive" && r.result === "pending");
}

/** Resumo de uma execução: nada é dado como concluído quando houve erro ou pendência. */
export function summarize(results: StepResult[]) {
  const count = (k: string) => results.filter((r) => r.result === k).length;
  const summary = { created: count("created"), skipped: count("skipped"), pending: count("pending"), errors: count("error") };
  return { ...summary, complete: summary.errors === 0 && summary.pending === 0 };
}
