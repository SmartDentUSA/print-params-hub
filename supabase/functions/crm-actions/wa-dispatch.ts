// Disparo pelo CRM no WhatsApp oficial: o vendedor envia um modelo já preenchido pelo administrador
// para um negócio, um funil ou etapas. O público é sempre resolvido aqui, com a mesma regra de dono do funil;
// o envio em si é o do zernio-wa-broadcast (limites, janela, registro e histórico), chamado com a chave de serviço.
// deno-lint-ignore-file no-explicit-any
import { z } from "npm:zod@3.23.8";
import { renderTemplateBody, sellerPhoneDigits, sellerProblem } from "../_shared/crm-wa-dispatch.ts";
import { LEAD_COLS, resolveVar, type VarSpec } from "../_shared/wa-template-vars.ts";

/** Com o nome do lead na mensagem o envio oficial aceita até este total por disparo. */
export const MAX_DISPATCH_LEADS = 4000;
/** Mesmo disparo repetido dentro deste intervalo é recusado (clique duplo, tela reaberta). */
export const REPEAT_GUARD_MS = 3 * 60_000;

const Target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("deal"), deal_id: z.string().uuid() }),
  z.object({ kind: z.literal("pipeline"), pipeline_id: z.number().int().positive(), stage_ids: z.array(z.string().uuid()).max(60).optional() }),
]);
const SendIn = z.object({ template_id: z.string().uuid(), target: Target });
const ListIn = z.object({ seller: z.string().uuid().nullable().optional() });
const IdIn = z.object({ template_id: z.string().uuid() });
export type DispatchTarget = z.infer<typeof Target>;

/** Chave estável do alvo, para reconhecer o mesmo disparo repetido. */
export function targetKey(t: DispatchTarget): string {
  return t.kind === "deal" ? `deal:${t.deal_id}` : `pipeline:${t.pipeline_id}:${[...(t.stage_ids ?? [])].sort().join(",") || "all"}`;
}

/** Motivo (texto para a tela) pelo qual o lead de um negócio não pode receber o disparo, ou null. */
export function leadBlock(lead: { telefone_normalized?: string | null; telefone_raw?: string | null; do_not_contact?: boolean | null; whatsapp_opt_out?: boolean | null } | null, saidSair: boolean): string | null {
  if (!lead) return "Este negócio não está ligado a um lead.";
  if (!String(lead.telefone_normalized ?? lead.telefone_raw ?? "").trim()) return "O lead não tem telefone cadastrado.";
  if (lead.do_not_contact || lead.whatsapp_opt_out) return "Este lead pediu para não receber mensagens.";
  if (saidSair) return "Este lead respondeu SAIR no WhatsApp oficial e não recebe disparos.";
  return null;
}

/** O disparo pelo card vale só para negócio em aberto, como no envio por funil. */
export function dealBlock(deal: { status?: string | null; is_deleted?: boolean | null } | null): string | null {
  if (!deal || deal.is_deleted) return "Este negócio foi excluído e não recebe disparos.";
  if (deal.status !== "aberta") return "O disparo vale só para negócios em aberto.";
  return null;
}

/** Custo estimado do disparo; null quando o modelo não tem custo por mensagem informado. */
export function estimatedCost(count: number, costPerMessage: unknown): number | null {
  const c = costPerMessage == null || costPerMessage === "" ? NaN : Number(costPerMessage);
  return Number.isFinite(c) ? Math.round(count * c * 100) / 100 : null;
}

type Deps = {
  sb: any; HttpError: new (m: string, s?: number) => Error; parse: <T>(s: z.ZodType<T>, d: unknown) => T;
  loadDeal: (ctx: any, id: string) => Promise<any>; canonicalLeadId: (id: string | null) => Promise<string | null>;
  ownerScope: (ctx: any, pick: string | null | undefined) => Promise<{ all: boolean; ownerId: number | null; ownerName: string | null; sellers: Array<{ id: string; nome: string }> }>;
  pipelinesWithStages: () => Promise<any[]>; supabaseUrl: string; serviceKey: string;
};

