// crm-actions — CRM nativo (Fase 1: Funil de vendas por vendedor).
// Toda leitura e escrita do CRM passa aqui: a função identifica o membro da
// equipe pela sessão (e-mail confirmado ou login por celular), confere que o
// negócio é dele (ou que é administrador) e só então lê/grava com a chave de
// serviço. Enquanto o PipeRun estiver em uso, cada ação é gravada lá primeiro
// e depois espelhada aqui, para a sincronização não desfazer a alteração.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { addDealNote, moveDealToStage, piperunGet, piperunPost, piperunPut, updateDealOwner } from "../_shared/piperun-field-map.ts";
import { findTeamMemberByPhone } from "../_shared/team-phone-match.ts";
import {
  ACTIVITY_KINDS, ACTIVITY_LABEL, canAccessDeal, closeBlock, piperunLocalDateTime, safeFileName, type Actor,
} from "./rules.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PIPERUN_KEY = Deno.env.get("PIPERUN_API_KEY") ?? "";
const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY") ?? "";
const GOOGLE_CALENDAR_API_KEY = Deno.env.get("GOOGLE_CALENDAR_API_KEY") ?? "";
const CAL = "https://connector-gateway.lovable.dev/google_calendar/calendar/v3";
const TASK_ACTIVITY_TYPE_ID = 54385;
const BUCKET = "crm-deal-files";
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const VENDAS = 18784;

const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const fail = (message: string, status = 400) => json({ ok: false, error: message }, status);
const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

type TeamMember = {
  id: string; nome_completo: string; email: string | null; role: string | null; piperun_owner_id: string | null;
  whatsapp_number?: string | null; evolution_phone?: string | null; notification_phone?: string | null;
};
type Ctx = { userId: string; tm: TeamMember | null; actor: Actor; displayName: string };

const TM_COLS = "id, nome_completo, email, role, piperun_owner_id, whatsapp_number, evolution_phone, notification_phone";
const ownerIdOf = (tm: { piperun_owner_id: string | null } | null) =>
  tm && /^\d+$/.test(String(tm.piperun_owner_id ?? "")) ? Number(tm.piperun_owner_id) : null;

// ── Identidade (sempre no servidor) ──
async function resolveCtx(req: Request): Promise<Ctx | null> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await sb.auth.getUser(token);
  const user = data?.user;
  if (error || !user?.email) return null;
  const email = user.email.toLowerCase();
  const { data: adminFlag } = await sb.rpc("is_admin", { user_id: user.id });
  const { data: tms } = await sb.from("team_members").select(TM_COLS).eq("ativo", true);
  const list = (tms ?? []) as TeamMember[];
  let tm: TeamMember | null = null;
  const m = email.match(/^(\d{10,15})@phone\.smartdent\.local$/);
  if (m) tm = findTeamMemberByPhone(list as any, m[1]) as TeamMember | null;
  else if (user.email_confirmed_at) tm = list.find((t) => (t.email ?? "").toLowerCase() === email) ?? null;
  const isAdmin = adminFlag === true;
  if (!isAdmin && !tm) return null;
  return {
    userId: user.id, tm,
    actor: { isAdmin, ownerId: ownerIdOf(tm), name: tm?.nome_completo ?? null },
    displayName: tm?.nome_completo ?? user.email,
  };
}

const DEAL_COLS =
  "id, piperun_deal_id, lead_id, person_id, company_id, pipeline_id, pipeline_name, stage_id, stage_name, status, value, value_ps, value_mrr, product, owner_id, owner_name, origin_name, piperun_origin_name, loss_reason, loss_comment, deal_title, piperun_created_at, created_at, closed_at, last_contact_at, last_stage_updated_at, piperun_updated_at, tags, temperature";

async function loadDeal(ctx: Ctx, dealId: string) {
  const { data: deal } = await sb.from("deals").select(DEAL_COLS).eq("id", dealId).maybeSingle();
  if (!deal || !canAccessDeal(ctx.actor, deal as any)) return null; // mesma resposta para inexistente e sem acesso
  return deal as any;
}

