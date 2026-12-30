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
import { loadCurrentTablePrices, isFreeSample } from "../_shared/commercial-prices.ts";
import { syncProfessionalToCrm } from "../_shared/professional-crm-sync.ts";
import { lookupCnpj } from "../_shared/cnpj-lookup.ts";
import { canEditProposal, proposalEditReset, proposalRevisionToken } from "../_shared/crm-proposal-edit.ts";
import { normalizeEmptyQualifications } from "./contact-qualifications.ts";
import { boardContact } from "./board-contact.ts";
import { exportAcceptedProposalToOmie, OmieExportError, omieProposalBlock, removeOmieOrderForReopen } from "../_shared/omie-order.ts";
import { refreshInstanceStatus } from "./instance-status.ts";
import { isAdminUser } from "../_shared/admin-role.ts";
import { leadSummaryActions } from "./lead-summary.ts";
import { leadLicensesActions } from "./lead-licenses.ts";
import { sellerPhotoIndex } from "./seller-photo.ts";
import { leadPhotoUrls } from "./lead-photo.ts";
import { CS_PIPELINE, CS_TRAINING_FILTERS, csSignalsIndex } from "./cs-signals.ts";
import { isStatementTimeout, readWithTimeoutRetry } from "./read-retry.ts";
import { loadCompanyHistory } from "./company-history.ts";
import { loadOrganizationOpenVendasDeal } from "../_shared/organization-golden-rule.ts";
import { newProposalToken, proposalApprovalBlock, proposalLink, proposalTimelineRow } from "../_shared/crm-proposal-link.ts";
import {
  ACTIVITY_KINDS, ACTIVITY_LABEL, canAccessDeal, closeBlock, reopenBlock, crmAccess, contractParty, defaultContractEntity, piperunLocalDateTime, proposalTotals, safeFileName, type Actor, isCrmFirst, pipelineMoveMode, targetStage, CARRIERS, PAYMENT_METHODS_MRR, PAYMENT_METHODS_PS, DASHBOARD_PERIODS, dashboardRange, contactView, splitSellers } from "./rules.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PIPERUN_KEY = Deno.env.get("PIPERUN_API_KEY") ?? "";
const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY") ?? "";
import { GatewayError, streamResponse, transcribeAudio } from "npm:@lovable.dev/ai-gateway@0.1.22";
import { voiceNoteProblem, voiceNoteExtension, VOICE_NOTE_MAX_BASE64 } from "./voice-note.ts";
import { responsibleForCall, accountForCall, callAllowed, zernioCallRequest, type CallOwner, type CallAccount } from "./whatsapp-call.ts";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { RI_SYSTEM_CTX, revenueIntelActions } from "./revenue-intel-actions.ts";
import { waDispatchActions } from "./wa-dispatch.ts";
import { BUILDER_TEXT_FIELDS, BUILDER_TEXT_LIMITS, GROUP_URL_PREFIX, PLAYBOOK_ACTIONS, STORE_URL_PREFIX, builderInstructions, builderSchema, describePlaybook, describeResources, emptyResources, parseTeamMarker, playbookProblems, scheduleFromPreset, type AgentPlaybook, type AgentResources } from "../_shared/crm-agent-playbooks.ts";
import { adaptiveBlock } from "../_shared/sdr-adaptive.ts";
import { alreadyForwarded, impliedAction, isSupply, buildOptions, confirmationMessage, directHandoffMessage, offerMessage, parseSchedMarker, schedulingBlock, SCHED_RULES_VERSION, slotLabel, type SchedMark, type SchedOption } from "../_shared/smart-scheduling.ts";
import { loadProductGroup, loadSellerBusy, recentOffered, searchWindow, type SchedSeller } from "../_shared/sdr-scheduling-load.ts";
import { loadAdaptiveContext } from "../_shared/sdr-adaptive-load.ts";
import { AGENT_MODEL, AGENT_TIMEZONES, AGENT_TOOL_LABELS, FOLLOWUP_STATUSES, agentInstances, officialInstanceRows, agentSystemPrompt, toolsPrompt, defaultAgent, instanceConflicts, segmentReply, type AgentConfig, type InstanceRow, type OfficialInstanceRow } from "../_shared/crm-agents.ts";
const GOOGLE_CALENDAR_API_KEY = Deno.env.get("GOOGLE_CALENDAR_API_KEY") ?? "";
import { scheduleCrmMeeting } from "../_shared/crm-meeting.ts";
const MEETING_ENV = { supabaseUrl: SUPABASE_URL, lovableKey: LOVABLE_API_KEY, calendarKey: GOOGLE_CALENDAR_API_KEY, piperunKey: PIPERUN_KEY };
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
  whatsapp_number?: string | null; evolution_phone?: string | null; notification_phone?: string | null; crm_enabled?: boolean | null;
};
type Ctx = { userId: string; tm: TeamMember | null; actor: Actor; displayName: string };

const TM_COLS = "id, nome_completo, email, role, piperun_owner_id, whatsapp_number, evolution_phone, notification_phone, crm_enabled";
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
  // A chave de serviço só lê a regra do usuário já validado pelo Auth. Uma
  // falha de banco não pode virar admin=false e um 403 falso.
  let isAdmin: boolean;
  try {
    isAdmin = await isAdminUser(sb, user.id);
  } catch (error) {
    console.error("[crm-actions] permissão de administrador", user.id, error);
    throw new HttpError("Não foi possível confirmar sua permissão agora. Tente novamente.", 503);
  }
  const { data: tms } = await sb.from("team_members").select(TM_COLS).eq("ativo", true);
  const list = (tms ?? []) as TeamMember[];
  let tm: TeamMember | null = null;
  const m = email.match(/^(\d{10,15})@phone\.smartdent\.local$/);
  if (m) tm = findTeamMemberByPhone(list as any, m[1]) as TeamMember | null;
  else if (user.email_confirmed_at) tm = list.find((t) => (t.email ?? "").toLowerCase() === email) ?? null;
  const access = crmAccess(isAdmin, tm);
  if (access === "none") return null;
  if (access === "disabled") throw new HttpError("Seu acesso ao CRM ainda não foi habilitado. Peça a um administrador.", 403);
  return {
    userId: user.id, tm,
    actor: { isAdmin, ownerId: ownerIdOf(tm), name: tm?.nome_completo ?? null },
    displayName: tm?.nome_completo ?? user.email,
  };
}

const DEAL_COLS =
  "id, piperun_deal_id, lead_id, person_id, company_id, pipeline_id, pipeline_name, stage_id, stage_name, status, value, value_ps, value_mrr, product, owner_id, owner_name, origin_name, piperun_origin_name, loss_reason, loss_comment, deal_title, piperun_created_at, created_at, closed_at, last_contact_at, last_stage_updated_at, piperun_updated_at, tags, temperature, billing_entity, crm_contract_entity";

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
// Funis "CRM primeiro" (KOLs): a ação já foi gravada aqui; o envio ao PipeRun é tentado em seguida e nunca desfaz o que foi gravado.
async function pushLater(deal: any, what: string, send: (pid: number) => Promise<{ success: boolean }>): Promise<boolean> {
  const pid = piperunDealId(deal);
  if (!pid || !PIPERUN_KEY) return false;
  try {
    const ok = !!(await send(pid)).success;
    if (!ok) console.warn("[crm-actions] PipeRun não recebeu", what, deal.id);
    return ok;
  } catch (e) { console.warn("[crm-actions] PipeRun falhou", what, deal.id, (e as Error).message); return false; }
}
const requirePiperun = (deal: any) => {
  const id = piperunDealId(deal);
  if (!id) throw new HttpError("Este negócio não tem vínculo com o PipeRun; a ação não pôde ser gravada.", 409);
  if (!PIPERUN_KEY) throw new HttpError("Integração com o PipeRun não configurada.", 500);
  return id;
};
class HttpError extends Error { constructor(msg: string, public status = 400) { super(msg); } }

// ── Entradas ──
// Campos do cadastro de profissionais (os mesmos do Portal Profissional) + dados da pessoa jurídica para contrato.
const CONTACT_TEXT: Record<string, number> = {
  prof_cro: 60, area_atuacao: 120, especialidade: 200, prof_mini_cv: 4000,
  prof_wa_ddi: 6, prof_wa_number: 30, prof_course_wa_ddi: 6, prof_course_wa_number: 30,
  instagram: 200, prof_tiktok: 200, prof_youtube: 300, prof_site: 300,
  prof_cep: 20, prof_city: 120, prof_state: 60, pessoa_cpf: 20,
  empresa_cnpj: 24, empresa_razao_social: 300, empresa_nome: 300, empresa_cidade: 120, empresa_uf: 60, empresa_ie: 40, empresa_email_nf: 200, empresa_telefone: 40,
};
const CONTACT_JSON = ["pessoa_endereco", "empresa_endereco", "prof_qualifications", "prof_university_roles"];
const CONTACT_KEYS = [...Object.keys(CONTACT_TEXT), ...CONTACT_JSON, "prof_photo_url"];

const uuid = z.string().uuid();
const BoardIn = z.object({
  pipeline_id: z.number().int().optional(), owner: z.string().max(64).optional().nullable(),
  search: z.string().max(120).optional().nullable(), limit: z.number().int().min(1).max(500).optional(),
  sort: z.enum(["recent", "oldest", "created", "value"]).optional(), period_days: z.number().int().min(1).max(3650).optional().nullable(),
  status: z.enum(["open", "won", "lost", "deleted"]).default("open"),
  origin: z.string().trim().max(120).nullable().optional(), product: z.string().trim().max(120).nullable().optional(),
  area: z.string().trim().max(120).nullable().optional(), specialty: z.string().trim().max(120).nullable().optional(),
  scanner: z.enum(["yes", "no"]).nullable().optional(), printer: z.enum(["yes", "no"]).nullable().optional(),
  training: z.enum(CS_TRAINING_FILTERS).nullable().optional(), nps: z.enum(["answered", "pending"]).nullable().optional(),
});
const DealIn = z.object({ deal_id: uuid });
const MoveIn = z.object({ deal_id: uuid, stage_id: uuid });
const MovePipelineIn = z.object({ deal_id: uuid, pipeline_id: uuid, stage_id: uuid.optional().nullable() });
const CloseIn = z.object({ deal_id: uuid, outcome: z.enum(["won", "lost"]), lost_reason_id: z.number().int().optional().nullable(), lost_reason_name: z.string().max(200).optional().nullable(), comment: z.string().max(2000).optional().nullable() });
const ReopenIn = z.object({ deal_id: uuid, reason: z.string().trim().min(3).max(2000) });
const NoteIn = z.object({ deal_id: uuid, body: z.string().trim().min(1).max(5000) });
const VoiceNoteIn = z.object({ deal_id: uuid, audio_base64: z.string().min(100).max(VOICE_NOTE_MAX_BASE64), mime_type: z.string().trim().min(5).max(80), duration_seconds: z.number().int().min(1).max(600) });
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
const optText = (max: number) => z.string().max(max).nullable().optional();
const AddrIn = z.object({ street: optText(300), number: optText(60), complement: optText(120), district: optText(120), postal_code: optText(20) }).strict().nullable().optional();
const ContactIn = z.object({
  deal_id: uuid,
  fields: z.object({
    ...Object.fromEntries(Object.entries(CONTACT_TEXT).map(([k, max]) => [k, optText(max)])),
    pessoa_endereco: AddrIn, empresa_endereco: AddrIn,
    prof_qualifications: z.preprocess(normalizeEmptyQualifications, z.record(z.array(z.record(z.unknown())).max(40)).nullable().optional()),
    prof_university_roles: z.array(z.record(z.unknown())).max(40).nullable().optional(),
  }).strict(),
});
const EntityIn = z.object({ deal_id: uuid, entity: z.enum(["pf", "pj"]) });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();
const pctIn = z.number().min(0).max(100).nullable().optional();
const dayIn = z.number().int().min(1).max(31).nullable().optional();
const daysIn = z.number().int().min(0).max(365).nullable().optional();
const oneOf = (list: readonly string[]) => z.string().refine((v) => list.includes(v), "Opção fora da lista.").nullable().optional();
const PaymentTermsIn = z.object({
  ps: z.object({
    method: oneOf(PAYMENT_METHODS_PS.map((m) => m.name)), entry_date: isoDate, entry_pct: pctIn, discount_pct: pctIn,
    installments: z.number().int().min(1).max(60).nullable().optional(), first_term_days: daysIn, interval_days: daysIn, due_day: dayIn,
  }).strict().optional(),
  mrr: z.object({ method: oneOf(PAYMENT_METHODS_MRR.map((m) => m.name)), first_date: isoDate, due_day: dayIn, comment: optText(1000) }).strict().optional(),
  carrier: oneOf(CARRIERS),
}).strict();
const ProposalIn = z.object({
  proposal_id: uuid.optional(), expected_updated_at: z.string().datetime({ offset: true }).optional(),
  deal_id: uuid, contract_entity: z.enum(["pf", "pj"]),
  items: z.array(z.object({
    name: z.string().trim().min(1).max(300), sku: optText(80), group: optText(200),
    quantity: z.number().positive().max(100000), unit_price: z.number().min(0).max(1e8), list_price: z.number().min(0).max(1e8).nullable().optional(),
  })).min(1).max(200),
  freight_value: z.number().min(0).max(1e7).optional(), freight_type: optText(60), payment_method: optText(120),
  installments: z.number().int().min(1).max(60).nullable().optional(),
  valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), notes: optText(3000),
  price_table_id: uuid.nullable().optional(), price_table_name: optText(200),
  payment_terms: PaymentTermsIn.optional(),
  intro_text: optText(4000), terms_text: optText(6000), template_name: optText(200),
});
const TemplateIn = z.object({
  id: uuid.optional().nullable(), name: z.string().trim().min(1).max(200), description: optText(500), is_active: z.boolean().optional(),
  items: z.array(z.object({
    key: z.string().min(1).max(200), name: z.string().trim().min(1).max(300), product: optText(300), variation: optText(200), sku: optText(80), group: optText(200),
    quantity: z.number().positive().max(100000), discount_pct: z.number().min(0).max(100), list_price: z.number().min(0).max(1e8),
  }).strict()).max(200),
  payment_terms: PaymentTermsIn.optional().nullable(), freight_type: optText(60), freight_value: z.number().min(0).max(1e7).optional(),
  valid_days: z.number().int().min(1).max(365).nullable().optional(), intro_text: optText(4000), terms_text: optText(6000), notes: optText(3000),
});
const TemplateIdIn = z.object({ id: uuid });
const CnpjIn = z.object({ cnpj: z.string().max(24) });
// Agentes do CRM
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const AgentScheduleIn = z.object({
  enabled: z.boolean(), timezone: z.enum(AGENT_TIMEZONES),
  days: z.array(z.object({ enabled: z.boolean(), from: hhmm, to: hhmm }).strict().refine((d) => !d.enabled || d.from < d.to, "início deve ser antes do fim")).length(7),
}).strict();
const AgentToolIn = z.object({
  enabled: z.boolean(),
  triggers: z.array(z.object({ when: z.string().trim().min(1).max(300), action: z.string().trim().max(120) }).strict()).max(30),
  examples: z.array(z.object({ contact: z.string().trim().min(1).max(300), action: z.string().trim().max(120) }).strict()).max(10),
  stop_mode: z.enum(["handoff", "pause"]).optional(),
  stop_keywords: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
}).strict();
const slugKey = z.string().trim().regex(/^[a-z0-9_]+$/, "use minúsculas, números e _").max(60);
const AgentResourcesIn = z.object({
  coupons: z.array(z.object({ key: slugKey, code: z.string().trim().max(40), valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), label: z.string().trim().max(120), discount_type: z.enum(["percentage", "fixed"]).optional(), discount_value: z.number().positive().optional(), valid_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), verified: z.boolean().optional(), scope: z.literal("insumos").optional() }).strict()).max(10),
  store_links: z.array(z.object({ key: slugKey, product_slug: z.string().trim().max(80), url: z.string().trim().max(500).refine((u) => u.startsWith(STORE_URL_PREFIX), "só link da loja oficial") }).strict()).max(50),
  wa_groups: z.array(z.object({ key: slugKey, product_slug: z.string().trim().max(80), invite_link: z.string().trim().max(300).refine((u) => u.startsWith(GROUP_URL_PREFIX), "convite inválido").nullable() }).strict()).max(50),
}).strict();
const AgentPlaybooksIn = z.array(z.object({
  id: slugKey, name: z.string().trim().min(1).max(120),
  trigger: z.object({ intent: z.string().trim().min(1).max(400), examples: z.array(z.string().trim().min(1).max(200)).max(8) }).strict(),
  qualification_fields: z.array(z.string().trim().min(1).max(60)).max(12),
  steps: z.array(z.object({
    id: slugKey, type: z.enum(["ask", "say", "action", "end"]), text: z.string().trim().max(1000).nullish(), expect: z.enum(["free", "choice"]).nullish(),
    options: z.array(z.object({ value: z.string().trim().max(60), label: z.string().trim().min(1).max(120), next: slugKey }).strict()).max(6).nullish(),
    action: z.enum(PLAYBOOK_ACTIONS).nullish(), resource: z.string().trim().max(60).nullish(), delay_seconds: z.number().min(0).max(60).nullish(), next: slugKey.nullish(),
  }).strict()).min(1).max(20),
}).strict()).max(10);
const AgentSettingsBase = z.object({
  temperature: z.number().min(0).max(1), debounce_seconds: z.number().int().min(0).max(60), wait_cadence: z.boolean(),
  segment_limit: z.number().int().min(50).max(2000), segment_min: z.number().int().min(0).max(500), history_max: z.number().int().min(1).max(200),
  hours: AgentScheduleIn,
}).strict();
const AgentToolsIn = z.object({ update_status: AgentToolIn, add_tag: AgentToolIn, remove_tag: AgentToolIn, update_contact: AgentToolIn, stop_ai: AgentToolIn }).strict();
const AgentFollowupIn = z.object({
  enabled: z.boolean(), statuses: z.array(z.enum(FOLLOWUP_STATUSES)).max(3), mark_no_result: z.boolean(), schedule: AgentScheduleIn,
  steps: z.array(z.object({ wait_value: z.number().int().min(1).max(10000), wait_unit: z.enum(["minutes", "hours"]), prompt: z.string().trim().min(1).max(2000) }).strict()).max(3),
}).strict();
const AgentIn = z.object({
  id: uuid.optional().nullable(),
  name: z.string().trim().min(1).max(120), assistant_name: z.string().trim().min(1).max(120),
  personality: optText(2000), welcome_message: optText(2000), company_name: optText(200), company_description: optText(2000), instructions: optText(20000),
  is_active: z.boolean(), is_default: z.boolean(),
  instance_ids: z.array(uuid).max(50).default([]),
  conversion_origin: optText(200),
  settings: AgentSettingsBase.extend({ playbooks: AgentPlaybooksIn.optional(), resources: AgentResourcesIn.optional(), adaptive: z.object({ enabled: z.boolean(), playbook: z.boolean().optional() }).strict().optional(), scheduling: z.object({ enabled: z.boolean(), blocked_dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(60).default([]) }).strict().optional() }).strict(),
  tools: AgentToolsIn,
  followup: AgentFollowupIn,
});
const AgentIdIn = z.object({ id: uuid });
const ChatMsgIn = z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(4000) });
// O Construtor aceita um documento inteiro colado (roteiro pronto do agente).
const BuilderMsgIn = z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(40000) });
const AgentBuilderIn = z.object({ agent: z.lazy(() => AgentDraftIn), messages: z.array(BuilderMsgIn).min(1).max(40) });
// O rascunho da tela vai junto, para testar antes de salvar; nome pode estar vazio num agente novo.
const AgentDraftIn = AgentIn.extend({ name: z.string().max(120), assistant_name: z.string().max(120) });
const SimOptionIn = z.object({ n: z.number().int().min(1).max(3), start: z.string().datetime(), end: z.string().datetime(), rule: z.string().max(80) }).strict();
/** Estado do agendamento simulado: fica só na tela do teste, nunca é gravado. */
const SchedSimIn = z.object({
  seller_id: uuid.nullish(), now: z.string().datetime().nullish(),
  offer: z.object({ seller_id: uuid, seller_name: z.string().max(200), product: z.string().max(200).nullable(), options: z.array(SimOptionIn).max(3) }).strict().nullish(),
}).strict();
const AgentChatIn = z.object({ agent: AgentDraftIn, messages: z.array(ChatMsgIn).min(1).max(40), sim: SchedSimIn.optional() });
const AgentPreviewIn = z.object({ agent: AgentDraftIn });
const ProposalAttachIn = z.object({ proposal_id: uuid, file_id: uuid });
const ProposalStatusIn = z.object({ proposal_id: uuid, status: z.enum(["emitida", "enviada", "cancelada"]) });
const ProposalLinkIn = z.object({ proposal_id: uuid });

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw new HttpError("Dados inválidos: " + r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; "), 400);
  return r.data;
}