const TPL_COLS = "id, name, description, account_id, profile_id, account_label, template_name, language, variable_map, header_type, header_media_url, body_text, footer_text, buttons, button_links, button_replies, per_hour, per_day, cost_per_message, event_id, is_active, created_by_name, created_at";

export function waDispatchActions({ sb, HttpError, parse, loadDeal, canonicalLeadId, ownerScope, pipelinesWithStages, supabaseUrl, serviceKey }: Deps) {
  const sellerOf = async (ctx: any) => {
    if (!ctx.tm?.id) return null;
    const { data } = await sb.from("team_members").select("id, nome_completo, whatsapp_number, photo_url").eq("id", ctx.tm.id).eq("ativo", true).maybeSingle();
    return data ?? null;
  };
  const loadTemplate = async (id: string) => {
    const { data } = await sb.from("crm_wa_templates").select(TPL_COLS).eq("id", id).eq("is_active", true).maybeSingle();
    if (!data) throw new HttpError("Este modelo não está mais disponível.", 404);
    return data;
  };

  /** Leads que receberiam o disparo, já sem repetição e sem quem não pode receber contato. */
  const audience = async (ctx: any, target: DispatchTarget): Promise<{ leadIds: string[]; label: string }> => {
    if (target.kind === "deal") {
      const deal = await loadDeal(ctx, target.deal_id);
      if (!deal) throw new HttpError("Negócio não encontrado.", 404);
      const { data: state } = await sb.from("deals").select("status, is_deleted").eq("id", deal.id).maybeSingle();
      const closed = dealBlock(state);
      if (closed) throw new HttpError(closed, 409);
      const leadId = await canonicalLeadId(deal.lead_id);
      const [{ data: lead }, { data: sair }] = leadId ? await Promise.all([
        sb.from("lia_attendances").select("id, nome, telefone_normalized, telefone_raw, do_not_contact, whatsapp_opt_out").eq("id", leadId).is("merged_into", null).maybeSingle(),
        sb.from("wa_official_sair_leads").select("lead_id").eq("lead_id", leadId).maybeSingle(),
      ]) : [{ data: null }, { data: null }];
      const block = leadBlock(lead, !!sair);
      if (block) throw new HttpError(block, 409);
      return { leadIds: [lead.id], label: `Lead ${lead.nome ?? ""}`.trim() };
    }
    const pipelines = await pipelinesWithStages();
    const pipeline = pipelines.find((p) => Number(p.piperun_pipeline_id) === target.pipeline_id);
    if (!pipeline) throw new HttpError("Funil não encontrado.", 404);
    const wanted = target.stage_ids?.length ? target.stage_ids : null;
    const stages = wanted ? (pipeline.stages ?? []).filter((s: any) => wanted.includes(s.id)) : [];
    if (wanted && stages.length !== wanted.length) throw new HttpError("Uma das etapas escolhidas não pertence a este funil.", 400);
    const scope = await ownerScope(ctx, ctx.actor.isAdmin ? "all" : undefined);
    const { data, error } = await sb.rpc("fn_crm_wa_dispatch_audience", {
      p_pipeline: target.pipeline_id, p_stage_uuids: wanted, p_all: scope.all, p_owner_id: scope.ownerId, p_owner_name: scope.ownerName,
    }).limit(MAX_DISPATCH_LEADS + 1);
    if (error) { console.error("[crm-actions] wa audience", error.message); throw new HttpError("Não foi possível montar o público deste disparo.", 500); }
    const funnel = pipeline.display_name ?? pipeline.piperun_name;
    return {
      leadIds: (data ?? []).map((r: any) => r.lead_id as string),
      label: wanted ? `Funil ${funnel} · ${stages.map((s: any) => s.display_name ?? s.piperun_name).join(", ")}` : `Funil ${funnel} inteiro`,
    };
  };

  const sampleText = async (tpl: any, leadId: string | null) => {
    const { data: lead } = leadId ? await sb.from("lia_attendances").select(`id,${LEAD_COLS}`).eq("id", leadId).maybeSingle() : { data: null };
    const values = ((tpl.variable_map ?? []) as VarSpec[]).map((v) => resolveVar(v, lead ?? {}));
    return renderTemplateBody(tpl.body_text, values);
  };

  async function list(ctx: any, raw: unknown) {
    const input = parse(ListIn, raw);
    const sellerFilter = ctx.actor.isAdmin ? (input.seller ?? null) : (ctx.tm?.id ?? "00000000-0000-0000-0000-000000000000");
    const [{ data: templates, error }, { data: stats }, seller, pipelines, scope] = await Promise.all([
      sb.from("crm_wa_templates").select(TPL_COLS).eq("is_active", true).order("created_at", { ascending: false }),
      sb.rpc("fn_crm_wa_template_stats", { p_seller: sellerFilter }),
      sellerOf(ctx), pipelinesWithStages(), ownerScope(ctx, "all").catch(() => ({ sellers: [] })),
    ]);
    if (error) throw new HttpError("Não foi possível carregar os modelos.", 500);
    const byId = new Map<string, any>((stats ?? []).map((s: any) => [s.template_id, s]));
    let hq = sb.from("campaign_sessions").select("id, name, status, lead_count, sent_count, scheduled_at, created_at, results")
      .not("results->crm_dispatch", "is", null).order("created_at", { ascending: false }).limit(30);
    if (sellerFilter) hq = hq.eq("results->crm_dispatch->>seller_member_id", sellerFilter);
    const { data: history } = await hq;
    return {
      templates: (templates ?? []).map((t: any) => {
        const s = byId.get(t.id);
        return {
          id: t.id, name: t.name, description: t.description, template_name: t.template_name, account_label: t.account_label,
          header_type: t.header_type, header_media_url: t.header_media_url, footer_text: t.footer_text, buttons: t.buttons,
          preview: renderTemplateBody(t.body_text, ((t.variable_map ?? []) as VarSpec[]).map((v) => v.source === "field" ? `[${v.value}]` : v.value)),
          cost_per_message: t.cost_per_message, created_by_name: t.created_by_name, created_at: t.created_at,
          stats: { sent: Number(s?.sent ?? 0), read: Number(s?.read_count ?? 0), sdr: Number(s?.sdr_clicks ?? 0), seller: Number(s?.seller_clicks ?? 0) },
        };
      }),
      history: (history ?? []).map((h: any) => ({
        id: h.id, name: h.name, status: h.status, leads: h.lead_count ?? 0, sent: h.sent_count ?? 0, scheduled_at: h.scheduled_at, created_at: h.created_at,
        seller_name: h.results?.crm_dispatch?.seller_name ?? null, target: h.results?.segment_name ?? null,
      })),
      pipelines: pipelines.map((p: any) => ({ id: Number(p.piperun_pipeline_id), name: p.display_name ?? p.piperun_name,
        stages: (p.stages ?? []).map((s: any) => ({ id: s.id, name: s.display_name ?? s.piperun_name })) })),
      can_manage: ctx.actor.isAdmin, sellers: ctx.actor.isAdmin ? (scope as any).sellers ?? [] : [],
      seller_problem: sellerProblem(seller), max_leads: MAX_DISPATCH_LEADS,
    };
  }

  async function preview(ctx: any, raw: unknown) {
    const input = parse(SendIn, raw);
    const tpl = await loadTemplate(input.template_id);
    const { leadIds, label } = await audience(ctx, input.target);
    return {
      count: Math.min(leadIds.length, MAX_DISPATCH_LEADS), over_limit: leadIds.length > MAX_DISPATCH_LEADS, label,
      estimated_cost: estimatedCost(Math.min(leadIds.length, MAX_DISPATCH_LEADS), tpl.cost_per_message),
      sample: await sampleText(tpl, leadIds[0] ?? null), buttons: tpl.buttons, header_media_url: tpl.header_media_url,
    };
  }

  async function send(ctx: any, raw: unknown) {
    const input = parse(SendIn, raw);
    const seller = await sellerOf(ctx);
    const problem = sellerProblem(seller);
    if (problem) throw new HttpError(problem, 409);
    const tpl = await loadTemplate(input.template_id);
    const { leadIds, label } = await audience(ctx, input.target);
    if (!leadIds.length) throw new HttpError("Nenhum lead deste público pode receber o disparo (sem telefone, sem negócio em aberto seu ou pediu para não receber).", 409);
    if (leadIds.length > MAX_DISPATCH_LEADS) throw new HttpError(`Este público passa de ${MAX_DISPATCH_LEADS.toLocaleString("pt-BR")} leads. Escolha etapas específicas para dividir o disparo.`, 409);
    const key = targetKey(input.target);
    const { data: recent } = await sb.from("campaign_sessions").select("id")
      .eq("results->crm_dispatch->>template_id", tpl.id).eq("results->crm_dispatch->>seller_member_id", seller.id)
      .eq("lead_filters->>crm_target", key).gte("created_at", new Date(Date.now() - REPEAT_GUARD_MS).toISOString()).limit(1);
    if (recent?.length) throw new HttpError("Este mesmo disparo acabou de ser feito. Aguarde alguns minutos antes de repetir.", 409);
    const first = String(seller.nome_completo).trim().split(/\s+/)[0];
    const r = await fetch(`${supabaseUrl}/functions/v1/zernio-wa-broadcast`, {
      method: "POST", headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "send", actingUserId: ctx.userId,
        crm: { template_id: tpl.id, seller_member_id: seller.id, seller_name: seller.nome_completo, seller_phone: sellerPhoneDigits(seller.whatsapp_number), seller_photo_url: seller.photo_url },
        accountId: tpl.account_id, profileId: tpl.profile_id, templateName: tpl.template_name, language: tpl.language,
        name: `[CRM] ${tpl.name} · ${first}`.slice(0, 200), description: `Disparo pelo CRM por ${seller.nome_completo}. ${label}`.slice(0, 1000),
        variableMap: tpl.variable_map, leadIds, headerMediaUrl: tpl.header_media_url ?? undefined,
        buttonLinks: tpl.button_links ?? {}, buttonReplies: tpl.button_replies ?? {},
        perHour: tpl.per_hour ?? undefined, perDay: tpl.per_day ?? undefined, costPerMessage: tpl.cost_per_message ?? undefined,
        eventId: tpl.event_id ?? undefined, leadFilters: { crm_target: key, crm_target_label: label }, segmentName: `CRM · ${label}`.slice(0, 200),
      }),
    });
    const out = await r.json().catch(() => null);
    if (!r.ok || !out?.ok) throw new HttpError(out?.error || "O WhatsApp oficial não confirmou o disparo.", r.status >= 400 && r.status < 500 ? 409 : 502);
    return { ok: true, added: out.added ?? 0, skipped: out.skipped ?? 0, total: out.total ?? leadIds.length, scheduled: !!out.scheduled,
      scheduled_at: out.scheduled_at ?? null, last_slot_at: out.last_slot_at ?? null, failed_groups: out.failed_groups ?? 0, label };
  }

  async function remove(ctx: any, raw: unknown) {
    if (!ctx.actor.isAdmin) throw new HttpError("Só administradores retiram modelos do CRM.", 403);
    const { template_id } = parse(IdIn, raw);
    const { error } = await sb.from("crm_wa_templates").update({ is_active: false, updated_at: new Date().toISOString() }).eq("id", template_id);
    if (error) throw new HttpError("Não foi possível retirar o modelo.", 500);
    return { ok: true };
  }

  return { wa_templates: list, wa_template_preview: preview, wa_template_send: send, wa_template_remove: remove };
}