/** Lead canônico do negócio (segue merged_into). */
async function canonicalLeadId(leadId: string | null): Promise<string | null> {
  let id = leadId;
  for (let i = 0; i < 5 && id; i++) {
    const { data } = await sb.from("lia_attendances").select("id, merged_into").eq("id", id).maybeSingle();
    if (!data) return null;
    if (!data.merged_into) return data.id as string;
    id = data.merged_into as string;
  }
  return null;
}

async function stagesOf(pipelineId: number) {
  const { data: p } = await sb.from("crm_pipelines").select("id, piperun_pipeline_id, piperun_name, display_name").eq("piperun_pipeline_id", pipelineId).maybeSingle();
  if (!p) return { pipeline: null, stages: [] as any[] };
  const { data: stages } = await sb.from("crm_pipeline_stages")
    .select("id, piperun_stage_id, piperun_name, display_name, position, color, allow_win, allow_lose")
    .eq("pipeline_id", p.id).eq("is_active", true).order("position");
  return { pipeline: p, stages: stages ?? [] };
}

async function currentStage(deal: any) {
  const { data } = await sb.rpc("fn_crm_resolve_stage", { p_pipeline: deal.pipeline_id, p_stage_id: deal.stage_id, p_stage_name: deal.stage_name });
  if (!data) return null;
  const { data: s } = await sb.from("crm_pipeline_stages").select("id, piperun_stage_id, piperun_name, display_name, allow_win, allow_lose").eq("id", data).maybeSingle();
  return s ?? null;
}

async function logTimeline(deal: any, type: string, key: string, data: Record<string, unknown>, ctx: Ctx) {
  const leadId = await canonicalLeadId(deal.lead_id);
  if (!leadId) return;
  const { error } = await sb.from("lead_activity_log").insert({
    lead_id: leadId, event_type: type, event_timestamp: new Date().toISOString(),
    event_data: { ...data, deal_id: deal.piperun_deal_id, crm_deal_uuid: deal.id, by: ctx.displayName },
    entity_type: "deal", entity_id: String(deal.piperun_deal_id ?? deal.id), entity_name: deal.deal_title ?? null,
    source_channel: "crm_nativo", dedupe_hash: `crm:${type}:${key}`,
  });
  if (error) console.warn("[crm-actions] timeline", type, error.message);
}