// ── Ações ──
/** Quem a tela enxerga: vendedor só a si mesmo; administrador escolhe um vendedor ou todos. */
async function ownerScope(ctx: Ctx, pickRaw: string | null | undefined) {
  let all = false, ownerId = ctx.actor.ownerId, ownerName = ctx.actor.name, ownerKey = ctx.tm?.id ?? "all";
  let sellers: Array<{ id: string; nome: string }> = [];
  if (ctx.actor.isAdmin) {
    const { data: tms } = await sb.from("team_members").select("id, nome_completo, piperun_owner_id, role").eq("ativo", true).order("nome_completo");
    sellers = (tms ?? []).filter((t: any) => /^\d+$/.test(String(t.piperun_owner_id ?? ""))).map((t: any) => ({ id: t.id, nome: t.nome_completo }));
    const pick = pickRaw ?? "all";
    if (pick === "all") { all = true; ownerKey = "all"; }
    else {
      const t = (tms ?? []).find((x: any) => x.id === pick) as any;
      if (!t) throw new HttpError("Responsável não encontrado.", 404);
      ownerId = ownerIdOf(t); ownerName = t.nome_completo; ownerKey = t.id;
    }
  }
  return { all, ownerId, ownerName, ownerKey, sellers };
}

async function actionBoard(ctx: Ctx, raw: unknown) {
  const input = parse(BoardIn, raw);
  const pipelineId = input.pipeline_id ?? VENDAS;
  const { pipeline, stages } = await stagesOf(pipelineId);
  if (!pipeline) throw new HttpError("Funil não encontrado.", 404);
  const { data: pipelines, error: pipelinesError } = await sb.from("crm_pipelines")
    .select("id, piperun_pipeline_id, piperun_name, display_name").eq("is_active", true).order("position");
  if (pipelinesError) throw new HttpError("Não foi possível carregar a lista de funis.", 500);

  const { all, ownerId, ownerName, ownerKey, sellers } = await ownerScope(ctx, input.owner);
  const isCs = pipelineId === CS_PIPELINE;
  const from = input.period_days ? new Date(Date.now() - input.period_days * 86400_000).toISOString() : null;
  const { data: board, error } = await readWithTimeoutRetry(() => sb.rpc("fn_crm_board_filtered", {
    p_pipeline: pipelineId, p_all: all, p_owner_id: ownerId, p_owner_name: ownerName,
    p_search: input.search?.trim() || null, p_limit: input.limit ?? 40, p_sort: input.sort ?? "recent", p_from: from,
    p_status: input.status, p_origin: input.origin || null, p_product: input.product || null, p_area: input.area || null, p_specialty: input.specialty || null,
    // Filtros de CS só valem no funil CS Onboarding; em outro funil são ignorados.
    p_scanner: isCs ? input.scanner ?? null : null, p_printer: isCs ? input.printer ?? null : null, p_training: isCs ? input.training ?? null : null, p_nps: isCs ? input.nps ?? null : null,
  }));
  if (error) {
    if (isStatementTimeout(error)) throw new HttpError("O banco está ocupado neste momento. Aguarde alguns segundos e tente abrir o funil novamente.", 503);
    throw new HttpError("Não foi possível carregar o funil: " + error.message, 500);
  }
  // Read only the canonical contacts already returned by the authorized board,
  // in bounded batches: never rejoin the full funnel or make per-card requests.
  const cards = Array.isArray(board?.cards) ? board.cards : [];
  const leadIds = [...new Set<string>(cards.map((card: { lead_id?: string | null }) => card.lead_id).filter((id: unknown): id is string => typeof id === "string"))];
  const contacts = new Map<string, Record<string, unknown>>();
  for (let offset = 0; offset < leadIds.length; offset += 200) {
    const { data: rows, error: contactError } = await sb.from("lia_attendances")
      .select("id, origem_campanha, form_name, piperun_origin_name, area_atuacao, especialidade, tem_scanner, tem_impressora, scanner_marca, equip_scanner, impressora_modelo, equip_impressora, lead_status, omie_ultima_compra, ltv_total")
      .is("merged_into", null).in("id", leadIds.slice(offset, offset + 200));
    if (contactError) throw new HttpError("Não foi possível carregar os dados dos contatos: " + contactError.message, 500);
    for (const row of rows ?? []) contacts.set(row.id, row);
  }
  // Treinamento e NPS aparecem só nos cards do funil CS; uma falha aqui não impede o funil de abrir.
  let csSignals: ReturnType<typeof csSignalsIndex> | null = null;
  if (isCs && leadIds.length) {
    const enrollments: any[] = []; const responses: any[] = []; const trainingScope: string[] = [];
    for (let offset = 0; offset < leadIds.length; offset += 200) {
      const ids = leadIds.slice(offset, offset + 200);
      const [e, n, scope] = await Promise.all([
        sb.from("smartops_course_enrollments").select("lead_id, status, enrolled_at, start_date:turma_snapshot->>start_date").in("lead_id", ids),
        sb.from("smartops_nps_responses").select("lead_id, score_recomendacao, created_at").in("lead_id", ids),
        sb.rpc("fn_crm_training_scope_leads" as never, { p_lead_ids: ids } as never),
      ]);
      for (const row of e.data ?? []) enrollments.push({ ...row, turma_snapshot: { start_date: (row as any).start_date ?? null } });
      responses.push(...(n.data ?? []));
      trainingScope.push(...(((scope as any).data ?? []) as string[]));
    }
    csSignals = csSignalsIndex(enrollments, responses, trainingScope);
  }
  const equipment = await ownedEquipment(leadIds);
  // A foto é só apresentação: se o cadastro da equipe falhar, o funil abre sem fotos.
  const { data: photoMembers } = await sb.from("team_members").select("nome_completo, piperun_owner_id, photo_url, ativo").not("photo_url", "is", null);
  const ownerPhoto = sellerPhotoIndex(photoMembers ?? []);
  const leadPhotos = await leadPhotoUrls(sb, leadIds);
  const enrichedBoard = { ...board, cards: cards.map((card: { lead_id?: string | null }) => ({ ...card, ...boardContact(card.lead_id ? contacts.get(card.lead_id) : undefined), owner_photo: ownerPhoto(card), lead_photo: card.lead_id ? leadPhotos.get(card.lead_id) ?? null : null, ...(csSignals ? { cs: csSignals(card.lead_id) } : {}), equipamentos: equipment.get(card.lead_id ?? "") ?? [] })) };
  return {
    me: { name: ctx.displayName, is_admin: ctx.actor.isAdmin, team_member_id: ctx.tm?.id ?? null },
    pipeline, pipelines: pipelines ?? [], stages, sellers, owner: ownerKey, board: enrichedBoard,
  };
}

/** Equipamentos comprados (ou com série registrada) por lead; uma falha aqui não impede o CRM de abrir. */
async function ownedEquipment(leadIds: string[]) {
  const byLead = new Map<string, { tipo: string; modelo: string | null; serie: string | null; origem: string | null }[]>();
  for (let offset = 0; offset < leadIds.length; offset += 200) {
    const { data, error } = await sb.from("lead_equipment_units").select("lead_id, equipment_type, model, serial_number, origin")
      .in("lead_id", leadIds.slice(offset, offset + 200)).eq("status", "active").neq("equipment_type", "software_cad")
      .or("origin.eq.smartdent,serial_number.not.is.null").order("purchase_date", { ascending: false, nullsFirst: false });
    if (error) console.error("[crm-actions] equipamentos:", error.message);
    for (const u of data ?? []) byLead.set(u.lead_id, [...(byLead.get(u.lead_id) ?? []), { tipo: u.equipment_type, modelo: u.model, serie: u.serial_number, origem: u.origin }]);
  }
  return byLead;
}

const DashboardIn = z.object({ period: z.enum(DASHBOARD_PERIODS).optional(), pipeline_id: z.number().int().optional(), owner: z.string().max(64).optional().nullable() });
/** Dashboard: resultados (ganhos, perdidos, criados) em todos os funis do responsável; negócios em aberto por etapa no funil escolhido. */
async function actionDashboard(ctx: Ctx, raw: unknown) {
  const input = parse(DashboardIn, raw);
  const pipelineId = input.pipeline_id ?? VENDAS;
  const { pipeline, stages } = await stagesOf(pipelineId);
  if (!pipeline) throw new HttpError("Funil não encontrado.", 404);
  const { data: pipelines } = await sb.from("crm_pipelines").select("id, piperun_pipeline_id, piperun_name, display_name").eq("is_active", true).order("position");
  const { all, ownerId, ownerName, ownerKey, sellers } = await ownerScope(ctx, input.owner);
  const period = input.period ?? "month";
  const range = dashboardRange(period);
  const { data, error } = await sb.rpc("fn_crm_dashboard", {
    p_all: all, p_owner_id: ownerId, p_owner_name: ownerName,
    p_from: range.from, p_to: range.to, p_prev_from: range.prevFrom, p_pipeline: pipelineId, p_bucket: range.bucket,
  });
  if (error) throw new HttpError("Não foi possível carregar o dashboard: " + error.message, 500);
  // Ranking só com vendedores ativos; o movimento dos inativos vira um total único.
  let dashboard = data as any;
  if (all && Array.isArray(dashboard?.sellers)) {
    const split = splitSellers(dashboard.sellers, sellers.map((x) => x.nome));
    dashboard = { ...dashboard, sellers: split.active.slice(0, 30), inactive_sellers: split.inactive };
  }
  return {
    me: { name: ctx.displayName, is_admin: ctx.actor.isAdmin, team_member_id: ctx.tm?.id ?? null },
    pipeline, pipelines: pipelines ?? [], stages, sellers, owner: ownerKey, period, range, dashboard,
  };
}

