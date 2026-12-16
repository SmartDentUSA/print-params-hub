// Disparo pelo CRM no WhatsApp oficial: formatos devolvidos por `crm-actions` e textos da tela.
export type WaTemplateStats = { sent: number; read: number; sdr: number; seller: number };
export type WaTemplate = {
  id: string; name: string; description: string | null; template_name: string; account_label: string | null;
  header_type: string; header_media_url: string | null; footer_text: string | null;
  buttons: { type: string; text: string }[]; preview: string; cost_per_message: number | null;
  created_by_name: string | null; created_at: string; stats: WaTemplateStats;
};
export type WaDispatchHistory = {
  id: string; name: string; status: string | null; leads: number; sent: number; scheduled_at: string | null; created_at: string;
  seller_name: string | null; target: string | null;
};
export type WaPipelineOption = { id: number; name: string; stages: { id: string; name: string }[] };
export type WaTemplatesResponse = {
  templates: WaTemplate[]; history: WaDispatchHistory[]; pipelines: WaPipelineOption[]; can_manage: boolean;
  sellers: { id: string; nome: string }[]; seller_problem: string | null; max_leads: number;
};
export type WaTarget = { kind: "deal"; deal_id: string } | { kind: "pipeline"; pipeline_id: number; stage_ids?: string[] };
export type WaPreview = {
  count: number; over_limit: boolean; label: string; estimated_cost: number | null; sample: string;
  buttons: { type: string; text: string }[]; header_media_url: string | null;
};
export type WaSendResult = { added: number; skipped: number; total: number; scheduled: boolean; scheduled_at: string | null; last_slot_at: string | null; failed_groups: number; label: string };

/** Indicadores exibidos na frente de cada modelo, na ordem pedida. */
export const WA_STAT_LABELS: { key: keyof WaTemplateStats; label: string; hint: string }[] = [
  { key: "sent", label: "Enviados", hint: "Mensagens enviadas com este modelo" },
  { key: "read", label: "Lidos", hint: "Mensagens lidas pelo lead" },
  { key: "sdr", label: "Saiba mais", hint: "Leads que tocaram no 1º botão e iniciaram o atendimento com o SDR" },
  { key: "seller", label: "Ativados", hint: "Leads que tocaram no 2º botão para chamar o vendedor no WhatsApp" },
];

const STATUS: Record<string, string> = {
  running: "Enviando", scheduled: "Agendado", completed: "Concluído", completed_with_errors: "Concluído com falhas", failed: "Falhou", paused: "Pausado", cancelled: "Cancelado",
};
export const waStatusLabel = (s: string | null | undefined) => STATUS[String(s ?? "")] ?? (s || "—");

/** Resumo do envio para o aviso ao vendedor. */
export function waSendSummary(r: WaSendResult): string {
  const who = `${r.added} ${r.added === 1 ? "lead" : "leads"}`;
  const ignored = r.skipped ? ` (${r.skipped} ignorados pelo WhatsApp)` : "";
  if (r.failed_groups) return `Disparo aceito para ${who}${ignored}; parte do público não pôde ser enviada. Confira o histórico.`;
  return r.scheduled ? `Disparo programado para ${who}${ignored}, dentro dos limites de envio.` : `Disparo iniciado para ${who}${ignored}.`;
}