const piperunDealId = (deal: any) => {
  const n = Number(deal.piperun_deal_id);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const requirePiperun = (deal: any) => {
  const id = piperunDealId(deal);
  if (!id) throw new HttpError("Este negócio não tem vínculo com o PipeRun; a ação não pôde ser gravada.", 409);
  if (!PIPERUN_KEY) throw new HttpError("Integração com o PipeRun não configurada.", 500);
  return id;
};
class HttpError extends Error { constructor(msg: string, public status = 400) { super(msg); } }

// ── Entradas ──
const uuid = z.string().uuid();
const BoardIn = z.object({
  pipeline_id: z.number().int().optional(), owner: z.string().max(64).optional().nullable(),
  search: z.string().max(120).optional().nullable(), limit: z.number().int().min(1).max(500).optional(),
  sort: z.enum(["recent", "oldest", "created", "value"]).optional(), period_days: z.number().int().min(1).max(3650).optional().nullable(),
});
const DealIn = z.object({ deal_id: uuid });
const MoveIn = z.object({ deal_id: uuid, stage_id: uuid });
const CloseIn = z.object({ deal_id: uuid, outcome: z.enum(["won", "lost"]), lost_reason_id: z.number().int().optional().nullable(), lost_reason_name: z.string().max(200).optional().nullable(), comment: z.string().max(2000).optional().nullable() });
const NoteIn = z.object({ deal_id: uuid, body: z.string().trim().min(1).max(5000) });
const ActivityIn = z.object({
  deal_id: uuid, kind: z.enum(ACTIVITY_KINDS), title: z.string().trim().min(1).max(300),
  due_at: z.string().datetime().optional().nullable(), done: z.boolean().optional(), assigned_team_member_id: uuid.optional().nullable(),
});
const ToggleIn = z.object({ activity_id: uuid, done: z.boolean() });
const ActivityIdIn = z.object({ activity_id: uuid });
const MeetingIn = z.object({ deal_id: uuid, title: z.string().trim().min(1).max(300), start_at: z.string().datetime(), duration_min: z.number().int().min(15).max(240).optional() });
const SendIn = z.object({ deal_id: uuid, message: z.string().trim().min(1).max(4000) });
const UploadIn = z.object({ deal_id: uuid, file_name: z.string().trim().min(1).max(200), mime_type: z.string().max(120).optional().nullable(), size_bytes: z.number().int().min(1).max(MAX_FILE_BYTES) });
const FileIn = z.object({ file_id: uuid });
const OwnerIn = z.object({ deal_id: uuid, team_member_id: uuid });

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw new HttpError("Dados inválidos: " + r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; "), 400);
  return r.data;
}

// ── Ações ──
async function actionBoard(ctx: Ctx, raw: unknown) {
  const input = parse(BoardIn, raw);
  const pipelineId = input.pipeline_id ?? VENDAS;
  const { pipeline, stages } = await stagesOf(pipelineId);
  if (!pipeline) throw new HttpError("Funil não encontrado.", 404);
  const { data: pipelines, error: pipelinesError } = await sb.from("crm_pipelines")
    .select("id, piperun_pipeline_id, piperun_name, display_name").eq("is_active", true).order("position");
  if (pipelinesError) throw new HttpError("Não foi possível carregar a lista de funis.", 500);

  let all = false, ownerId = ctx.actor.ownerId, ownerName = ctx.actor.name, ownerKey = ctx.tm?.id ?? "all";
  let sellers: Array<{ id: string; nome: string }> = [];
  if (ctx.actor.isAdmin) {
    const { data: tms } = await sb.from("team_members").select("id, nome_completo, piperun_owner_id, role").eq("ativo", true).order("nome_completo");
    sellers = (tms ?? []).filter((t: any) => /^\d+$/.test(String(t.piperun_owner_id ?? ""))).map((t: any) => ({ id: t.id, nome: t.nome_completo }));
    const pick = input.owner ?? "all";
    if (pick === "all") { all = true; ownerKey = "all"; }
    else {
      const t = (tms ?? []).find((x: any) => x.id === pick) as any;
      if (!t) throw new HttpError("Responsável não encontrado.", 404);
      ownerId = ownerIdOf(t); ownerName = t.nome_completo; ownerKey = t.id;
    }
  }
  const from = input.period_days ? new Date(Date.now() - input.period_days * 86400_000).toISOString() : null;
  const { data: board, error } = await sb.rpc("fn_crm_board", {
    p_pipeline: pipelineId, p_all: all, p_owner_id: ownerId, p_owner_name: ownerName,
    p_search: input.search?.trim() || null, p_limit: input.limit ?? 40, p_sort: input.sort ?? "recent", p_from: from,
  });
  if (error) throw new HttpError("Não foi possível carregar o funil: " + error.message, 500);
  return {
    me: { name: ctx.displayName, is_admin: ctx.actor.isAdmin, team_member_id: ctx.tm?.id ?? null },
    pipeline, pipelines: pipelines ?? [], stages, sellers, owner: ownerKey, board,
  };
}

const LEAD_COLS =
  "id, nome, email, telefone_normalized, telefone_raw, area_atuacao, especialidade, produto_interesse, produto_interesse_auto, pais_origem, tem_scanner, tem_impressora, cidade, uf, origem_campanha, origem_primeiro_contato, form_name, source, lead_status, temperatura_lead, empresa_nome, empresa_cnpj, empresa_cidade, empresa_uf, pessoa_cargo, id_cliente_smart, codigo_contrato, informacao_desejada, whatsapp_lid, whatsapp_opt_out, data_primeiro_contato, created_at, updated_at";

async function actionDeal(ctx: Ctx, raw: unknown) {
  const { deal_id } = parse(DealIn, raw);
  const deal = await loadDeal(ctx, deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const leadId = await canonicalLeadId(deal.lead_id);
  const [lead, person, company, activities, notes, files, events, stageInfo, stage] = await Promise.all([
    leadId ? sb.from("lia_attendances").select(LEAD_COLS).eq("id", leadId).is("merged_into", null).maybeSingle().then((r) => r.data) : null,
    deal.person_id ? sb.from("people").select("id, nome, email, telefone_normalized, cargo").eq("id", deal.person_id).maybeSingle().then((r) => r.data) : null,
    deal.company_id ? sb.from("companies").select("id, nome, razao_social, cnpj, cidade, uf, segmento, website").eq("id", deal.company_id).maybeSingle().then((r) => r.data) : null,
    sb.from("crm_activities").select("*").eq("deal_id", deal.id).order("done_at", { ascending: true, nullsFirst: true }).order("due_at", { ascending: true, nullsFirst: false }).then((r) => r.data ?? []),
    sb.from("crm_notes").select("*").eq("deal_id", deal.id).order("created_at", { ascending: false }).limit(200).then((r) => r.data ?? []),
    sb.from("crm_deal_files").select("*").eq("deal_id", deal.id).order("created_at", { ascending: false }).then((r) => r.data ?? []),
    leadId
      ? sb.from("lead_activity_log").select("id, event_type, event_timestamp, event_data").eq("lead_id", leadId).eq("source_channel", "crm_nativo")
        .eq("entity_id", String(deal.piperun_deal_id ?? deal.id)).order("event_timestamp", { ascending: false }).limit(100).then((r) => r.data ?? [])
      : [],
    stagesOf(deal.pipeline_id),
    currentStage(deal),
  ]);
  return {
    deal: { ...deal, lead_id: leadId, crm_stage_id: stage?.id ?? null },
    lead, person, company, activities, notes, files, events,
    pipeline: stageInfo.pipeline, stages: stageInfo.stages,
    can_edit_owner: ctx.actor.isAdmin,
  };
}

async function actionMove(ctx: Ctx, raw: unknown) {
  const input = parse(MoveIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  if (deal.status !== "aberta") throw new HttpError("Só negócios em aberto mudam de etapa.", 409);
  const { data: target } = await sb.from("crm_pipeline_stages")
    .select("id, piperun_stage_id, piperun_name, display_name, pipeline:crm_pipelines(piperun_pipeline_id)").eq("id", input.stage_id).maybeSingle();
  if (!target || (target as any).pipeline?.piperun_pipeline_id !== deal.pipeline_id) throw new HttpError("Etapa inválida para este funil.", 400);
  const from = await currentStage(deal);
  if (from?.id === target.id) return { ok: true, unchanged: true };
  const res = await moveDealToStage(PIPERUN_KEY, requirePiperun(deal), target.piperun_stage_id);
  if (!res.success) throw new HttpError("O PipeRun recusou a mudança de etapa. Nada foi alterado.", 502);
  const now = new Date().toISOString();
  await sb.from("deals").update({ stage_id: target.piperun_stage_id, stage_name: target.piperun_name, last_stage_updated_at: now }).eq("id", deal.id);
  await logTimeline(deal, "crm_stage_moved", `${deal.id}:${now}`, { from: from?.display_name ?? deal.stage_name, to: target.display_name }, ctx);
  return { ok: true, stage_id: target.id };
}

async function actionLostReasons() {
  if (!PIPERUN_KEY) return { reasons: [] };
  const res = await piperunGet(PIPERUN_KEY, "lostReasons", { show: 200 });
  const items = ((res.data as any)?.data ?? []) as Array<Record<string, unknown>>;
  const reasons = items
    .filter((r) => r?.id && r?.name && !(r.status === true || r.status === 1 || r.status === "1"))
    .map((r) => ({ id: Number(r.id), name: String(r.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return { reasons };
}

async function actionClose(ctx: Ctx, raw: unknown) {
  const input = parse(CloseIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  if (deal.status !== "aberta") throw new HttpError("Este negócio já está fechado.", 409);
  const blocked = closeBlock(await currentStage(deal), input.outcome);
  if (blocked) throw new HttpError(blocked, 409);
  const pid = requirePiperun(deal);
  const now = new Date();
  const closedAt = piperunLocalDateTime(now);
  if (input.outcome === "won") {
    const res = await piperunPut(PIPERUN_KEY, `deals/${pid}`, { status: 1, closed_at: closedAt });
    if (!res.success) throw new HttpError("O PipeRun recusou marcar como ganho. Nada foi alterado.", 502);
    await sb.from("deals").update({ status: "ganha", closed_at: now.toISOString() }).eq("id", deal.id);
  } else {
    if (!input.lost_reason_id) throw new HttpError("Informe o motivo da perda.", 400);
    const res = await piperunPut(PIPERUN_KEY, `deals/${pid}`, {
      status: 3, lost_reason_id: input.lost_reason_id, reason_close: input.comment ?? "", closed_at: closedAt,
    });
    if (!res.success) throw new HttpError("O PipeRun recusou marcar como perdido. Nada foi alterado.", 502);
    await sb.from("deals").update({
      status: "perdida", closed_at: now.toISOString(), loss_reason: input.lost_reason_name ?? null, loss_comment: input.comment ?? null,
    }).eq("id", deal.id);
  }
  await logTimeline(deal, "crm_deal_closed_manual", `${deal.id}:${input.outcome}`, { outcome: input.outcome, reason: input.lost_reason_name ?? null, comment: input.comment ?? null }, ctx);
  return { ok: true };
}

async function actionNote(ctx: Ctx, raw: unknown) {
  const input = parse(NoteIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  let synced = false;
  const pid = piperunDealId(deal);
  if (pid && PIPERUN_KEY) {
    const res = await addDealNote(PIPERUN_KEY, pid, `<b>${esc(ctx.displayName)}</b> (CRM Smart Dent)<br>${esc(input.body).replace(/\n/g, "<br>")}`);
    synced = res.success;
  }
  const { data: note, error } = await sb.from("crm_notes").insert({
    deal_id: deal.id, lead_id: await canonicalLeadId(deal.lead_id), body: input.body,
    created_by: ctx.userId, created_by_name: ctx.displayName, piperun_synced: synced,
  }).select("*").single();
  if (error) throw new HttpError("Não foi possível salvar a nota.", 500);
  await logTimeline(deal, "crm_note_added", note.id, { note: input.body.slice(0, 1000) }, ctx);
  return { ok: true, note, piperun_synced: synced };
}

async function createPiperunActivity(deal: any, title: string, startIso: string, durationMin: number, description = "") {
  const pid = piperunDealId(deal);
  if (!pid || !PIPERUN_KEY) return null;
  const payload: Record<string, unknown> = {
    title, activity_type_id: TASK_ACTIVITY_TYPE_ID, deal_id: pid, status: 0,
    start_at: piperunLocalDateTime(startIso), duration: durationMin, description,
  };
  if (deal.owner_id) payload.owner_id = Number(deal.owner_id);
  const res = await piperunPost(PIPERUN_KEY, "activities", payload);
  const id = Number((res.data as any)?.data?.id);
  return res.success && Number.isFinite(id) ? id : null;
}

async function actionActivity(ctx: Ctx, raw: unknown) {
  const input = parse(ActivityIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  let assignedName: string | null = ctx.tm?.nome_completo ?? null, assignedId: string | null = ctx.tm?.id ?? null;
  if (input.assigned_team_member_id && ctx.actor.isAdmin) {
    const { data: t } = await sb.from("team_members").select("id, nome_completo").eq("id", input.assigned_team_member_id).maybeSingle();
    if (t) { assignedId = t.id; assignedName = t.nome_completo; }
  }
  const label = ACTIVITY_LABEL[input.kind];
  const done = input.done === true;
  let piperunActivityId: number | null = null;
  if (!done && input.due_at) {
    piperunActivityId = await createPiperunActivity(deal, `${label}: ${input.title}`, input.due_at, 30, `Criada no CRM Smart Dent por ${ctx.displayName}.`);
  } else {
    const pid = piperunDealId(deal);
    if (pid && PIPERUN_KEY) await addDealNote(PIPERUN_KEY, pid, `<b>${esc(label)} ${done ? "registrada" : "criada"}</b> por ${esc(ctx.displayName)} (CRM Smart Dent)<br>${esc(input.title)}`);
  }
  const { data: activity, error } = await sb.from("crm_activities").insert({
    deal_id: deal.id, lead_id: await canonicalLeadId(deal.lead_id), kind: input.kind, title: input.title,
    due_at: input.due_at ?? null, done_at: done ? new Date().toISOString() : null,
    assigned_team_member_id: assignedId, assigned_name: assignedName,
    created_by: ctx.userId, created_by_name: ctx.displayName, piperun_activity_id: piperunActivityId,
  }).select("*").single();
  if (error) throw new HttpError("Não foi possível salvar a atividade.", 500);
  await logTimeline(deal, "crm_activity_created", activity.id, { kind: input.kind, title: input.title, due_at: input.due_at ?? null, done }, ctx);
  return { ok: true, activity };
}

async function loadActivity(ctx: Ctx, activityId: string) {
  const { data: a } = await sb.from("crm_activities").select("*").eq("id", activityId).maybeSingle();
  if (!a) return null;
  const deal = await loadDeal(ctx, a.deal_id);
  return deal ? { activity: a as any, deal } : null;
}

async function actionToggle(ctx: Ctx, raw: unknown) {
  const input = parse(ToggleIn, raw);
  const hit = await loadActivity(ctx, input.activity_id);
  if (!hit) throw new HttpError("Atividade não encontrada.", 404);
  const doneAt = input.done ? new Date().toISOString() : null;
  await sb.from("crm_activities").update({ done_at: doneAt }).eq("id", hit.activity.id);
  if (input.done) {
    const pid = piperunDealId(hit.deal);
    if (pid && PIPERUN_KEY) await addDealNote(PIPERUN_KEY, pid, `<b>Atividade concluída</b> por ${esc(ctx.displayName)} (CRM Smart Dent)<br>${esc(ACTIVITY_LABEL[hit.activity.kind as keyof typeof ACTIVITY_LABEL] ?? "")}: ${esc(hit.activity.title)}`);
    await logTimeline(hit.deal, "crm_activity_done", `${hit.activity.id}:${doneAt}`, { kind: hit.activity.kind, title: hit.activity.title }, ctx);
  }
  return { ok: true };
}

async function actionActivityDelete(ctx: Ctx, raw: unknown) {
  const input = parse(ActivityIdIn, raw);
  const hit = await loadActivity(ctx, input.activity_id);
  if (!hit) throw new HttpError("Atividade não encontrada.", 404);
  await sb.from("crm_activities").delete().eq("id", hit.activity.id);
  return { ok: true };
}

async function createMeet(summary: string, description: string, startIso: string, endIso: string): Promise<string | null> {
  if (!LOVABLE_API_KEY || !GOOGLE_CALENDAR_API_KEY) return null;
  try {
    const r = await fetch(`${CAL}/calendars/primary/events?conferenceDataVersion=1&sendUpdates=none`, {
      method: "POST",
      headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "X-Connection-Api-Key": GOOGLE_CALENDAR_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        summary, description,
        start: { dateTime: startIso, timeZone: "America/Sao_Paulo" },
        end: { dateTime: endIso, timeZone: "America/Sao_Paulo" },
        conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } },
        extendedProperties: { private: { source: "crm-actions" } },
      }),
    });
    const ev = await r.json().catch(() => null);
    if (!r.ok) { console.warn("[crm-actions] calendar", r.status, JSON.stringify(ev).slice(0, 300)); return null; }
    const ep = ev?.conferenceData?.entryPoints?.find((e: any) => e.entryPointType === "video");
    return ep?.uri ?? ev?.hangoutLink ?? null;
  } catch (e) { console.warn("[crm-actions] calendar error", e); return null; }
}

async function actionMeeting(ctx: Ctx, raw: unknown) {
  const input = parse(MeetingIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const duration = input.duration_min ?? 45;
  const start = new Date(input.start_at);
  const end = new Date(start.getTime() + duration * 60_000);
  const meetUrl = await createMeet(input.title, `Reunião agendada no CRM Smart Dent por ${ctx.displayName}.`, start.toISOString(), end.toISOString());
  const piperunActivityId = await createPiperunActivity(deal, `Reunião: ${input.title}`, start.toISOString(), duration, meetUrl ? `Google Meet: ${meetUrl}` : "");
  const pid = piperunDealId(deal);
  if (pid && PIPERUN_KEY && meetUrl) {
    await addDealNote(PIPERUN_KEY, pid, `<b>Reunião agendada</b> por ${esc(ctx.displayName)} (CRM Smart Dent)<br>${esc(input.title)}<br>Google Meet: <a href="${esc(meetUrl)}">${esc(meetUrl)}</a>`);
  }
  const { data: activity, error } = await sb.from("crm_activities").insert({
    deal_id: deal.id, lead_id: await canonicalLeadId(deal.lead_id), kind: "reuniao", title: input.title,
    due_at: start.toISOString(), meeting_url: meetUrl, assigned_team_member_id: ctx.tm?.id ?? null, assigned_name: ctx.tm?.nome_completo ?? null,
    created_by: ctx.userId, created_by_name: ctx.displayName, piperun_activity_id: piperunActivityId,
  }).select("*").single();
  if (error) throw new HttpError("Não foi possível salvar a reunião.", 500);
  await logTimeline(deal, "crm_meeting_scheduled", activity.id, { title: input.title, start_at: start.toISOString(), meeting_url: meetUrl }, ctx);
  return { ok: true, activity, meeting_url: meetUrl };
}

async function leadIdsOf(deal: any): Promise<string[]> {
  const canonical = await canonicalLeadId(deal.lead_id);
  return [...new Set([canonical, deal.lead_id].filter(Boolean) as string[])];
}

async function actionConversation(ctx: Ctx, raw: unknown) {
  const { deal_id } = parse(DealIn, raw);
  const deal = await loadDeal(ctx, deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const ids = await leadIdsOf(deal);
  if (!ids.length) return { messages: [], phone: null };
  const [{ data: msgs }, { data: lead }] = await Promise.all([
    sb.from("whatsapp_inbox").select("id, created_at, message_text, media_url, media_type, direction, sender_name, instance_name")
      .in("lead_id", ids).or("is_group.is.null,is_group.eq.false").order("created_at", { ascending: false }).limit(150),
    sb.from("lia_attendances").select("telefone_normalized, whatsapp_opt_out").eq("id", ids[0]).is("merged_into", null).maybeSingle(),
  ]);
  return { messages: (msgs ?? []).reverse(), phone: lead?.telefone_normalized ?? null, opt_out: lead?.whatsapp_opt_out === true };
}

async function actionSend(ctx: Ctx, raw: unknown) {
  const input = parse(SendIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const leadId = await canonicalLeadId(deal.lead_id);
  if (!leadId) throw new HttpError("Este negócio não está ligado a um lead.", 409);
  const { data: lead } = await sb.from("lia_attendances").select("telefone_normalized, whatsapp_opt_out").eq("id", leadId).is("merged_into", null).maybeSingle();
  if (!lead?.telefone_normalized) throw new HttpError("O lead não tem telefone cadastrado.", 409);
  // Envia sempre pelo número do próprio vendedor; sem troca silenciosa para outro número.
  let senderId = ctx.tm?.id ?? null;
  if (!senderId && deal.owner_id) {
    const { data: owner } = await sb.from("team_members").select("id").eq("piperun_owner_id", String(deal.owner_id)).eq("ativo", true).limit(1).maybeSingle();
    senderId = owner?.id ?? null;
  }
  if (!senderId) throw new HttpError("Não há um número de WhatsApp de vendedor para este envio.", 409);
  const { data: sender } = await sb.from("team_members").select("id, evolution_instance_name, evolution_enabled, evolution_status").eq("id", senderId).maybeSingle();
  const usable = !!sender?.evolution_instance_name && sender.evolution_enabled !== false && (sender.evolution_status ?? "connected") === "connected";
  if (!usable) throw new HttpError("O WhatsApp deste vendedor não está conectado. Reconecte em Equipe antes de enviar.", 409);
  const r = await fetch(`${SUPABASE_URL}/functions/v1/smart-ops-wa-send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ team_member_id: senderId, phone: lead.telefone_normalized, message: input.message, lead_id: leadId, source: "crm_nativo" }),
  });
  const out = await r.json().catch(() => null);
  if (!r.ok || out?.success === false) throw new HttpError(out?.detail || "O WhatsApp não confirmou o envio da mensagem.", 502);
  return { ok: true };
}

async function actionUpload(ctx: Ctx, raw: unknown) {
  const input = parse(UploadIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const path = `${deal.id}/${crypto.randomUUID()}-${safeFileName(input.file_name)}`;
  const { data: signed, error } = await sb.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !signed) throw new HttpError("Não foi possível preparar o envio do arquivo.", 500);
  const { data: file, error: insErr } = await sb.from("crm_deal_files").insert({
    deal_id: deal.id, lead_id: await canonicalLeadId(deal.lead_id), storage_path: path, file_name: input.file_name,
    mime_type: input.mime_type ?? null, size_bytes: input.size_bytes, created_by: ctx.userId, created_by_name: ctx.displayName,
  }).select("*").single();
  if (insErr) throw new HttpError("Não foi possível registrar o arquivo.", 500);
  return { ok: true, file, upload: { path, token: signed.token } };
}

async function loadFile(ctx: Ctx, fileId: string) {
  const { data: f } = await sb.from("crm_deal_files").select("*").eq("id", fileId).maybeSingle();
  if (!f) return null;
  return (await loadDeal(ctx, f.deal_id)) ? (f as any) : null;
}

async function actionFileUrl(ctx: Ctx, raw: unknown) {
  const f = await loadFile(ctx, parse(FileIn, raw).file_id);
  if (!f) throw new HttpError("Arquivo não encontrado.", 404);
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(f.storage_path, 300, { download: f.file_name });
  if (error || !data) throw new HttpError("Arquivo indisponível.", 404);
  return { url: data.signedUrl };
}

async function actionFileDelete(ctx: Ctx, raw: unknown) {
  const f = await loadFile(ctx, parse(FileIn, raw).file_id);
  if (!f) throw new HttpError("Arquivo não encontrado.", 404);
  await sb.storage.from(BUCKET).remove([f.storage_path]);
  await sb.from("crm_deal_files").delete().eq("id", f.id);
  return { ok: true };
}

async function actionOwner(ctx: Ctx, raw: unknown) {
  if (!ctx.actor.isAdmin) throw new HttpError("Somente administradores trocam o responsável.", 403);
  const input = parse(OwnerIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const { data: t } = await sb.from("team_members").select("id, nome_completo, piperun_owner_id").eq("id", input.team_member_id).eq("ativo", true).maybeSingle();
  const newOwner = ownerIdOf(t as any);
  if (!t || !newOwner) throw new HttpError("Responsável sem vínculo com o PipeRun.", 400);
  const res = await updateDealOwner(PIPERUN_KEY, requirePiperun(deal), newOwner);
  if (!res.success) throw new HttpError("O PipeRun recusou a troca de responsável. Nada foi alterado.", 502);
  await sb.from("deals").update({ owner_id: newOwner, owner_name: t.nome_completo }).eq("id", deal.id);
  await logTimeline(deal, "crm_owner_changed", `${deal.id}:${Date.now()}`, { from: deal.owner_name, to: t.nome_completo }, ctx);
  return { ok: true };
}

const ACTIONS: Record<string, (ctx: Ctx, data: unknown) => Promise<unknown>> = {
  board: actionBoard, deal: actionDeal, move_stage: actionMove, lost_reasons: () => actionLostReasons(), close: actionClose,
  add_note: actionNote, add_activity: actionActivity, toggle_activity: actionToggle, delete_activity: actionActivityDelete,
  schedule_meeting: actionMeeting, conversation: actionConversation, send_message: actionSend,
  file_upload: actionUpload, file_url: actionFileUrl, file_delete: actionFileDelete, set_owner: actionOwner,
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("Método não permitido.", 405);
  try {
    const ctx = await resolveCtx(req);
    if (!ctx) return fail("Acesso restrito à equipe Smart Dent. Entre com o seu login.", 401);
    const body = await req.json().catch(() => null);
    const action = String(body?.action ?? "");
    const handler = ACTIONS[action];
    if (!handler) return fail("Ação desconhecida.", 400);
    const out = await handler(ctx, body?.data);
    return json({ ok: true, ...(out as Record<string, unknown>) });
  } catch (e) {
    if (e instanceof HttpError) return fail(e.message, e.status);
    console.error("[crm-actions] erro", e);
    return fail("Erro inesperado no CRM.", 500);
  }
});