const LEAD_BASE_COLS =
  "id, nome, email, telefone_normalized, telefone_raw, area_atuacao, especialidade, produto_interesse, produto_interesse_auto, pais_origem, tem_scanner, tem_impressora, cidade, uf, origem_campanha, origem_primeiro_contato, form_name, source, lead_status, temperatura_lead, empresa_nome, empresa_cnpj, empresa_cidade, empresa_uf, pessoa_cargo, id_cliente_smart, codigo_contrato, informacao_desejada, whatsapp_lid, whatsapp_opt_out, data_primeiro_contato, created_at, updated_at";
const LEAD_COLS = [...new Set([...LEAD_BASE_COLS.split(", "), ...CONTACT_KEYS, "scanner_marca", "equip_scanner", "impressora_modelo", "equip_impressora", "omie_ultima_compra", "ltv_total", "lojaintegrada_endereco", "lojaintegrada_numero", "lojaintegrada_complemento", "lojaintegrada_bairro", "lojaintegrada_cep"])].join(", ");

async function actionDeal(ctx: Ctx, raw: unknown) {
  const { deal_id } = parse(DealIn, raw);
  const deal = await loadDeal(ctx, deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const leadId = await canonicalLeadId(deal.lead_id);
  const [lead, person, company, activities, notes, files, events, stageInfo, stage, proposals, pipelines] = await Promise.all([
    leadId ? sb.from("lia_attendances").select(LEAD_COLS).eq("id", leadId).is("merged_into", null).maybeSingle().then((r) => contactView(r.data as any)) : null,
    deal.person_id ? sb.from("people").select("id, nome, email, telefone_normalized, cargo").eq("id", deal.person_id).maybeSingle().then((r) => r.data) : null,
    deal.company_id ? sb.from("companies").select("id, nome, razao_social, cnpj, cidade, uf, segmento, website").eq("id", deal.company_id).maybeSingle().then((r) => r.data) : null,
    sb.from("crm_activities").select("*").eq("deal_id", deal.id).order("done_at", { ascending: true, nullsFirst: true }).order("due_at", { ascending: true, nullsFirst: false }).then((r) => r.data ?? []),
    sb.from("crm_notes").select("*").eq("deal_id", deal.id).order("created_at", { ascending: false }).limit(200).then((r) => r.data ?? []),
    sb.from("crm_deal_files").select("*").eq("deal_id", deal.id).order("created_at", { ascending: false }).then((r) => r.data ?? []),
    leadId
      ? sb.from("lead_activity_log").select("id, event_type, event_timestamp, event_data").eq("lead_id", leadId).in("source_channel", ["crm_nativo", "blueprint"])
        .eq("entity_id", String(deal.piperun_deal_id ?? deal.id)).order("event_timestamp", { ascending: false }).limit(100)
        // A transcrição inteira só viaja quando o relatório é aberto (meeting_report).
        .then((r) => (r.data ?? []).map((e: any) => e.event_type === "reuniao_analisada" && e.event_data ? { ...e, event_data: { ...e.event_data, notes_text: undefined } } : e))
      : [],
    stagesOf(deal.pipeline_id),
    currentStage(deal),
    // deno-lint-ignore no-explicit-any
    sb.from("crm_proposals").select("*").eq("deal_id", deal.id).order("created_at", { ascending: false }).then((r) => (r.data ?? []).map(({ public_token, ...p }: any) => ({ ...p, link: public_token ? proposalLink(public_token) : null }))),
    pipelinesWithStages(),
  ]);
  // Áudios e imagens do WhatsApp guardados por 90 dias (o arquivo só sai por link temporário em media_url).
  const mediaLeadIds = await leadIdsOf(deal);
  const media = mediaLeadIds.length
    ? await sb.from("wa_media_files").select("id, media_type, direction, sender_name, instance_name, message_at, duration_seconds, transcript, status, expires_at")
      .in("lead_id", mediaLeadIds).is("note_id", null).in("status", ["stored", "expired"]).order("message_at", { ascending: false }).limit(200).then((r) => r.data ?? [])
    : [];
  // Notas por voz: o áudio acompanha a própria nota.
  // deno-lint-ignore no-explicit-any
  const noteIds = (notes as any[]).map((n) => n.id);
  if (noteIds.length) {
    const { data: audios } = await sb.from("wa_media_files").select("id, note_id, media_type, direction, sender_name, instance_name, message_at, duration_seconds, transcript, status, expires_at").in("note_id", noteIds);
    const byNote = new Map((audios ?? []).map((a) => [a.note_id, a]));
    // deno-lint-ignore no-explicit-any
    for (const n of notes as any[]) n.audio = byNote.get(n.id) ?? null;
  }
  const entity = defaultContractEntity(deal.crm_contract_entity, deal.billing_entity);
  const equipamentos = leadId ? (await ownedEquipment([leadId])).get(leadId) ?? [] : [];
  const leadPhoto = leadId ? (await leadPhotoUrls(sb, [leadId])).get(leadId) ?? null : null;
  return {
    deal: { ...deal, lead_id: leadId, crm_stage_id: stage?.id ?? null, contract_entity: entity },
    contract: { pf: contractParty("pf", lead as any), pj: contractParty("pj", lead as any) },
    proposals,
    // deno-lint-ignore no-explicit-any
    lead: lead ? { ...(lead as any), lead_photo: leadPhoto, equipamentos } : lead, person, company, activities, notes, files, events, media,
    pipeline: stageInfo.pipeline, stages: stageInfo.stages,
    pipelines,
    can_edit_owner: ctx.actor.isAdmin,
    can_reopen: ctx.actor.isAdmin && deal.status === "ganha",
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
  const first = isCrmFirst(deal.pipeline_id);
  if (!first) {
    const res = await moveDealToStage(PIPERUN_KEY, requirePiperun(deal), target.piperun_stage_id);
    if (!res.success) throw new HttpError("O PipeRun recusou a mudança de etapa. Nada foi alterado.", 502);
  }
  const now = new Date().toISOString();
  await sb.from("deals").update({ stage_id: target.piperun_stage_id, stage_name: target.piperun_name, last_stage_updated_at: now }).eq("id", deal.id);
  const sent = first ? await pushLater(deal, "etapa", (pid) => moveDealToStage(PIPERUN_KEY, pid, target.piperun_stage_id)) : true;
  await logTimeline(deal, "crm_stage_moved", `${deal.id}:${now}`, { from: from?.display_name ?? deal.stage_name, to: target.display_name, piperun_synced: sent }, ctx);
  return { ok: true, stage_id: target.id, piperun_synced: sent };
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

async function exportWonDeal(ctx: Ctx, deal: any) {
  let proposal: any = null;
  try {
    // A proposta vigente é a última criada. Uma aprovação antiga nunca cobre uma proposta mais nova pendente, recusada ou em alteração.
    const { data } = await sb.from("crm_proposals").select("*").eq("deal_id", deal.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    proposal = data;
    const approvalBlock = await proposalApprovalBlock(proposal);
    if (approvalBlock) throw new OmieExportError(approvalBlock, 409);
    const block = omieProposalBlock(proposal as any);
    if (block) throw new OmieExportError(block, 409);
    const leadId = await canonicalLeadId(deal.lead_id);
    if (!leadId) throw new OmieExportError("Este negócio não está ligado a um lead canônico.", 409);
    const { data: lead } = await sb.from("lia_attendances").select("id, omie_codigo_cliente").eq("id", leadId).is("merged_into", null).maybeSingle();
    if (!lead) throw new OmieExportError("O cadastro canônico do cliente não foi encontrado.", 409);
    // O vendedor do pedido é o dono do negócio; o identificador dele vem do cadastro de vendedores da Omie.
    let seller: { name: string | null; email: string | null } = { name: deal.owner_name ?? null, email: null };
    if (deal.owner_id) {
      const { data: tm } = await sb.from("team_members").select("nome_completo, email").eq("piperun_owner_id", String(deal.owner_id)).order("ativo", { ascending: false }).limit(1).maybeSingle();
      if (tm) seller = { name: tm.nome_completo, email: tm.email };
    }
    if (!seller.name) throw new OmieExportError("Este negócio não tem vendedor responsável. Defina o responsável antes de dar Ganho.", 409);
    const omie = await exportAcceptedProposalToOmie(sb, { deal, proposal, lead, seller });
    await logTimeline(deal, "crm_omie_order_created", `${deal.id}:${omie.orderCode}`, {
      proposal_id: proposal.id, proposal_number: proposal.number, omie_client_code: omie.clientCode,
      omie_order_code: omie.orderCode, omie_order_number: omie.orderNumber, seller: seller.name, omie_stage: "50", omie_stage_name: "Faturar", reused: omie.reused,
    }, ctx);
    return omie;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await logTimeline(deal, "crm_omie_export_failed", `${deal.id}:${Date.now()}`, { proposal_id: proposal?.id ?? null, proposal_number: proposal?.number ?? null, error: message.slice(0, 1200) }, ctx);
    if (e instanceof OmieExportError) throw new HttpError(e.message, e.status);
    throw e;
  }
}

async function actionClose(ctx: Ctx, raw: unknown) {
  const input = parse(CloseIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  if (deal.status !== "aberta") throw new HttpError("Este negócio já está fechado.", 409);
  const blocked = closeBlock(await currentStage(deal), input.outcome);
  if (blocked) throw new HttpError(blocked, 409);
  // No funil Vendas, a Omie confirma cliente + pedido em Faturar antes de qualquer fechamento.
  const omie = input.outcome === "won" && Number(deal.pipeline_id) === 18784 ? await exportWonDeal(ctx, deal) : null;
  const first = isCrmFirst(deal.pipeline_id);
  const now = new Date();
  const closedAt = piperunLocalDateTime(now);
  if (input.outcome === "lost" && !input.lost_reason_id) throw new HttpError("Informe o motivo da perda.", 400);
  const payload = input.outcome === "won"
    ? { status: 1, closed_at: closedAt }
    : { status: 3, lost_reason_id: input.lost_reason_id, reason_close: input.comment ?? "", closed_at: closedAt };
  if (!first) {
    const res = await piperunPut(PIPERUN_KEY, `deals/${requirePiperun(deal)}`, payload);
    if (!res.success) throw new HttpError(`O PipeRun recusou marcar como ${input.outcome === "won" ? "ganho" : "perdido"}. O pedido Omie ${omie?.orderNumber ?? omie?.orderCode ?? ""} foi preservado; tente o Ganho novamente para concluir o CRM sem duplicá-lo.`, 502);
  }
  const { error: closeError } = await sb.from("deals").update(input.outcome === "won"
    ? { status: "ganha", closed_at: now.toISOString() }
    : { status: "perdida", closed_at: now.toISOString(), loss_reason: input.lost_reason_name ?? null, loss_comment: input.comment ?? null }).eq("id", deal.id);
  if (closeError) throw new HttpError("O fechamento não foi gravado no CRM. O pedido Omie foi preservado; tente novamente sem criar outro pedido.", 500);
  const sent = first ? await pushLater(deal, "fechamento", (pid) => piperunPut(PIPERUN_KEY, `deals/${pid}`, payload)) : true;
  await logTimeline(deal, "crm_deal_closed_manual", `${deal.id}:${input.outcome}`, { outcome: input.outcome, reason: input.lost_reason_name ?? null, comment: input.comment ?? null, piperun_synced: sent, omie_order_code: omie?.orderCode ?? null, omie_order_number: omie?.orderNumber ?? null }, ctx);
  return { ok: true, piperun_synced: sent, omie };
}

/** Desfaz um Ganho. Pedido da Omie em Faturar é excluído antes; fora de Faturar a reabertura é recusada sem alterar nada. */
async function actionReopen(ctx: Ctx, raw: unknown) {
  const input = parse(ReopenIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  let others = 0;
  const leadId = await canonicalLeadId(deal.lead_id);
  if (Number(deal.pipeline_id) === 18784 && leadId) {
    const { count, error } = await sb.from("deals").select("id", { count: "exact", head: true }).eq("lead_id", leadId).eq("pipeline_id", 18784).eq("status", "aberta").neq("id", deal.id);
    if (error) throw new HttpError("Não foi possível conferir os outros negócios deste cliente. Tente novamente.", 503);
    others = count ?? 0;
  }
  const blocked = reopenBlock({ status: deal.status, isAdmin: ctx.actor.isAdmin, pipelineId: deal.pipeline_id, otherOpenSalesDeals: others });
  if (blocked) throw new HttpError(blocked, ctx.actor.isAdmin ? 409 : 403);
  if (Number(deal.pipeline_id) === VENDAS) {
    const organization = await loadOrganizationOpenVendasDeal(sb, {
      companyUuid: deal.company_id,
      leadIdForCompany: leadId,
      excludeLeadId: leadId,
      excludeDealId: deal.piperun_deal_id,
    });
    if (!organization.fetched_ok) throw new HttpError("Não foi possível conferir os negócios da organização. Nada foi alterado.", 503);
    if (organization.deal) {
      throw new HttpError(`Esta organização já tem o negócio #${organization.deal.piperun_deal_id} aberto em Vendas com ${organization.deal.owner_name ?? "outro vendedor"}. Feche-o antes de reabrir este.`, 409);
    }
  }
  let omie: { deleted: boolean; orderNumber: string | null };
  try { omie = await removeOmieOrderForReopen(sb, deal.id); }
  catch (e) { if (e instanceof OmieExportError) throw new HttpError(e.message, e.status); throw e; }
  if (omie.deleted) await logTimeline(deal, "crm_omie_order_deleted", `${deal.id}:${omie.orderNumber}:${Date.now()}`, { omie_order_number: omie.orderNumber, reason: input.reason }, ctx);
  const kept = omie.deleted ? ` O pedido ${omie.orderNumber} já foi excluído da Omie; tente reabrir novamente.` : " Nada foi alterado.";
  const first = isCrmFirst(deal.pipeline_id);
  const pid = piperunDealId(deal);
  const payload = { status: 0 };
  if (!first && pid && PIPERUN_KEY) {
    const res = await piperunPut(PIPERUN_KEY, `deals/${pid}`, payload);
    if (!res.success) throw new HttpError(`O PipeRun recusou reabrir o negócio.${kept}`, 502);
  }
  const { data: reopened, error } = await sb.from("deals").update({ status: "aberta", closed_at: null }).eq("id", deal.id).eq("status", "ganha").select("id").maybeSingle();
  if (error) throw new HttpError(`A reabertura não foi gravada no CRM.${kept}`, 500);
  if (!reopened) throw new HttpError("Este negócio já não está como Ganho.", 409);
  const sent = first ? await pushLater(deal, "reabertura", (id) => piperunPut(PIPERUN_KEY, `deals/${id}`, payload)) : true;
  await logTimeline(deal, "crm_deal_reopened", `${deal.id}:${Date.now()}`, { reason: input.reason, previous_closed_at: deal.closed_at ?? null, piperun_synced: sent, omie_order_deleted: omie.deleted, omie_order_number: omie.orderNumber }, ctx);
  return { ok: true, piperun_synced: sent, omie_order_deleted: omie.deleted, omie_order_number: omie.orderNumber };
}

/** Grava a nota no PipeRun (quando há negócio lá), no CRM e na timeline do lead. */
// deno-lint-ignore no-explicit-any
async function saveNote(ctx: Ctx, deal: any, body: string, voice?: { seconds: number | null }) {
  let synced = false;
  const pid = piperunDealId(deal);
  if (pid && PIPERUN_KEY) {
    const head = voice ? " — nota por voz (transcrição)" : "";
    const res = await addDealNote(PIPERUN_KEY, pid, `<b>${esc(ctx.displayName)}</b> (CRM Smart Dent)${head}<br>${esc(body).replace(/\n/g, "<br>")}`);
    synced = res.success;
  }
  const { data: note, error } = await sb.from("crm_notes").insert({
    deal_id: deal.id, lead_id: await canonicalLeadId(deal.lead_id), body,
    created_by: ctx.userId, created_by_name: ctx.displayName, piperun_synced: synced,
  }).select("*").single();
  if (error) throw new HttpError("Não foi possível salvar a nota.", 500);
  await logTimeline(deal, "crm_note_added", note.id, { note: body.slice(0, 1000), ...(voice ? { voice: true, duration_seconds: voice.seconds, transcricao: body.slice(0, 5000) } : {}) }, ctx);
  return { note, synced };
}

async function actionNote(ctx: Ctx, raw: unknown) {
  const input = parse(NoteIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const { note, synced } = await saveNote(ctx, deal, input.body);
  return { ok: true, note, piperun_synced: synced };
}

/** Transcrição compartilhada, sem criar registros antes da confirmação do vendedor. */
async function transcribeVoiceInput(input: z.infer<typeof VoiceNoteIn>) {
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(input.audio_base64), (c) => c.charCodeAt(0)); } catch (_) { throw new HttpError("Áudio inválido. Grave novamente.", 400); }
  const problem = voiceNoteProblem({ bytes: bytes.length, seconds: input.duration_seconds, mime: input.mime_type });
  if (problem) throw new HttpError(problem, 400);
  const mime = input.mime_type.split(";")[0].trim().toLowerCase();
  const ext = voiceNoteExtension(mime);
  let transcript = "";
  try {
    const out = await transcribeAudio({ model: "openai/gpt-transcribe", file: new File([bytes.buffer as ArrayBuffer], `nota.${ext}`, { type: mime }), language: "pt" });
    transcript = String((out as { text?: string }).text ?? "").trim();
  } catch (e) {
    console.error("[crm-actions] voice note", String((e as Error).message ?? e));
    throw new HttpError("Não foi possível transcrever o áudio agora. Tente novamente.", 502);
  }
  if (!transcript) throw new HttpError("Não deu para entender o áudio. Grave novamente, mais perto do microfone.", 422);
  return { transcript, bytes, mime, ext };
}

async function actionTranscribeActivityAudio(ctx: Ctx, raw: unknown) {
  const input = parse(VoiceNoteIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const { transcript } = await transcribeVoiceInput(input);
  return { ok: true, transcript };
}

/** Nota por voz: o áudio gravado pelo vendedor é transcrito, vira nota e fica guardado por 90 dias como os áudios do WhatsApp. */
async function actionVoiceNote(ctx: Ctx, raw: unknown) {
  const input = parse(VoiceNoteIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const { transcript, bytes, mime, ext } = await transcribeVoiceInput(input);
  const { note, synced } = await saveNote(ctx, deal, transcript.slice(0, 5000), { seconds: input.duration_seconds });

  // O arquivo é guardado depois da nota: se falhar, a transcrição já está salva.
  let audioStored = false;
  const fileId = crypto.randomUUID();
  const path = `notas/${String(note.created_at).slice(0, 7)}/${fileId}.${ext}`;
  const up = await sb.storage.from("crm-wa-media").upload(path, bytes, { contentType: mime, upsert: true });
  if (up.error) console.error("[crm-actions] voice note storage", up.error.message);
  else {
    const { error } = await sb.from("wa_media_files").insert({
      id: fileId, inbox_id: crypto.randomUUID(), note_id: note.id, lead_id: note.lead_id, media_type: "audio", direction: "note",
      sender_name: ctx.displayName, message_at: note.created_at, expires_at: new Date(new Date(note.created_at).getTime() + 90 * 86_400_000).toISOString(),
      storage_path: path, mime_type: mime, size_bytes: bytes.length, duration_seconds: input.duration_seconds, transcript, status: "stored", timeline_logged: true,
    });
    if (error) { console.error("[crm-actions] voice note file", error.message); await sb.storage.from("crm-wa-media").remove([path]); }
    else audioStored = true;
  }
  return { ok: true, note, piperun_synced: synced, audio_stored: audioStored };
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
  if (hit.activity.cancelled_at) throw new HttpError("Esta reunião foi cancelada na agenda e não pode ser concluída.", 409);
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
  // Excluir é idempotente: clique repetido ou lista desatualizada não vira erro (mesma resposta para inexistente e sem acesso).
  if (!hit) return { ok: true, already_gone: true };
  await sb.from("crm_activities").delete().eq("id", hit.activity.id);
  return { ok: true };
}

async function actionMeeting(ctx: Ctx, raw: unknown) {
  const input = parse(MeetingIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  // Mesma criação usada pelo agendamento do agente SDR (_shared/crm-meeting.ts).
  let out;
  try {
    out = await scheduleCrmMeeting(sb, MEETING_ENV, {
      deal, title: input.title, start: new Date(input.start_at), durationMin: input.duration_min ?? 45,
      seller: ctx.tm ? { id: ctx.tm.id, nome_completo: ctx.tm.nome_completo, email: ctx.tm.email } : null,
      byName: ctx.displayName, createdBy: ctx.userId, fonte: "crm-actions", description: `Reunião agendada no CRM Smart Dent por ${ctx.displayName}.`,
    });
  } catch (e) { console.error("[crm-actions] reunião", e); throw new HttpError("Não foi possível salvar a reunião.", 500); }
  return { ok: true, activity: out.activity, meeting_url: out.meetUrl };
}

/** Funis ativos com suas etapas, para a troca de funil na janela do negócio. */
async function pipelinesWithStages() {
  const [{ data: ps }, { data: st }] = await Promise.all([
    sb.from("crm_pipelines").select("id, piperun_pipeline_id, piperun_name, display_name").eq("is_active", true).order("position"),
    sb.from("crm_pipeline_stages").select("id, pipeline_id, piperun_stage_id, piperun_name, display_name, position, color, allow_win, allow_lose").eq("is_active", true).order("position"),
  ]);
  // deno-lint-ignore no-explicit-any
  return (ps ?? []).map((p: any) => ({ ...p, stages: (st ?? []).filter((s: any) => s.pipeline_id === p.id) }));
}

/** Move o negócio em aberto para outro funil, já na etapa escolhida (ou na primeira). */
async function actionMovePipeline(ctx: Ctx, raw: unknown) {
  const input = parse(MovePipelineIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  if (deal.status !== "aberta") throw new HttpError("Só negócios em aberto mudam de funil.", 409);
  const { data: pipeline } = await sb.from("crm_pipelines").select("id, piperun_pipeline_id, piperun_name, display_name").eq("id", input.pipeline_id).eq("is_active", true).maybeSingle();
  if (!pipeline) throw new HttpError("Funil não encontrado.", 404);
  const mode = pipelineMoveMode(deal.pipeline_id, pipeline.piperun_pipeline_id);
  if (mode === "same") throw new HttpError("O negócio já está neste funil. Escolha a etapa para movê-lo.", 400);
  const { data: stages } = await sb.from("crm_pipeline_stages").select("id, piperun_stage_id, piperun_name, display_name, position").eq("pipeline_id", pipeline.id).eq("is_active", true);
  const target = targetStage(stages ?? [], input.stage_id);
  if (!target) throw new HttpError("Etapa inválida para o funil escolhido.", 400);
  if (Number(pipeline.piperun_pipeline_id) === VENDAS) {
    const organization = await loadOrganizationOpenVendasDeal(sb, {
      companyUuid: deal.company_id,
      leadIdForCompany: await canonicalLeadId(deal.lead_id),
      excludeDealId: deal.piperun_deal_id,
    });
    if (!organization.fetched_ok) throw new HttpError("Não foi possível conferir os negócios da organização. Nada foi alterado.", 503);
    if (organization.deal) {
      throw new HttpError(`Esta organização já tem o negócio #${organization.deal.piperun_deal_id} aberto em Vendas com ${organization.deal.owner_name ?? "outro vendedor"}. Não é possível abrir outro atendimento.`, 409);
    }
  }
  const send = (pid: number) => piperunPut(PIPERUN_KEY, `deals/${pid}`, { pipeline_id: pipeline.piperun_pipeline_id, stage_id: target.piperun_stage_id });
  if (mode === "piperun_first") {
    const res = await send(requirePiperun(deal));
    if (!res.success) throw new HttpError("O PipeRun recusou a mudança de funil. Nada foi alterado.", 502);
  }
  const [from, fromPipeline] = await Promise.all([currentStage(deal), stagesOf(deal.pipeline_id)]);
  const now = new Date().toISOString();
  const { error } = await sb.from("deals").update({
    pipeline_id: pipeline.piperun_pipeline_id, pipeline_name: pipeline.piperun_name,
    stage_id: target.piperun_stage_id, stage_name: target.piperun_name, last_stage_updated_at: now,
  }).eq("id", deal.id);
  if (error) throw new HttpError("Não foi possível gravar a mudança de funil.", 500);
  const sent = mode === "crm_first" ? await pushLater(deal, "funil", send) : true;
  await logTimeline(deal, "crm_pipeline_moved", `${deal.id}:${now}`, {
    from_pipeline: fromPipeline.pipeline?.display_name ?? deal.pipeline_name, to_pipeline: pipeline.display_name,
    from: from?.display_name ?? deal.stage_name, to: target.display_name, piperun_synced: sent,
  }, ctx);
  return { ok: true, pipeline_id: pipeline.id, stage_id: target.id, piperun_synced: sent };
}

const ReportIn = z.object({ deal_id: uuid, event_id: uuid });
/** Relatório completo de uma reunião do negócio (análise + transcrição inteira). */
async function actionMeetingReport(ctx: Ctx, raw: unknown) {
  const input = parse(ReportIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const { data: row } = await sb.from("lead_activity_log").select("id, event_timestamp, event_data")
    .eq("id", input.event_id).eq("event_type", "reuniao_analisada").eq("entity_id", String(deal.piperun_deal_id ?? deal.id)).maybeSingle();
  if (!row) throw new HttpError("Relatório da reunião não encontrado.", 404);
  const d = (row.event_data ?? {}) as Record<string, any>;
  return {
    report: {
      id: row.id, at: row.event_timestamp, title: d.title ?? null, scheduled_start: d.scheduled_start ?? null, seller_name: d.seller_name ?? null, lead_name: d.lead_name ?? null,
      meet_url: d.meet_url ?? null, doc_url: d.doc_url ?? null, analysis: d.analysis ?? {}, transcript: typeof d.notes_text === "string" ? d.notes_text : "",
    },
  };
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

async function whatsappCallSetup(ctx: Ctx, dealId: string) {
  const deal = await loadDeal(ctx, dealId);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const [members, accounts] = await Promise.all([
    sb.from("team_members").select("id,nome_completo,piperun_owner_id,whatsapp_number,evolution_phone,notification_phone").eq("ativo", true),
    sb.from("social_zernio_accounts").select("zernio_account_id,handle,display_name,active").eq("platform", "whatsapp").eq("active", true),
  ]);
  if (members.error || accounts.error) throw new HttpError("Não foi possível consultar o WhatsApp do responsável.", 500);
  const seller = responsibleForCall((members.data ?? []) as CallOwner[], deal.owner_id, deal.owner_name);
  const base = { seller: seller?.nome_completo ?? deal.owner_name ?? "Não atribuído", sender_id: seller?.id, enabled: false, can_call: false, can_request: false };
  if (!seller) return { deal, info: { ...base, reason: "Selecione um responsável ativo e identificado na Equipe." } };
  const account = accountForCall(seller, (accounts.data ?? []) as CallAccount[]);
  if (!account) return { deal, info: { ...base, reason: "O número de WhatsApp deste responsável não está conectado à Zernio. Nenhum outro número será usado." } };
  const leadId = await canonicalLeadId(deal.lead_id);
  const { data: lead } = await sb.from("lia_attendances").select("telefone_normalized,whatsapp_opt_out").eq("id", leadId ?? "00000000-0000-0000-0000-000000000000").is("merged_into", null).maybeSingle();
  const digits = String(lead?.telefone_normalized ?? "").replace(/\D/g, "");
  if (digits.length < 10 || lead?.whatsapp_opt_out) return { deal, info: { ...base, reason: lead?.whatsapp_opt_out ? "Este contato não autoriza atendimento pelo WhatsApp." : "O contato não tem telefone válido cadastrado." } };
  const phone = `+${digits}`;
  const cfg = await zernioCallRequest(`/whatsapp/calling?accountId=${encodeURIComponent(account.zernio_account_id)}`);
  const withPhone = { ...base, from: account.handle, phone };
  if (cfg.callingEnabled !== true || !cfg.forwardTo) return { deal, info: { ...withPhone, reason: "Habilite as chamadas e configure o destino de áudio deste número na Zernio antes de ligar." } };
  const permission = await zernioCallRequest(`/whatsapp/call-permissions?accountId=${encodeURIComponent(account.zernio_account_id)}&to=${encodeURIComponent(phone)}`);
  const canCall = callAllowed(permission, "start_call");
  const canRequest = callAllowed(permission, "send_call_permission_request");
  return { deal, account, phone, info: { ...withPhone, enabled: true, can_call: canCall, can_request: canRequest, reason: canCall ? undefined : canRequest ? "O cliente precisa autorizar a ligação no WhatsApp. Envie o pedido e atualize após ele aceitar." : "O WhatsApp não permite ligar nem enviar um pedido de autorização neste momento." } };
}
async function actionWhatsAppCallInfo(ctx: Ctx, raw: unknown) {
  try { return (await whatsappCallSetup(ctx, parse(DealIn, raw).deal_id)).info; }
  catch (e) { if (e instanceof HttpError) throw e; throw new HttpError((e as Error).message, 502); }
}
async function actionWhatsAppCall(ctx: Ctx, raw: unknown) {
  const input = parse(z.object({ deal_id: uuid, sender_id: uuid, request_id: uuid, permission: z.boolean().default(false), accept_cost: z.boolean().default(false) }), raw);
  try {
    const setup = await whatsappCallSetup(ctx, input.deal_id);
    if (setup.info.sender_id !== input.sender_id) throw new HttpError("O responsável mudou. Atualize antes de ligar.", 409);
    if (!setup.account || !setup.phone || !(input.permission ? setup.info.can_request : setup.info.can_call)) throw new HttpError(setup.info.reason ?? "Ligação indisponível.", 409);
    if (!input.permission && !input.accept_cost) throw new HttpError("Confirme a cobrança da ligação antes de continuar.", 400);
    const out = await zernioCallRequest("/whatsapp/calls", { method: "POST", headers: { "Idempotency-Key": `crm:${input.request_id}` }, body: JSON.stringify({ accountId: setup.account.zernio_account_id, to: setup.phone, action: input.permission ? "send_call_permission_request" : "start_call" }) });
    if (!input.permission && (out.success !== true || !out.callId)) throw new HttpError("A Zernio não confirmou a criação da chamada. Não tente novamente antes de conferir o histórico da Zernio.", 502);
    await logTimeline(setup.deal, "crm_whatsapp_call_requested", input.request_id, { seller_name: setup.info.seller, call_id: out.callId ?? null, permission_request: input.permission, status: out.status ?? null }, ctx);
    return { status: out.status ?? "requested" };
  } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError((e as Error).message, 502); }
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

/** Link temporário para ouvir o áudio ou ver a imagem; só para quem pode abrir o negócio daquele lead. */
async function actionMediaUrl(ctx: Ctx, raw: unknown) {
  const input = parse(z.object({ deal_id: uuid, media_id: uuid }), raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const ids = await leadIdsOf(deal);
  const { data: f } = await sb.from("wa_media_files").select("lead_id, note_id, status, storage_path").eq("id", input.media_id).maybeSingle();
  if (!f) throw new HttpError("Arquivo não encontrado.", 404);
  if (f.note_id) {
    // Áudio de nota por voz: vale o negócio da nota.
    const { data: n } = await sb.from("crm_notes").select("deal_id").eq("id", f.note_id).maybeSingle();
    if (n?.deal_id !== deal.id) throw new HttpError("Arquivo não encontrado.", 404);
  } else if (!f.lead_id || !ids.includes(f.lead_id)) throw new HttpError("Arquivo não encontrado.", 404);
  if (f.status !== "stored" || !f.storage_path) throw new HttpError("Este arquivo já foi apagado (guardamos por 90 dias).", 410);
  const { data, error } = await sb.storage.from("crm-wa-media").createSignedUrl(f.storage_path, 600);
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
  const first = isCrmFirst(deal.pipeline_id);
  if (!first) {
    const res = await updateDealOwner(PIPERUN_KEY, requirePiperun(deal), newOwner);
    if (!res.success) throw new HttpError("O PipeRun recusou a troca de responsável. Nada foi alterado.", 502);
  }
  await sb.from("deals").update({ owner_id: newOwner, owner_name: t.nome_completo }).eq("id", deal.id);
  const sent = first ? await pushLater(deal, "responsável", (pid) => updateDealOwner(PIPERUN_KEY, pid, newOwner)) : true;
  await logTimeline(deal, "crm_owner_changed", `${deal.id}:${Date.now()}`, { from: deal.owner_name, to: t.nome_completo, piperun_synced: sent }, ctx);
  return { ok: true, piperun_synced: sent };
}

// ── Contato (cadastro de profissionais) e dados para contrato ──
const blank = (v: unknown) => { const s = typeof v === "string" ? v.trim() : v; return s === "" || s === undefined ? null : s; };
const onlyDigits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

const addr5 = (v: unknown) => {
  const o = v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
  return Object.fromEntries(["street", "number", "complement", "district", "postal_code"].map((x) => [x, blank(o[x]) ?? null]));
};
const emptyJson = (v: unknown) => v == null || (Array.isArray(v) ? v.length === 0 : typeof v === "object" && Object.values(v as object).every((x) => !Array.isArray(x) || x.length === 0));

async function actionSaveContact(ctx: Ctx, raw: unknown) {
  const input = parse(ContactIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  const leadId = await canonicalLeadId(deal.lead_id);
  if (!leadId) throw new HttpError("Este negócio não está ligado a um lead.", 409);
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input.fields)) fields[k] = blank(v);
  if ("pessoa_cpf" in fields && fields.pessoa_cpf) {
    const d = onlyDigits(fields.pessoa_cpf);
    if (d.length !== 11) throw new HttpError("CPF inválido: informe os 11 dígitos.", 400);
    fields.pessoa_cpf = d;
  }
  if ("empresa_cnpj" in fields && fields.empresa_cnpj) {
    const d = onlyDigits(fields.empresa_cnpj);
    if (d.length !== 14) throw new HttpError("CNPJ inválido: informe os 14 dígitos.", 400);
    fields.empresa_cnpj = d;
  }
  if (fields.empresa_email_nf && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(fields.empresa_email_nf))) throw new HttpError("E-mail para nota fiscal inválido.", 400);
  const cols = Object.keys(fields);
  if (!cols.length) return { ok: true, changed: 0 };
  const { data: before } = await sb.from("lia_attendances").select(cols.join(", ")).eq("id", leadId).is("merged_into", null).maybeSingle();
  if (!before) throw new HttpError("Lead não encontrado.", 404);
  const changed: Record<string, unknown> = {};
  for (const k of cols) {
    let next = fields[k];
    let old = (before as any)[k] ?? null;
    if (k === "pessoa_endereco" || k === "empresa_endereco") {
      // Endereço: compara e grava só as cinco chaves do cadastro; o que não mudou não é regravado.
      next = addr5(next); old = addr5(old);
    } else if (k === "prof_qualifications" || k === "prof_university_roles") {
      if (emptyJson(next)) next = null;
      if (emptyJson(old)) old = null;
    }
    if (JSON.stringify(old) !== JSON.stringify(next ?? null)) changed[k] = next ?? null;
  }
  const keys = Object.keys(changed);
  if (!keys.length) return { ok: true, changed: 0 };
  const { error } = await sb.from("lia_attendances").update({ ...changed, prof_updated_at: new Date().toISOString() }).eq("id", leadId).is("merged_into", null);
  if (error) { console.error("[crm-actions] save_contact", error.message); throw new HttpError("Não foi possível salvar os dados do contato.", 500); }
  await logTimeline(deal, "crm_contact_updated", `${leadId}:${Date.now()}`, { fields: keys }, ctx);
  // PipeRun: só preenche o que estiver vazio em Pessoa/Organização já existentes; falha não desfaz o salvamento.
  let crm = { person_fields: [] as string[], company_fields: [] as string[], skipped: true };
  try { crm = await syncProfessionalToCrm(sb, leadId, changed); } catch (e) { console.warn("[crm-actions] contato → PipeRun", e); }
  return { ok: true, changed: keys.length, piperun: crm };
}

async function actionContractEntity(ctx: Ctx, raw: unknown) {
  const input = parse(EntityIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  if (deal.crm_contract_entity === input.entity) return { ok: true, unchanged: true };
  const { error } = await sb.from("deals").update({ crm_contract_entity: input.entity }).eq("id", deal.id);
  if (error) throw new HttpError("Não foi possível salvar a escolha.", 500);
  await logTimeline(deal, "crm_contract_entity_set", `${deal.id}:${input.entity}:${Date.now()}`, { entity: input.entity }, ctx);
  return { ok: true };
}

// ── Proposta ──
// Tipos do catálogo que são produto comercial (category_config, depoimentos e dados da empresa ficam de fora).
const COMMERCIAL_TYPES = ["product", "resin", "Resinas", "consumables", "Serviços"];
// Amostra grátis (100 g das resinas 3.1) não entra em proposta: isFreeSample em _shared/commercial-prices.ts.

async function actionProposalCatalog(ctx: Ctx, raw: unknown) {
  // O catálogo é o mesmo para qualquer negócio; sem negócio (editor de templates) basta ser da equipe.
  const { deal_id } = parse(z.object({ deal_id: uuid.optional().nullable() }), raw);
  if (deal_id && !(await loadDeal(ctx, deal_id))) throw new HttpError("Negócio não encontrado.", 404);
  // Lista = catálogo completo com variações. Havendo "Tabela vigente" (mesma regra da Agenda), o preço dela vale para os SKUs que ela traz.
  const { rows, table: t, bySku: promo } = await loadCurrentTablePrices(sb);
  const products: Array<Record<string, unknown>> = [];
  if (t) {
    const { data: secs } = await sb.from("promotional_table_sections").select("id, title, sort_order").eq("promotional_table_id", t.id).order("sort_order");
    const ids = (secs ?? []).map((x: any) => x.id);
    const { data: combo } = ids.length
      ? await sb.from("promotional_table_items").select("id, section_id, name, sku, quantity, market_unit_price, promotional_unit_price, sort_order").in("section_id", ids).order("sort_order")
      : { data: [] as any[] };
    for (const sec of secs ?? []) {
      for (const i of (combo ?? []).filter((x: any) => x.section_id === (sec as any).id)) {
        const unit = Number(i.promotional_unit_price) || 0;
        if (unit <= 0) continue;
        products.push({ key: `combo:${i.id}`, name: i.name, product: i.name, variation: null, sku: i.sku ?? null, category: (sec as any).title, group: (sec as any).title,
          list_price: Number(i.market_unit_price) || unit, unit_price: unit, default_qty: Number(i.quantity) || 1, price_source: `Tabela vigente "${t.name}"` });
      }
    }
  }
  const [{ data: cat, error: catErr }, { data: vars }] = await Promise.all([
    sb.from("system_a_catalog").select("id, name, product_category, product_subcategory, price")
      .eq("active", true).eq("approved", true).in("category", COMMERCIAL_TYPES).order("product_category").order("name").limit(2000),
    sb.from("catalog_product_variations").select("id, catalog_product_id, presentation_qty, unidade, color, sku, price_brl, sort_order").order("sort_order").limit(5000),
  ]);
  if (catErr) throw new HttpError("Não foi possível carregar o catálogo.", 500);
  const byProduct = new Map<string, any[]>();
  for (const v of vars ?? []) byProduct.set(v.catalog_product_id, [...(byProduct.get(v.catalog_product_id) ?? []), v]);
  // Itens sem preço no catálogo (equipamentos, softwares): preço cheio ("mercado") da tabela comercial mais recente, nunca o promocional vencido.
  type Full = { m: number; table: string };
  const full = { byVar: new Map<string, Full>(), byProd: new Map<string, Full>(), byName: new Map<string, Full>() };
  const SRC_CATALOG = "Cadastro do catálogo";
  const srcFull = (f: Full) => `Preço cheio da tabela "${f.table}"`;
  const nameKey = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  {
    const recent = ((rows ?? []) as any[]).slice().sort((a, b) => String(b.valid_until ?? b.updated_at ?? "").localeCompare(String(a.valid_until ?? a.updated_at ?? ""))).slice(0, 6);
    const { data: rsecs } = recent.length ? await sb.from("promotional_table_sections").select("id, promotional_table_id").in("promotional_table_id", recent.map((r) => r.id)) : { data: [] as any[] };
    const rank = new Map<string, number>((rsecs ?? []).map((x: any) => [x.id, recent.findIndex((r) => r.id === x.promotional_table_id)]));
    const { data: ritems } = rank.size
      ? await sb.from("promotional_table_items").select("section_id, catalog_product_id, catalog_variation_id, name, market_unit_price").in("section_id", [...rank.keys()]).gt("market_unit_price", 0).limit(3000)
      : { data: [] as any[] };
    for (const i of (ritems ?? []).slice().sort((a: any, b: any) => (rank.get(a.section_id) ?? 9) - (rank.get(b.section_id) ?? 9))) {
      const m: Full = { m: Number(i.market_unit_price) || 0, table: String(recent[rank.get(i.section_id) ?? 0]?.name ?? "").trim() || "comercial" };
      if (i.catalog_variation_id && !full.byVar.has(i.catalog_variation_id)) full.byVar.set(i.catalog_variation_id, m);
      if (i.catalog_product_id && !i.catalog_variation_id && !full.byProd.has(i.catalog_product_id)) full.byProd.set(i.catalog_product_id, m);
      const k = nameKey(i.name);
      if (k && !full.byName.has(k)) full.byName.set(k, m);
    }
  }
  for (const p of cat ?? []) {
    const category = p.product_category ?? "Outros";
    const variations = byProduct.get(p.id) ?? [];
    if (!variations.length) {
      const fb = Number(p.price) > 0 ? null : full.byProd.get(p.id) ?? full.byName.get(nameKey(p.name)) ?? null;
      const base = Number(p.price) || fb?.m || 0;
      products.push({ key: p.id, name: p.name, product: p.name, variation: null, sku: null, category, group: null, list_price: base, unit_price: base, default_qty: 1,
        price_source: base > 0 ? (fb ? srcFull(fb) : SRC_CATALOG) : null });
      continue;
    }
    for (const v of variations) {
      if (isFreeSample(p.product_category, p.product_subcategory, v.presentation_qty)) continue;
      const size = [v.presentation_qty, v.unidade].filter(Boolean).join(" ");
      const label = [size, v.color].filter(Boolean).join(" · ");
      const fb = Number(v.price_brl) > 0 ? null : full.byVar.get(v.id) ?? (variations.length === 1 ? full.byProd.get(p.id) ?? full.byName.get(nameKey(p.name)) ?? null : null);
      const base = Number(v.price_brl) || fb?.m || 0;
      const hit = v.sku ? promo.get(String(v.sku).trim()) : undefined;
      const unit = hit ? hit.unit : base;
      products.push({ key: v.id, name: label ? `${p.name} — ${label}` : p.name, product: p.name, variation: label || null, sku: v.sku ?? null, category, group: null,
        list_price: hit ? Math.max(hit.list, base) : base, unit_price: unit, default_qty: 1,
        price_source: hit ? `Tabela vigente "${t.name}"` : unit > 0 ? (fb ? srcFull(fb) : SRC_CATALOG) : null });
    }
  }
  const counts = new Map<string, number>();
  for (const x of products) { const k = String(x.price_source ?? "Sem preço cadastrado"); counts.set(k, (counts.get(k) ?? 0) + 1); }
  const sources = [...counts.entries()].map(([label, count]) => ({ label, count }));
  return {
    table: t ? { id: t.id, name: t.name, valid_until: t.valid_until } : null,
    source: t ? `Tabela vigente "${t.name}"` : "Sem tabela vigente hoje",
    sources,
    without_price: products.filter((x) => !(Number(x.unit_price) > 0)).length,
    payment_methods_ps: PAYMENT_METHODS_PS, payment_methods_mrr: PAYMENT_METHODS_MRR, carriers: CARRIERS,
    currency: "BRL", products,
  };
}

async function actionCnpjLookup(_ctx: Ctx, raw: unknown) {
  const { cnpj } = parse(CnpjIn, raw);
  if (onlyDigits(cnpj).length !== 14) throw new HttpError("CNPJ inválido: informe os 14 dígitos.", 400);
  const info = await lookupCnpj(cnpj);
  if (!info) throw new HttpError("CNPJ não encontrado na Receita Federal.", 404);
  const { socios: _socios, ...company } = info;
  return { company };
}

const brl = (n: unknown) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(n) || 0);

const sellerOf = (ctx: Ctx) => ({ name: ctx.tm?.nome_completo ?? ctx.displayName, email: ctx.tm?.email ?? null, phone: ctx.tm?.whatsapp_number ?? null });

async function actionProposalSave(ctx: Ctx, raw: unknown) {
  const input = parse(ProposalIn, raw);
  const deal = await loadDeal(ctx, input.deal_id);
  if (!deal) throw new HttpError("Negócio não encontrado.", 404);
  if (deal.status !== "aberta") throw new HttpError("Só negócios em aberto recebem proposta.", 409);
  const { data: previous } = input.proposal_id
    ? await sb.from("crm_proposals").select("*").eq("id", input.proposal_id).eq("deal_id", deal.id).maybeSingle()
    : { data: null };
  if (input.proposal_id && !previous) throw new HttpError("Proposta não encontrada.", 404);
  if (previous && !canEditProposal(previous.status)) throw new HttpError("Propostas aceitas ou canceladas não podem ser editadas.", 409);
  if (previous && input.expected_updated_at && previous.updated_at !== input.expected_updated_at) throw new HttpError("Esta proposta foi atualizada. Reabra a edição antes de salvar.", 409);
  const leadId = await canonicalLeadId(deal.lead_id);
  if (!leadId) throw new HttpError("Este negócio não está ligado a um lead.", 409);
  const { data: lead } = await sb.from("lia_attendances").select(LEAD_COLS).eq("id", leadId).is("merged_into", null).maybeSingle();
  const party = contractParty(input.contract_entity, contactView(lead as any));
  if (!party.name) throw new HttpError(`Preencha "${party.missing[0]}" em Informações do Contato antes de gerar a proposta.`, 409);
  const terms = input.payment_terms ?? {};
  const ps = terms.ps ?? {}, mrr = terms.mrr ?? {};
  const totals = proposalTotals(input.items as any, input.freight_value ?? 0, ps.discount_pct ?? 0);
  const hasTerms = !!(terms.carrier || Object.values(ps).some((v) => v != null && v !== "") || Object.values(mrr).some((v) => v != null && v !== ""));
  const brDate = (v?: string | null) => (v ? v.split("-").reverse().join("/") : null);
  const { items, ...sums } = totals;
  const row = {
    deal_id: deal.id, lead_id: leadId, contract_entity: input.contract_entity, party, items, totals: sums,
    payment_method: ps.method ?? blank(input.payment_method), installments: ps.installments ?? input.installments ?? null, freight_type: blank(input.freight_type),
    payment_terms: hasTerms ? { ps, mrr: { ...mrr, comment: blank(mrr.comment) }, carrier: terms.carrier ?? null } : null,
    valid_until: input.valid_until ?? null, notes: blank(input.notes),
    intro_text: blank(input.intro_text), terms_text: blank(input.terms_text), template_name: blank(input.template_name),
    price_table_id: input.price_table_id ?? null, price_table_name: blank(input.price_table_name),
    public_token: proposalRevisionToken(previous?.public_token, newProposalToken), seller: sellerOf(ctx),
  };
  const result = previous
    ? await sb.from("crm_proposals").update({ ...row, ...proposalEditReset() }).eq("id", previous.id).eq("status", previous.status).eq("updated_at", previous.updated_at).select("*").maybeSingle()
    : await sb.from("crm_proposals").insert({ ...row, created_by: ctx.userId, created_by_name: ctx.displayName }).select("*").single();
  const { data: proposal, error } = result;
  if (previous && !error && !proposal) throw new HttpError("A proposta mudou durante a edição. Atualize a tela e tente novamente.", 409);
  if (error || !proposal) { console.error("[crm-actions] proposal_save", error?.message); throw new HttpError("Não foi possível salvar a proposta.", 500); }
  if (deal.crm_contract_entity !== input.contract_entity) await sb.from("deals").update({ crm_contract_entity: input.contract_entity }).eq("id", deal.id);
  const pid = piperunDealId(deal);
  if (pid && PIPERUN_KEY) {
    const lines = items.map((i) => `${esc(i.quantity)} × ${esc(i.name)} — ${esc(brl(i.unit_price))} = ${esc(brl(i.total))}`).join("<br>");
    await addDealNote(PIPERUN_KEY, pid,
      `<b>Proposta ${esc(proposal.number)}</b> ${previous ? "atualizada" : "gerada"} por ${esc(ctx.displayName)} (CRM Smart Dent)<br>` +
      `Cliente: ${esc(party.name)} (${input.contract_entity === "pj" ? "pessoa jurídica" : "pessoa física"})<br>${lines}<br>` +
      (sums.payment_discount ? `Desconto da forma de pagamento (${esc(ps.discount_pct)}%): - ${esc(brl(sums.payment_discount))}<br>` : "") +
      (sums.freight ? `Frete: ${esc(brl(sums.freight))}<br>` : "") + (terms.carrier ? `Transportadora: ${esc(terms.carrier)}<br>` : "") + `<b>Total: ${esc(brl(sums.total))}</b>` +
      (proposal.payment_method ? `<br>Pagamento: ${esc(proposal.payment_method)}${proposal.installments ? ` em ${proposal.installments}x` : ""}` : "") +
      (ps.entry_pct ? `<br>Entrada: ${esc(ps.entry_pct)}%${ps.entry_date ? ` em ${esc(brDate(ps.entry_date))}` : ""}` : "") +
      (mrr.method ? `<br>Pagamento MRR: ${esc(mrr.method)}${mrr.first_date ? `, 1ª parcela em ${esc(brDate(mrr.first_date))}` : ""}${mrr.due_day ? `, vencimento dia ${esc(mrr.due_day)}` : ""}` : "") +
      (proposal.valid_until ? `<br>Validade: ${esc(String(proposal.valid_until).split("-").reverse().join("/"))}` : "")).catch((e) => console.warn("[crm-actions] nota da proposta", e));
  }
  const link = proposalLink(proposal.public_token);
  // A proposta e os itens entram na timeline do lead como as propostas do PipeRun (`crm_proposal`), além do aviso "proposta criada".
  const revisionKey = previous ? `${proposal.id}:${proposal.updated_at}` : proposal.id;
  const timelineRow = proposalTimelineRow(leadId, proposal, deal, ctx.displayName);
  if (previous) { timelineRow.event_timestamp = proposal.updated_at; timelineRow.dedupe_hash = `crm:proposal:${revisionKey}`; }
  const { error: tlErr } = await sb.from("lead_activity_log").insert(timelineRow);
  if (tlErr) console.warn("[crm-actions] timeline crm_proposal", tlErr.message);
  await logTimeline(deal, previous ? "crm_proposal_updated" : "crm_proposal_created", revisionKey, {
    previous: previous ? { items: previous.items, totals: previous.totals, status: previous.status, payment_terms: previous.payment_terms, payment_method: previous.payment_method, installments: previous.installments, valid_until: previous.valid_until, notes: previous.notes, intro_text: previous.intro_text, terms_text: previous.terms_text, party: previous.party, price_table_name: previous.price_table_name, file_id: previous.file_id, response_note: previous.response_note, responded_at: previous.responded_at, first_opened_at: previous.first_opened_at, last_opened_at: previous.last_opened_at, open_count: previous.open_count } : null,
    number: proposal.number, total: sums.total, items: items.length, entity: input.contract_entity, link,
    item_lines: items.slice(0, 40).map((i) => `${i.quantity} × ${i.name} — ${brl(i.total)}`),
  }, ctx);
  return { ok: true, proposal: { ...proposal, link }, seller: sellerOf(ctx) };
}

// ── Templates de propostas: a equipe lê os ativos; só administrador cria, edita e exclui ──
const requireAdmin = (ctx: Ctx, what = "alteram os templates de proposta") => { if (!ctx.actor.isAdmin) throw new HttpError(`Só administradores ${what}.`, 403); };
async function actionTemplateList(ctx: Ctx) {
  let q = sb.from("crm_proposal_templates").select("*").order("name");
  if (!ctx.actor.isAdmin) q = q.eq("is_active", true);
  const { data, error } = await q;
  if (error) throw new HttpError("Não foi possível carregar os templates.", 500);
  return { templates: data ?? [], can_edit: ctx.actor.isAdmin };
}
async function actionTemplateSave(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx);
  const input = parse(TemplateIn, raw);
  const row = {
    name: input.name, description: blank(input.description), is_active: input.is_active ?? true, items: input.items,
    payment_terms: input.payment_terms ?? null, freight_type: blank(input.freight_type), freight_value: input.freight_value ?? 0,
    valid_days: input.valid_days ?? null, intro_text: blank(input.intro_text), terms_text: blank(input.terms_text), notes: blank(input.notes),
  };
  const res = input.id
    ? await sb.from("crm_proposal_templates").update(row).eq("id", input.id).select("*").maybeSingle()
    : await sb.from("crm_proposal_templates").insert({ ...row, created_by: ctx.userId, created_by_name: ctx.displayName }).select("*").maybeSingle();
  if (res.error) { console.error("[crm-actions] template_save", res.error.message); throw new HttpError("Não foi possível salvar o template.", 500); }
  if (!res.data) throw new HttpError("Template não encontrado.", 404);
  return { template: res.data };
}
async function actionTemplateDelete(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx);
  const { id } = parse(TemplateIdIn, raw);
  const { error } = await sb.from("crm_proposal_templates").delete().eq("id", id);
  if (error) throw new HttpError("Não foi possível excluir o template.", 500);
  return { ok: true };
}

// ── Agentes: só administrador; nesta fase o agente é configurado e testado na tela, sem enviar nada a leads ──
const AGENT_ADMIN = "configuram os agentes";
const TEST_VARS = { leadName: "Dr. Teste", leadCompany: "Clínica Teste", leadRole: "Dentista" };
const agentRow = (a: AgentConfig) => ({
  name: a.name, assistant_name: a.assistant_name, personality: blank(a.personality), welcome_message: blank(a.welcome_message),
  company_name: blank(a.company_name), company_description: blank(a.company_description), instructions: blank(a.instructions),
  is_active: a.is_active, is_default: a.is_default, instance_ids: [...new Set(a.instance_ids ?? [])], conversion_origin: blank(a.conversion_origin), settings: a.settings, tools: a.tools, followup: a.followup,
});
const INSTANCE_COLS = "id, nome_completo, ativo, messaging_provider, evolution_instance_name, evolution_phone, evolution_enabled, evolution_status, evo_go_status";
async function instanceRows(refresh = false): Promise<InstanceRow[]> {
  const [team, official] = await Promise.all([
    sb.from("team_members").select(INSTANCE_COLS).eq("ativo", true).not("evolution_instance_name", "is", null),
    sb.from("social_zernio_accounts").select("id,zernio_account_id,platform,handle,display_name,active,raw").eq("platform", "whatsapp"),
  ]);
  if (team.error || official.error) throw new HttpError("Não foi possível carregar as instâncias de WhatsApp.", 500);
  const rows = (team.data ?? []) as InstanceRow[];
  const current = refresh ? await refreshInstanceStatus(rows, async (row, provider) => {
    const name = provider === "evolution_go" ? "smart-ops-evogo-status" : "smart-ops-evolution-manager";
    const response = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: "POST", headers: { Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ member_id: row.id, ...(provider === "evolution" ? { action: "get_status", instance_name: row.evolution_instance_name } : {}) }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return null;
    const result = await response.json();
    if (result.ok === false || result.error) return null;
    return result.state ?? result.status;
  }) : rows;
  return [...current, ...officialInstanceRows((official.data ?? []) as OfficialInstanceRow[])];
}
// ── Vendedores habilitados (só administrador) ──
const SellerSetIn = z.object({ team_member_id: uuid, enabled: z.boolean() });
const lastDigits = (v: string | null | undefined) => { const d = String(v ?? "").replace(/\D/g, ""); return d.length >= 4 ? d.slice(-4) : null; };
async function actionSellerList(ctx: Ctx) {
  requireAdmin(ctx, "gerenciam quem usa o CRM");
  const { data, error } = await sb.from("team_members").select(TM_COLS).eq("ativo", true).order("nome_completo");
  if (error) throw new HttpError("Não foi possível carregar a equipe.", 500);
  const sellers = await Promise.all(((data ?? []) as TeamMember[]).map(async (t) => {
    const ownerId = ownerIdOf(t);
    let open = 0;
    if (ownerId != null) {
      const { count } = await sb.from("deals").select("id", { count: "exact", head: true }).eq("status", "aberta").eq("owner_id", ownerId).not("is_deleted", "is", true);
      open = count ?? 0;
    }
    return {
      id: t.id, name: t.nome_completo, role: t.role, enabled: t.crm_enabled === true, has_owner_code: ownerId != null, open_deals: open,
      email: t.email, phone_end: lastDigits(t.whatsapp_number) ?? lastDigits(t.evolution_phone) ?? lastDigits(t.notification_phone),
    };
  }));
  return { sellers };
}
async function actionSellerSet(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx, "gerenciam quem usa o CRM");
  const input = parse(SellerSetIn, raw);
  const { data, error } = await sb.from("team_members").update({ crm_enabled: input.enabled }).eq("id", input.team_member_id).eq("ativo", true).select("id, nome_completo, crm_enabled").maybeSingle();
  if (error) throw new HttpError("Não foi possível alterar o acesso.", 500);
  if (!data) throw new HttpError("Pessoa não encontrada na equipe ativa.", 404);
  console.log("[crm-actions] seller_set", data.id, input.enabled, "por", ctx.userId);
  return { seller: { id: data.id, name: data.nome_completo, enabled: data.crm_enabled === true } };
}
/** Volta a senha de acesso da pessoa para a inicial, com troca obrigatória no próximo acesso. */
async function actionSellerPasswordReset(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx, "redefinem senhas da equipe");
  const input = parse(z.object({ team_member_id: uuid }), raw);
  const { data } = await sb.from("team_members").select("id, nome_completo").eq("id", input.team_member_id).maybeSingle();
  if (!data) throw new HttpError("Pessoa não encontrada na equipe.", 404);
  const { error } = await sb.rpc("fn_team_password_reset", { p_member: data.id });
  if (error) throw new HttpError("Não foi possível redefinir a senha.", 500);
  console.log("[crm-actions] seller_password_reset", data.id, "por", ctx.userId);
  return { seller: { id: data.id, name: data.nome_completo } };
}
async function actionAgentList(ctx: Ctx) {
  requireAdmin(ctx, AGENT_ADMIN);
  const { data, error } = await sb.from("crm_agents").select("*").order("is_default", { ascending: false }).order("name");
  if (error) throw new HttpError("Não foi possível carregar os agentes.", 500);
  const instances = agentInstances(await instanceRows(true), data ?? []);
  return { agents: data ?? [], instances, defaults: defaultAgent(), tool_labels: AGENT_TOOL_LABELS, followup_statuses: FOLLOWUP_STATUSES, timezones: AGENT_TIMEZONES };
}
async function actionAgentSave(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx, AGENT_ADMIN);
  const input = parse(AgentIn, raw);
  const flowProblems = playbookProblems((input.settings.playbooks ?? []) as AgentPlaybook[], (input.settings.resources ?? emptyResources()) as AgentResources);
  if (flowProblems.length) throw new HttpError(`Fluxos do agente: ${flowProblems.slice(0, 3).join(" ")}`, 400);
  const row = agentRow(input as AgentConfig);
  if (row.instance_ids.length) {
    const [rows, others] = await Promise.all([instanceRows(), sb.from("crm_agents").select("id, name, instance_ids").overlaps("instance_ids", row.instance_ids)]);
    if (others.error) throw new HttpError("Não foi possível conferir as instâncias.", 500);
    const known = new Map(rows.filter((r) => r.ativo).map((r) => [r.id, r]));
    if (row.instance_ids.some((id) => !known.has(id))) throw new HttpError("Uma das instâncias escolhidas não existe mais ou está inativa. Atualize a tela.", 400);
    const taken = instanceConflicts(row.instance_ids, others.data ?? [], input.id);
    if (taken.length) throw new HttpError(`Instância já usada por outro agente: ${taken.map((t) => `${known.get(t.id)?.nome_completo ?? "instância"} (${t.agent})`).join(", ")}.`, 409);
  }
  // Só um agente padrão: tira a marca dos outros antes de gravar este.
  if (row.is_default) {
    let q = sb.from("crm_agents").update({ is_default: false }).eq("is_default", true);
    if (input.id) q = q.neq("id", input.id);
    const { error } = await q;
    if (error) throw new HttpError("Não foi possível trocar o agente padrão.", 500);
  }
  const res = input.id
    ? await sb.from("crm_agents").update(row).eq("id", input.id).select("*").maybeSingle()
    : await sb.from("crm_agents").insert({ ...row, created_by: ctx.userId, created_by_name: ctx.displayName }).select("*").maybeSingle();
  if (res.error) { console.error("[crm-actions] agent_save", res.error.message); throw new HttpError("Não foi possível salvar o agente.", 500); }
  if (!res.data) throw new HttpError("Agente não encontrado.", 404);
  return { agent: res.data };
}
const AgentDashIn = z.object({ period: z.enum(DASHBOARD_PERIODS).optional(), agent_id: uuid.optional().nullable() });
/** Dashboard Agentes: soma os acontecimentos registrados em `crm_agent_events` (só administrador). */
async function actionAgentDashboard(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx, "veem o dashboard dos agentes");
  const input = parse(AgentDashIn, raw);
  const period = input.period ?? "month";
  const range = dashboardRange(period);
  // Encaminhamentos que ficaram sem vendedor: pendências que alguém precisa assumir (não contam como atendimento concluído).
  let pend = sb.from("crm_agent_events").select("conversation_id, contact_name, reason, created_at").eq("kind", "handoff").is("member_name", null).gte("created_at", range.from).lte("created_at", range.to).order("created_at", { ascending: false }).limit(30);
  if (input.agent_id) pend = pend.eq("agent_id", input.agent_id);
  const [pending, agents, dash] = await Promise.all([
    pend,
    sb.from("crm_agents").select("id, name, conversion_origin, is_active").order("name"),
    sb.rpc("fn_crm_agent_dashboard", { p_agent: input.agent_id ?? null, p_from: range.from, p_to: range.to, p_prev_from: range.prevFrom, p_bucket: range.bucket }),
  ]);
  if (agents.error || dash.error) {
    console.error("[crm-actions] agent_dashboard", agents.error?.message ?? dash.error?.message);
    throw new HttpError("Não foi possível carregar o dashboard dos agentes.", 500);
  }
  if (pending.error) console.error("[crm-actions] agent_dashboard pendências", pending.error.message);
  return { agents: agents.data ?? [], agent_id: input.agent_id ?? null, period, range, dashboard: dash.data, pending_handoffs: pending.data ?? [] };
}
async function actionAgentDelete(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx, AGENT_ADMIN);
  const { id } = parse(AgentIdIn, raw);
  const { error } = await sb.from("crm_agents").delete().eq("id", id);
  if (error) throw new HttpError("Não foi possível excluir o agente.", 500);
  return { ok: true };
}
function actionAgentPreview(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx, AGENT_ADMIN);
  const { agent } = parse(AgentPreviewIn, raw);
  return Promise.resolve({ prompt: agentSystemPrompt(agent as AgentConfig, TEST_VARS, true) });
}
function aiFail(e: unknown): never {
  if (e instanceof HttpError) throw e;
  if (e instanceof GatewayError) {
    console.error("[crm-actions] IA", e.code, e.message);
    if (e.httpStatus === 402) throw new HttpError("Os créditos de IA do workspace acabaram.", 402);
    if (e.httpStatus === 429) throw new HttpError("Muitas chamadas à IA agora. Tente de novo em instantes.", 429);
    throw new HttpError("A IA não respondeu. Tente novamente.", 502);
  }
  console.error("[crm-actions] IA", e);
  throw new HttpError("A IA não respondeu. Tente novamente.", 502);
}
type SimState = z.infer<typeof SchedSimIn>;
type TraceStep = { label: string; detail: string; ok: boolean };
const SIM_SELLER_COLS = "id, nome_completo, email, whatsapp_number, piperun_owner_id";
/** Vendedores ativos para o agendamento simulado (no atendimento real o vendedor vem da distribuição do CRM). */
async function actionAgentSimSellers(ctx: Ctx) {
  requireAdmin(ctx, AGENT_ADMIN);
  const { data } = await sb.from("team_members").select("id, nome_completo").eq("ativo", true).eq("role", "vendedor").order("nome_completo");
  return { sellers: (data ?? []).map((t) => ({ id: t.id, name: t.nome_completo })), rules_version: SCHED_RULES_VERSION };
}
/**
 * Agendamento no chat de teste: mesmas regras e a agenda real do vendedor escolhido (só leitura), mas nada é criado, enviado
 * ou gravado; a oferta fica no estado da tela. O horário "agora" pode ser simulado para homologar as regras.
 */
async function simulateScheduling(a: AgentConfig, hit: SchedMark, sim: SimState, lastUser: string): Promise<{ segments: string[]; sim: SimState; trace: TraceStep[] }> {
  const trace: TraceStep[] = [], segments: string[] = [];
  const now = sim.now ? new Date(sim.now) : new Date();
  const opt = (o: SchedOption) => { const l = slotLabel(o.start); return `Opção ${o.n}: ${l.day}, às ${l.time} (${o.rule})`; };
  const keys = { lovable: LOVABLE_API_KEY, calendar: GOOGLE_CALENDAR_API_KEY };
  const sellerOf = async (id?: string | null): Promise<SchedSeller | null> => {
    let q = sb.from("team_members").select(SIM_SELLER_COLS).eq("ativo", true);
    q = id ? q.eq("id", id) : q.eq("role", "vendedor").order("nome_completo");
    return (await q.limit(1).maybeSingle()).data as SchedSeller | null;
  };
  const groupStep = async (product: string | null) => {
    const group = await loadProductGroup(sb, product).catch(() => null);
    trace.push({ label: "Grupo do produto", detail: group ? `${group.product}: ${group.link} (formulário ${group.form})` : `Nenhum grupo cadastrado no formulário oficial${product ? ` de "${product}"` : ""}; nada seria enviado.`, ok: !!group });
    if (group) segments.push(`Entre também no nosso grupo de ${group.product}: ${group.link}`);
  };
  const sellerLink = (seller: SchedSeller, product: string | null) => {
    const phone = String(seller.whatsapp_number ?? "").replace(/\D/g, "");
    trace.push({ label: "Contato do vendedor", detail: phone ? `Link direto de ${seller.nome_completo} (mesmo mecanismo do Simulador de WhatsApp).` : `${seller.nome_completo} está sem WhatsApp cadastrado; o link não seria enviado.`, ok: !!phone });
    if (phone) segments.push(`Fale direto com ${seller.nome_completo.split(" ")[0]} por aqui: https://wa.me/${phone}?text=${encodeURIComponent(`Olá ${seller.nome_completo.split(" ")[0]}, quero saber mais sobre ${product || "os produtos da Smart Dent"}.`)}`);
  };
  trace.push({ label: "Modo", detail: `Simulação · regras ${SCHED_RULES_VERSION} · agora = ${slotLabel(now.toISOString()).day} ${slotLabel(now.toISOString()).time}${sim.now ? " (horário simulado)" : ""}. Nada é criado, enviado ou gravado.`, ok: true });

  if (hit.kind === "offer") {
    const seller = await sellerOf(sim.seller_id);
    if (!seller) { trace.push({ label: "Vendedor identificado", detail: "Nenhum vendedor ativo encontrado.", ok: false }); return { segments, sim, trace }; }
    trace.push({ label: "Vendedor identificado", detail: `${seller.nome_completo} — escolhido no teste. No atendimento real o vendedor é o designado pelo CRM (Regra de Ouro) depois do cadastro do lead.`, ok: true });
    const { from, to } = searchWindow(now);
    const [{ busy, sources }, recent] = await Promise.all([loadSellerBusy(sb, seller, from, to, keys), recentOffered(sb, seller.id)]);
    trace.push({ label: "Consulta da agenda", detail: `Agenda real (só leitura): ${sources.crm} reunião(ões) no CRM, ${sources.timeline} na timeline, ${sources.calendar == null ? "agenda Google indisponível" : `${sources.calendar} evento(s) na agenda Google`}, ${sources.holds} reserva(s) de outras conversas.${sources.calendar_undetermined ? ` ${sources.calendar_undetermined} evento(s) da agenda sem responsável identificado contam como ocupado.` : ""} Compromissos de outros vendedores não ocupam este.`, ok: sources.calendar != null });
    if (sources.calendar == null) {
      // Mesma regra do atendimento real: sem ler a agenda do Google, nenhum horário é oferecido.
      trace.push({ label: "Três opções selecionadas", detail: "Nenhuma: sem a leitura da agenda do Google o agente não oferece horários e encaminha ao vendedor.", ok: false });
      segments.push(directHandoffMessage(seller.nome_completo)); sellerLink(seller, hit.product); await groupStep(hit.product);
      return { segments, sim: { ...sim, offer: null }, trace };
    }
    const { options, trace: t } = buildOptions({ now, busy, blockedDates: a.settings.scheduling?.blocked_dates ?? [], exclude: (sim.offer?.options ?? []).map((o) => o.start), recent, preference: hit.preference, seed: "teste" });
    trace.push({ label: "Regras aplicadas", detail: `Opção 1: ${t.rule_option1}; ${t.days_scanned} dia(s) e ${t.free_slots_considered} horário(s) avaliados${hit.preference ? `; preferência: ${hit.preference}` : ""}.${t.notes.length ? " " + t.notes.join(" ") : ""}`, ok: true });
    trace.push({ label: "Três opções selecionadas", detail: options.length ? options.map(opt).join(" · ") : "Nenhum horário livre.", ok: options.length > 0 });
    if (!options.length) {
      segments.push(directHandoffMessage(seller.nome_completo)); sellerLink(seller, hit.product); await groupStep(hit.product);
      return { segments, sim: { ...sim, offer: null }, trace };
    }
    trace.push({ label: "Oferta persistida", detail: "Simulado: no atendimento real a oferta fica gravada com lead, negócio, vendedor, produto, conversa, validade de 48 h e versão das regras.", ok: true });
    segments.push(offerMessage(seller.nome_completo, options));
    return { segments, sim: { ...sim, offer: { seller_id: seller.id, seller_name: seller.nome_completo, product: hit.product, options } }, trace };
  }
  const offer = sim.offer ?? null;
  const seller = offer ? await sellerOf(offer.seller_id) : await sellerOf(sim.seller_id);
  if (hit.kind === "decline") {
    trace.push({ label: "Escolha interpretada", detail: `Sem agendamento: ${hit.reason || "contato não quis agendar"}.`, ok: true });
    if (seller) { segments.push(directHandoffMessage(seller.nome_completo)); sellerLink(seller, offer?.product ?? null); }
    await groupStep(offer?.product ?? null);
    trace.push({ label: "Registro simulado no CRM", detail: "O motivo e os horários oferecidos iriam para a timeline do lead e para uma nota no negócio; a automação pararia nesta conversa.", ok: true });
    return { segments, sim: { ...sim, offer: null }, trace };
  }
  const option = offer?.options.find((o) => o.n === hit.n);
  if (!offer || !option || !seller) {
    trace.push({ label: "Escolha interpretada", detail: `Opção ${hit.n}, mas não há oferta ativa nesta conversa de teste.`, ok: false });
    return { segments, sim, trace };
  }
  trace.push({ label: "Escolha interpretada", detail: `"${lastUser.slice(0, 120)}" → ${opt(option)}. O horário veio da oferta guardada, sem novo cálculo.`, ok: true });
  const s = new Date(option.start), e = new Date(option.end);
  const { busy } = await loadSellerBusy(sb, seller, new Date(s.getTime() - 4 * 3600_000), new Date(e.getTime() + 4 * 3600_000), keys);
  const free = !busy.some((b) => new Date(b.start) < e && new Date(b.end) > s);
  trace.push({ label: "Nova consulta da disponibilidade", detail: free ? "Horário continua livre na agenda real." : "Horário foi ocupado depois da oferta: o agente ofereceria novas opções.", ok: free });
  if (!free) return { segments: ["Esse horário acabou de ser ocupado na agenda. Peça uma nova consulta para ver outras opções."], sim: { ...sim, offer: null }, trace };
  trace.push({ label: "Resultado simulado do agendamento", detail: `Reunião de 30 min com ${seller.nome_completo} em ${slotLabel(option.start).day}, às ${slotLabel(option.start).time}. No atendimento real: Google Meet na agenda oficial, atividade no PipeRun e no negócio, com trava contra duplicidade.`, ok: true });
  trace.push({ label: "Registro simulado no CRM", detail: "Reunião na aba Agendamentos do negócio, linha \"reunião agendada\" na timeline, briefing pré-reunião e nota com o resumo da qualificação.", ok: true });
  trace.push({ label: "Resultado da notificação", detail: seller.email ? `Convite da agenda seria enviado para ${seller.email} e a atividade apareceria no PipeRun do vendedor.` : `${seller.nome_completo} está sem e-mail cadastrado: receberia só a atividade no PipeRun.`, ok: !!seller.email });
  segments.push(confirmationMessage({ leadName: TEST_VARS.leadName, sellerName: seller.nome_completo, start: option.start, meetUrl: "https://meet.google.com/link-de-teste" }));
  sellerLink(seller, offer.product); await groupStep(offer.product);
  return { segments, sim: { ...sim, offer: null }, trace };
}

async function actionAgentTest(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx, AGENT_ADMIN);
  const { agent, messages, sim } = parse(AgentChatIn, raw);
  const a = agent as AgentConfig;
  // SDR Adaptativo no teste: só leitura (produto, formulário oficial e base técnica), sem lead e sem gravar nada.
  let adaptive = "";
  if (a.settings.adaptive?.enabled) {
    try { adaptive = "\n\n" + adaptiveBlock(await loadAdaptiveContext(sb, { userMessages: messages.filter((m) => m.role === "user").map((m) => m.content), leadId: null, playbook: !!a.settings.adaptive?.playbook, coupons: a.settings.resources?.coupons })); }
    catch (e) { console.error("[crm-actions] sdr adaptativo (teste)", e); }
  }
  const schedOn = !!a.settings.scheduling?.enabled;
  const state: SimState = sim ?? {};
  const sched = schedOn ? "\n\n" + schedulingBlock(state.offer ? { seller_name: state.offer.seller_name, options: state.offer.options, expires_at: "" } : null) : "";
  try {
    const stream = await streamResponse({
      model: AGENT_MODEL, reasoning: { effort: "low" },
      instructions: agentSystemPrompt(a, TEST_VARS, false) + adaptive + sched,
      input: messages.slice(-a.settings.history_max).map((m) => ({ role: m.role, content: m.content })),
    });
    let text = "";
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") text += event.delta;
      else if (event.type === "response.refusal.delta") throw new HttpError("A IA recusou responder a esta mensagem.", 422);
    }
    let schedMark: { text: string; hit: SchedMark | null } = schedOn ? parseSchedMarker(text) : { text, hit: null };
    // No teste nada é criado nem enviado: a marca do fluxo vira um aviso do que o sistema faria.
    let marked = parseTeamMarker(schedMark.text);
    // Mesma regra do WhatsApp: resina/insumo nunca vira demonstração; a oferta vira encaminhamento ao vendedor.
    if (schedMark.hit?.kind === "offer" && isSupply(schedMark.hit.product)) {
      marked = { text: marked.text, hit: { kind: "team", group: null, product: schedMark.hit.product } };
      schedMark = { text: schedMark.text, hit: null };
    }
    // Mesma rede de segurança do WhatsApp: promessa sem marca vira ação do sistema.
    if (!schedMark.hit && !marked.hit && !alreadyForwarded(messages.filter((m) => m.role === "assistant").map((m) => m.content))) {
      const implied = impliedAction(schedMark.text, schedOn);
      if (implied === "offer" && !state.offer) schedMark = { text: schedMark.text, hit: { kind: "offer", product: null, preference: null } };
      else if (implied === "team") marked = { text: schedMark.text, hit: { kind: "team", group: null, product: null } };
    }
    const segments = segmentReply(marked.text, a.settings.segment_limit, a.settings.segment_min);
    if (schedMark.hit) {
      const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
      const out = await simulateScheduling(a, schedMark.hit, state, lastUser);
      return { segments: [...segments, ...out.segments], sim: out.sim, trace: out.trace };
    }
    if (marked.hit?.kind === "team") segments.push("[Teste] Aqui o sistema criaria o lead no CRM e enviaria o contato do vendedor" + (marked.hit.group ? " e o link do grupo." : "."));
    else if (marked.hit) segments.push("[Teste] Aqui a conversa passaria para uma pessoa da equipe.");
    if (!segments.length) throw new HttpError("A IA não devolveu resposta.", 502);
    return { segments, ...(schedOn ? { sim: state } : {}) };
  } catch (e) { aiFail(e); }
}
const clampN = (v: unknown, min: number, max: number, int = true) => { const n = Number(v); if (!Number.isFinite(n)) return min; const c = Math.min(max, Math.max(min, n)); return int ? Math.round(c) : Math.round(c * 100) / 100; };
// deno-lint-ignore no-explicit-any
function builderSchedule(raw: any, current: unknown): unknown {
  const tz = AGENT_TIMEZONES.includes(raw?.timezone) ? raw.timezone : "America/Sao_Paulo";
  const preset = scheduleFromPreset(String(raw?.preset ?? ""), !!raw?.enabled, tz);
  if (preset) return preset;
  const custom = AgentScheduleIn.safeParse({ enabled: !!raw?.enabled, timezone: tz, days: raw?.days });
  return custom.success ? custom.data : { ...(current as Record<string, unknown>), enabled: !!raw?.enabled, timezone: tz };
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Construtor: transforma o pedido do administrador em uma proposta para o agente inteiro; nada é gravado aqui. */
async function actionAgentBuilder(ctx: Ctx, raw: unknown) {
  requireAdmin(ctx, AGENT_ADMIN);
  const { agent, messages } = parse(AgentBuilderIn, raw);
  const cur = agent as AgentConfig;
  const { instance_ids: _i, is_active: _a, is_default: _d, ...visible } = cur as AgentConfig & { id?: unknown };
  try {
    const stream = await streamResponse({
      model: AGENT_MODEL, reasoning: { effort: "low" },
      instructions: builderInstructions(visible),
      input: messages.map((m) => ({ role: m.role, content: m.content })),
      text: { format: { type: "json_schema", name: "agent_blueprint", strict: true, schema: builderSchema(AGENT_TIMEZONES, FOLLOWUP_STATUSES) } },
    });
    let text = "";
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") text += event.delta;
      else if (event.type === "response.refusal.delta") throw new HttpError("A IA recusou este pedido.", 422);
    }
    // deno-lint-ignore no-explicit-any
    const out = JSON.parse(text) as Record<string, any>;
    const changes: Record<string, unknown> = {}, previews: Record<string, string> = {};
    const warnings: string[] = (out.notes?.warnings ?? []).map(String);
    for (const k of BUILDER_TEXT_FIELDS) {
      const v = out[k];
      if (typeof v === "string" && v.trim() && v.trim() !== String((cur as Record<string, unknown>)[k] ?? "").trim()) changes[k] = previews[k] = v.trim().slice(0, BUILDER_TEXT_LIMITS[k]);
    }
    if (out.settings) {
      const { playbooks: _p, resources: _r, adaptive: _a, scheduling: _s, ...base } = cur.settings;
      const v = AgentSettingsBase.safeParse({
        temperature: clampN(out.settings.temperature, 0, 1, false), debounce_seconds: clampN(out.settings.debounce_seconds, 0, 45), wait_cadence: !!out.settings.wait_cadence,
        segment_limit: clampN(out.settings.segment_limit, 50, 2000), segment_min: clampN(out.settings.segment_min, 0, 500), history_max: clampN(out.settings.history_max, 1, 200),
        hours: builderSchedule(out.settings.hours, cur.settings.hours),
      });
      if (v.success && !same(v.data, base)) {
        changes.settings = v.data;
        const h = v.data.hours, open = h.days.filter((d) => d.enabled);
        previews.settings = [`Criatividade: ${v.data.temperature}`, `Espera antes de responder: ${v.data.debounce_seconds}s`, `Mensagens de até ${v.data.segment_limit} caracteres`, `Histórico: ${v.data.history_max} mensagens`,
          h.enabled ? `Horário: ${open.length} dias por semana, ${open[0]?.from ?? ""}–${open[0]?.to ?? ""} (${h.timezone})` : "Horário: atende a qualquer hora"].join("\n");
      }
    }
    if (out.tools) {
      const fixed = Object.fromEntries(Object.entries(out.tools as Record<string, any>).map(([k, t]) => [k, {
        enabled: !!t.enabled, triggers: (t.triggers ?? []).filter((g: any) => String(g?.when ?? "").trim()).slice(0, 30).map((g: any) => ({ when: String(g.when).slice(0, 300), action: String(g.action ?? "").slice(0, 120) })),
        examples: (t.examples ?? []).filter((g: any) => String(g?.contact ?? "").trim()).slice(0, 10).map((g: any) => ({ contact: String(g.contact).slice(0, 300), action: String(g.action ?? "").slice(0, 120) })),
        ...(k === "stop_ai" ? { stop_mode: t.stop_mode === "pause" ? "pause" : "handoff", stop_keywords: (t.stop_keywords ?? []).map((w: unknown) => String(w).trim().slice(0, 60)).filter(Boolean).slice(0, 30) } : {}),
      }]));
      const v = AgentToolsIn.safeParse(fixed);
      if (v.success && !same(v.data, cur.tools)) { changes.tools = v.data; previews.tools = toolsPrompt(v.data as AgentConfig["tools"]) || "Todas as ferramentas desligadas."; }
    }
    if (out.followup) {
      const v = AgentFollowupIn.safeParse({
        enabled: !!out.followup.enabled, statuses: out.followup.statuses ?? [], mark_no_result: !!out.followup.mark_no_result, schedule: builderSchedule(out.followup.schedule, cur.followup.schedule),
        steps: (out.followup.steps ?? []).slice(0, 3).map((s: any) => ({ wait_value: clampN(s.wait_value, 1, 10000), wait_unit: s.wait_unit === "minutes" ? "minutes" : "hours", prompt: String(s.prompt ?? "").slice(0, 2000) })),
      });
      if (v.success && !same(v.data, cur.followup)) {
        changes.followup = v.data;
        previews.followup = v.data.enabled ? v.data.steps.map((s, i) => `${i + 1}. Depois de ${s.wait_value} ${s.wait_unit === "hours" ? "h" : "min"}: ${s.prompt}`).join("\n") || "Ligado, sem etapas." : "Follow-up desligado.";
      }
    }
    let resources = (cur.settings.resources ?? emptyResources()) as AgentResources;
    if (out.resources) {
      const v = AgentResourcesIn.safeParse(out.resources);
      if (!v.success) warnings.push("Os recursos propostos (cupons, links ou grupos) não passaram na conferência e foram deixados de fora: confira se o link é da loja oficial e se o convite do grupo está completo.");
      else if (!same(v.data, resources)) { resources = v.data as AgentResources; changes.resources = v.data; previews.resources = describeResources(resources); }
    }
    if (out.playbooks) {
      const v = AgentPlaybooksIn.safeParse(out.playbooks);
      const problems = v.success ? playbookProblems(v.data as AgentPlaybook[], resources) : ["O fluxo proposto veio em formato inválido."];
      if (problems.length) warnings.push(`O fluxo não entrou nas mudanças: ${problems.slice(0, 3).join(" ")}`);
      else if (v.success && !same(v.data, cur.settings.playbooks ?? [])) { changes.playbooks = v.data; previews.playbooks = (v.data as AgentPlaybook[]).map(describePlaybook).join("\n\n") || "Nenhum fluxo."; }
    }
    const list = (title: string, xs: unknown) => (Array.isArray(xs) && xs.length ? `\n\n${title}\n${xs.map((x) => `• ${String(x)}`).join("\n")}` : "");
    const reply = (String(out.reply ?? "").trim() || "Pronto.") + list("Preciso saber:", out.notes?.questions) + list("Atenção:", [...new Set(warnings)]) + list("O que assumi:", out.notes?.assumptions);
    return { reply: reply.slice(0, 6000), changes, previews };
  } catch (e) { aiFail(e); }
}

