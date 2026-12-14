// Resumo do histórico do LEAD para o vendedor (aba Histórico da janela do negócio).
// Usa tudo o que existe sobre o lead — todos os negócios, compras, suporte e linha do
// tempo — e não só o negócio aberto na tela. Só roda quando o vendedor pede.
import { z } from "npm:zod@3.23.8";
import { streamResponse } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { logAIUsage } from "../_shared/log-ai-usage.ts";

import { LEAD_COLS, LEAD_SUMMARY_COOLDOWN_MS, LEAD_SUMMARY_INSTRUCTIONS, LEAD_SUMMARY_MODEL, LEAD_SUMMARY_SCHEMA, leadSummaryContext, normalizeLeadSummary, type LeadSummary } from "./lead-summary-rules.ts";

// deno-lint-ignore no-explicit-any
type Deps = { sb: any; HttpError: new (msg: string, status?: number) => Error; parse: <T>(s: z.ZodType<T>, d: unknown) => T; aiFail: (e: unknown) => never;
  // deno-lint-ignore no-explicit-any
  loadDeal: (ctx: any, id: string) => Promise<any>; canonicalLeadId: (id: string | null) => Promise<string | null> };

const Input = z.object({ deal_id: z.string().uuid(), generate: z.boolean().optional() });

export function leadSummaryActions({ sb, HttpError, parse, aiFail, loadDeal, canonicalLeadId }: Deps) {
  // deno-lint-ignore no-explicit-any
  return async function actionLeadSummary(ctx: any, data: unknown) {
    const { deal_id, generate } = parse(Input, data);
    const deal = await loadDeal(ctx, deal_id); // mesma regra de acesso da janela do negócio
    if (!deal) throw new HttpError("Negócio não encontrado.", 404);
    const leadId = await canonicalLeadId(deal.lead_id);
    if (!leadId) return { summary: null, no_lead: true };
    const { data: saved } = await sb.from("crm_lead_summaries").select("content, generated_at, sources, generated_by").eq("lead_id", leadId).maybeSingle();
    if (!generate) return { summary: saved ?? null };
    if (saved && Date.now() - new Date(saved.generated_at).getTime() < LEAD_SUMMARY_COOLDOWN_MS) return { summary: saved, cooldown: true };

    const { data: lead } = await sb.from("lia_attendances").select(LEAD_COLS).eq("id", leadId).is("merged_into", null).maybeSingle();
    if (!lead) throw new HttpError("Lead não encontrado.", 404);
    const [deals, nfs, acts, tickets] = await Promise.all([
      sb.from("deals").select("deal_title, pipeline_name, stage_name, status, owner_name, value, value_ps, value_mrr, items_text, origin_name, loss_reason, piperun_created_at, created_at, closed_at").eq("lead_id", leadId).order("created_at", { ascending: false }).limit(40),
      sb.from("omie_notas_fiscais").select("numero_nf, data_emissao, valor_total, tipo_operacao, nf_direcao").eq("lead_id", leadId).order("data_emissao", { ascending: false }).limit(30),
      sb.from("lead_activity_log").select("event_type, entity_name, event_timestamp, source_channel").eq("lead_id", leadId).order("event_timestamp", { ascending: false }).limit(300),
      sb.from("technical_tickets").select("equipment, status, priority, created_at, resolved_at, closed_at").eq("lead_id", leadId).order("created_at", { ascending: false }).limit(15),
    ]);
    const { context, sources } = leadSummaryContext({ lead, deals: deals.data ?? [], invoices: nfs.data ?? [], tickets: tickets.data ?? [], timeline: acts.data ?? [], today: new Date().toISOString().slice(0, 10) });

    let out = ""; let usage: { input_tokens?: number; output_tokens?: number } | undefined;
    try {
      const stream = await streamResponse({
        model: LEAD_SUMMARY_MODEL, reasoning: { effort: "low" }, instructions: LEAD_SUMMARY_INSTRUCTIONS,
        input: [{ role: "user", content: [{ type: "input_text", text: JSON.stringify(context).slice(0, 80_000) }] }],
        text: { format: { type: "json_schema", name: "lead_summary", strict: true, schema: LEAD_SUMMARY_SCHEMA } },
      });
      for await (const event of stream) {
        if (event.type === "response.output_text.delta") out += event.delta;
        else if (event.type === "response.refusal.delta") throw new HttpError("A IA recusou gerar este resumo.", 422);
        else if (event.type === "response.completed") usage = event.response?.usage ?? undefined;
      }
    } catch (e) { aiFail(e); }
    let content: LeadSummary | null = null;
    try { content = normalizeLeadSummary(JSON.parse(out)); } catch { content = null; }
    if (!content) throw new HttpError("A IA não retornou o resumo. Tente novamente.", 502);

    const row = { lead_id: leadId, content, model: LEAD_SUMMARY_MODEL, sources, generated_at: new Date().toISOString(), generated_by: ctx.displayName ?? null };
    const { error } = await sb.from("crm_lead_summaries").upsert(row, { onConflict: "lead_id" });
    if (error) console.error("[crm-actions] resumo do lead", error.message);
    await logAIUsage({ functionName: "crm-actions", actionLabel: "resumo_historico_lead", model: LEAD_SUMMARY_MODEL,
      promptTokens: Number(usage?.input_tokens ?? 0), completionTokens: Number(usage?.output_tokens ?? 0), metadata: { lead_id: leadId } });
    return { summary: { content, generated_at: row.generated_at, sources, generated_by: row.generated_by } };
  };
}