async function loadProposal(ctx: Ctx, proposalId: string) {
  const { data: p } = await sb.from("crm_proposals").select("*").eq("id", proposalId).maybeSingle();
  if (!p) return null;
  const deal = await loadDeal(ctx, p.deal_id);
  return deal ? { proposal: p as any, deal } : null;
}

async function actionProposalAttach(ctx: Ctx, raw: unknown) {
  const input = parse(ProposalAttachIn, raw);
  const hit = await loadProposal(ctx, input.proposal_id);
  if (!hit) throw new HttpError("Proposta não encontrada.", 404);
  const { data: f } = await sb.from("crm_deal_files").select("id, deal_id").eq("id", input.file_id).maybeSingle();
  if (!f || f.deal_id !== hit.deal.id) throw new HttpError("Arquivo não pertence a este negócio.", 400);
  await sb.from("crm_proposals").update({ file_id: f.id }).eq("id", hit.proposal.id);
  return { ok: true };
}

async function actionProposalStatus(ctx: Ctx, raw: unknown) {
  const input = parse(ProposalStatusIn, raw);
  const hit = await loadProposal(ctx, input.proposal_id);
  if (!hit) throw new HttpError("Proposta não encontrada.", 404);
  if (hit.proposal.status === "assinada") throw new HttpError("Proposta aceita pelo cliente não pode ser alterada.", 409);
  if (["recusada", "alteracao_solicitada"].includes(hit.proposal.status) && input.status !== "cancelada") throw new HttpError("O cliente já respondeu esta proposta. Gere uma nova proposta para continuar.", 409);
  const patch: Record<string, unknown> = { status: input.status };
  if (input.status === "enviada" && !hit.proposal.sent_at) patch.sent_at = new Date().toISOString();
  // A situação só muda se o cliente não respondeu nesse meio-tempo.
  const { data: changed } = await sb.from("crm_proposals").update(patch).eq("id", hit.proposal.id).eq("status", hit.proposal.status).select("id").maybeSingle();
  if (!changed) throw new HttpError("A proposta mudou de situação. Atualize e tente de novo.", 409);
  await logTimeline(hit.deal, "crm_proposal_status", `${hit.proposal.id}:${input.status}:${Date.now()}`, { number: hit.proposal.number, status: input.status }, ctx);
  return { ok: true };
}

/** Link público da proposta; propostas anteriores ao link recebem o token aqui. */
async function actionProposalLink(ctx: Ctx, raw: unknown) {
  const input = parse(ProposalLinkIn, raw);
  const hit = await loadProposal(ctx, input.proposal_id);
  if (!hit) throw new HttpError("Proposta não encontrada.", 404);
  let token = hit.proposal.public_token as string | null;
  if (!token) {
    token = newProposalToken();
    const { data: set } = await sb.from("crm_proposals").update({ public_token: token, seller: hit.proposal.seller ?? { name: hit.proposal.created_by_name ?? null, email: null, phone: null } })
      .eq("id", hit.proposal.id).is("public_token", null).select("public_token").maybeSingle();
    if (!set) token = (await sb.from("crm_proposals").select("public_token").eq("id", hit.proposal.id).maybeSingle()).data?.public_token ?? null;
    if (!token) throw new HttpError("Não foi possível gerar o link da proposta.", 500);
  }
  return { url: proposalLink(token) };
}

const ACTIONS: Record<string, (ctx: Ctx, data: unknown) => Promise<unknown>> = {
  company_history: async (ctx, raw) => {
    const { deal_id } = parse(DealIn, raw);
    const deal = await loadDeal(ctx, deal_id);
    if (!deal) throw new HttpError("Negócio não encontrado.", 404);
    return { history: await loadCompanyHistory(sb, ctx.actor, deal) };
  },
  board: actionBoard, dashboard: actionDashboard, deal: actionDeal, move_stage: actionMove, move_pipeline: actionMovePipeline, lost_reasons: () => actionLostReasons(), close: actionClose, reopen: actionReopen,
  add_note: actionNote, add_voice_note: actionVoiceNote, transcribe_activity_audio: actionTranscribeActivityAudio, add_activity: actionActivity, toggle_activity: actionToggle, delete_activity: actionActivityDelete,
  schedule_meeting: actionMeeting, meeting_report: actionMeetingReport, conversation: actionConversation, send_message: actionSend,
  whatsapp_call_info: actionWhatsAppCallInfo, whatsapp_call: actionWhatsAppCall,
  file_upload: actionUpload, file_url: actionFileUrl, media_url: actionMediaUrl, file_delete: actionFileDelete, set_owner: actionOwner,
  save_contact: actionSaveContact, set_contract_entity: actionContractEntity,
  cnpj_lookup: actionCnpjLookup, proposal_catalog: actionProposalCatalog, proposal_save: actionProposalSave, proposal_attach: actionProposalAttach, proposal_status: actionProposalStatus, proposal_link: actionProposalLink,
  seller_list: (ctx) => actionSellerList(ctx), seller_set: actionSellerSet, seller_password_reset: actionSellerPasswordReset,
  template_list: (ctx) => actionTemplateList(ctx), template_save: actionTemplateSave, template_delete: actionTemplateDelete,
  lead_licenses: (ctx, data) => leadLicensesActions({ sb, HttpError, parse, canonicalLeadId })(ctx, data),
  lead_summary: (ctx, data) => leadSummaryActions({ sb, HttpError, parse, aiFail, loadDeal, canonicalLeadId })(ctx, data),
  agent_list: (ctx) => actionAgentList(ctx), agent_save: actionAgentSave, agent_delete: actionAgentDelete,
  agent_dashboard: actionAgentDashboard, agent_preview: actionAgentPreview, agent_test: actionAgentTest, agent_sim_sellers: (ctx) => actionAgentSimSellers(ctx), agent_builder: actionAgentBuilder,  ...revenueIntelActions({ sb, HttpError, parse, aiFail, logTimeline }),
  ...waDispatchActions({ sb, HttpError, parse, loadDeal, canonicalLeadId, ownerScope, pipelinesWithStages, supabaseUrl: SUPABASE_URL, serviceKey: SERVICE_KEY }),
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("Método não permitido.", 405);
  try {
    const body = await req.json().catch(() => null);
    const action = String(body?.action ?? "");
    // Fila automática do Revenue Intelligence: só a rotina do sistema, com a chave de serviço (nunca um login).
    const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const ctx = (action === "ri_auto_run" || action === "ri_backfill") && bearer && bearer === SERVICE_KEY ? (RI_SYSTEM_CTX as unknown as Ctx) : await resolveCtx(req);
    if (!ctx) return fail("Acesso restrito à equipe Smart Dent. Entre com o seu login.", 401);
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
