import { supabase } from "@/integrations/supabase/client";

export class CrmError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

/** Toda leitura e escrita do CRM passa pela função `crm-actions`, que confere a posse do negócio. */
export async function crmCall<T = Record<string, unknown>>(action: string, data?: Record<string, unknown>): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new CrmError("Sua sessão expirou. Entre novamente.", 401);
  const send = (token: string) => fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/crm-actions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action, data: data ?? {} }),
  });
  let res = await send(session.access_token);
  if (res.status === 401) {
    // Login recusado: renova a sessão uma vez antes de desistir (token vencido ou revogado no intervalo).
    const { data: fresh } = await supabase.auth.refreshSession();
    if (fresh?.session?.access_token) res = await send(fresh.session.access_token);
  }
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new CrmError(out?.error ?? "Não foi possível concluir a ação.", res.status);
  return out as T;
}

export type CrmStage = {
  id: string; piperun_stage_id: number; piperun_name: string; display_name: string;
  position: number; color: string | null; allow_win: boolean; allow_lose: boolean;
};
export type CrmPipeline = { id: string; piperun_pipeline_id: number; piperun_name: string; display_name: string };
export type CrmNextActivity = { id: string; kind: ActivityKind; title: string; due_at: string | null };
export type CrmCard = {
  id: string; piperun_deal_id: string | null; value: number | null; owner_id: number | null; owner_name: string | null; owner_photo?: string | null; lead_photo?: string | null;
  cs?: { treinamento_aplicavel?: boolean; treinamento: { status: string; date: string | null } | null; nps: { score: number | null; date: string | null } | null };
  stage_id: string | null; stage_name: string | null; created_at: string | null; last_at: string | null;
  lead_id: string | null; nome: string; telefone: string | null; email: string | null; produto: string | null; empresa: string | null;
  next_activity: CrmNextActivity | null; open_activities: number;
  origem_lead?: string | null; area_atuacao?: string | null; especialidade?: string | null;
  tem_scanner?: string | boolean | null; tem_impressora?: string | boolean | null;
  equipamentos?: { tipo: string; modelo: string | null; serie: string | null }[];
  scanner_marca?: string | null; equip_scanner?: string | null;
  impressora_modelo?: string | null; equip_impressora?: string | null;
  lead_status?: string | null; omie_ultima_compra?: string | null; ltv_total?: number | null;
};
export type CrmBoardResponse = {
  me: { name: string; is_admin: boolean; team_member_id: string | null };
  pipeline: CrmPipeline; pipelines?: CrmPipeline[]; stages: CrmStage[]; sellers: Array<{ id: string; nome: string }>; owner: string;
  board: { total_count: number; total_value: number; client_dots?: Record<"nao_cliente" | "verde" | "amarelo" | "vermelho", number> | null; stages: Array<{ stage_id: string | null; count: number; value: number }>; cards: CrmCard[] };
};

export const ACTIVITY_KINDS = ["ligacao", "reuniao", "follow_up", "tarefa"] as const;
export type ActivityKind = typeof ACTIVITY_KINDS[number];
export const ACTIVITY_LABEL: Record<ActivityKind, string> = { ligacao: "Ligação", reuniao: "Reunião", follow_up: "Follow-up", tarefa: "Tarefa" };

export type CrmActivity = {
  id: string; deal_id: string; kind: ActivityKind; title: string; due_at: string | null; done_at: string | null; cancelled_at?: string | null;
  meeting_url: string | null; assigned_name: string | null; created_by_name: string | null; created_at: string;
};
export type CrmNote = { id: string; body: string; created_by_name: string | null; created_at: string; piperun_synced: boolean; audio?: CrmMedia | null };
export type CrmFile = { id: string; file_name: string; mime_type: string | null; size_bytes: number | null; created_by_name: string | null; created_at: string; storage_path: string };
export type CrmEvent = { id: string; event_type: string; event_timestamp: string; event_data: Record<string, any> | null };

export type CrmMedia = {
  id: string; media_type: "audio" | "image"; direction: "inbound" | "outbound" | "note" | null; sender_name: string | null; instance_name: string | null;
  message_at: string; duration_seconds: number | null; transcript: string | null; status: "stored" | "expired"; expires_at: string;
};

export type CrmDealDetail = {
  deal: {
    id: string; piperun_deal_id: string | null; lead_id: string | null; pipeline_id: number; pipeline_name: string | null;
    stage_name: string | null; crm_stage_id: string | null; status: string; value: number | null; product: string | null;
    owner_id: number | null; owner_name: string | null; origin_name: string | null; piperun_origin_name: string | null;
    deal_title: string | null; piperun_created_at: string | null; created_at: string | null; closed_at: string | null;
    loss_reason: string | null; loss_comment: string | null; contract_entity: ContractEntity;
  };
  contract: Record<ContractEntity, CrmParty>; proposals: CrmProposal[];
  lead: Record<string, any> | null; person: Record<string, any> | null; company: Record<string, any> | null;
  activities: CrmActivity[]; notes: CrmNote[]; files: CrmFile[]; events: CrmEvent[]; media?: CrmMedia[];
  pipeline: CrmPipeline | null; stages: CrmStage[]; pipelines?: Array<CrmPipeline & { stages: CrmStage[] }>; can_edit_owner: boolean; can_reopen?: boolean;
};

export type ContractEntity = "pf" | "pj";
export const ENTITY_LABEL: Record<ContractEntity, string> = { pf: "Pessoa física", pj: "Pessoa jurídica" };
export type CrmParty = {
  entity: ContractEntity; name: string | null; document: string | null; missing: string[];
  trade_name: string | null; state_registration: string | null; contact_name: string | null; email: string | null; phone: string | null;
  address: { street: string | null; number: string | null; complement: string | null; district: string | null; postal_code: string | null; city: string | null; state: string | null };
};
export type CrmProposalItem = { name: string; sku: string | null; group: string | null; quantity: number; list_price: number; unit_price: number; total: number };
export type ProposalStatus = "emitida" | "enviada" | "visualizada" | "assinada" | "alteracao_solicitada" | "recusada" | "cancelada";
export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = { emitida: "Emitida", enviada: "Enviada ao cliente", visualizada: "Aberta pelo cliente", assinada: "Aceita pelo cliente", alteracao_solicitada: "Alteração solicitada", recusada: "Recusada pelo cliente", cancelada: "Cancelada" };
export type CrmPaymentTerms = {
  ps?: { method?: string | null; entry_date?: string | null; entry_pct?: number | null; discount_pct?: number | null; installments?: number | null; first_term_days?: number | null; interval_days?: number | null; due_day?: number | null };
  mrr?: { method?: string | null; first_date?: string | null; due_day?: number | null; comment?: string | null };
  carrier?: string | null;
};
export type CrmPaymentMethod = { name: string; installments?: number; first_term_days?: number; interval_days?: number };
/** Frases prontas das condições de pagamento, usadas na aba Propostas e no PDF. */
export function paymentTermsLines(p: Pick<CrmProposal, "payment_terms" | "payment_method" | "installments">): { ps: string | null; mrr: string | null; carrier: string | null } {
  const br = (v?: string | null) => (v ? v.split("-").reverse().join("/") : null);
  const ps = p.payment_terms?.ps ?? {}, mrr = p.payment_terms?.mrr ?? {};
  const n = ps.installments ?? p.installments;
  const psParts = [
    ps.method ?? p.payment_method, n ? `${n}x` : null,
    ps.entry_pct ? `entrada de ${ps.entry_pct}%${ps.entry_date ? ` em ${br(ps.entry_date)}` : ""}` : ps.entry_date ? `entrada em ${br(ps.entry_date)}` : null,
    ps.discount_pct ? `desconto de ${ps.discount_pct}%` : null,
    ps.first_term_days != null ? `1ª parcela em ${ps.first_term_days} dias` : null,
    ps.interval_days != null ? `intervalo de ${ps.interval_days} dias` : null,
    ps.due_day ? `vencimento dia ${ps.due_day}` : null,
  ].filter(Boolean);
  const mrrParts = [mrr.method, mrr.first_date ? `1ª parcela em ${br(mrr.first_date)}` : null, mrr.due_day ? `vencimento dia ${mrr.due_day}` : null, mrr.comment].filter(Boolean);
  return { ps: psParts.join(" · ") || null, mrr: mrrParts.join(" · ") || null, carrier: p.payment_terms?.carrier ?? null };
}
export type CrmProposal = {
  id: string; updated_at?: string; price_table_id?: string | null; number: string; status: ProposalStatus; contract_entity: ContractEntity; party: CrmParty; items: CrmProposalItem[];
  totals: { list_total: number; discount: number; payment_discount?: number; subtotal: number; freight: number; total: number };
  payment_terms?: CrmPaymentTerms | null;
  payment_method: string | null; installments: number | null; freight_type: string | null; valid_until: string | null; notes: string | null;
  price_table_name: string | null; file_id: string | null; created_by_name: string | null; created_at: string;
  intro_text?: string | null; terms_text?: string | null; template_name?: string | null;
  /** Link público que o cliente abre para aceitar, pedir alteração ou recusar. */
  link?: string | null; sent_at?: string | null; first_opened_at?: string | null; last_opened_at?: string | null; open_count?: number;
  responded_at?: string | null; response_note?: string | null; accepted_name?: string | null; accepted_ip?: string | null; accepted_text_hash?: string | null;
};
export type CrmProduct = { key: string; name: string; sku: string | null; category: string; group: string | null; list_price: number; unit_price: number; default_qty: number; product?: string; variation?: string | null; price_source?: string | null };
export type CrmProposalCatalog = { table: { id: string; name: string; valid_until: string | null } | null; source: string; sources?: { label: string; count: number }[]; payment_methods_ps?: CrmPaymentMethod[]; payment_methods_mrr?: CrmPaymentMethod[]; carriers?: string[]; currency: string; products: CrmProduct[] };
/** Pessoa da equipe na tela Vendedores do CRM. */
export type CrmSellerAccess = { id: string; name: string; role: string | null; enabled: boolean; has_owner_code: boolean; open_deals: number; email: string | null; phone_end: string | null };
export type CrmSeller = { name: string; email: string | null; phone: string | null };

export type CrmMessage = {
  id: string; created_at: string; message_text: string | null; media_url: string | null; media_type: string | null;
  direction: string | null; sender_name: string | null; instance_name: string | null;
};

export const CRM_FILES_BUCKET = "crm-deal-files";

// ── Dashboard ──
export const DASHBOARD_PERIODS = { month: "Este mês", last_month: "Mês passado", "7": "Últimos 7 dias", "30": "Últimos 30 dias", "90": "Últimos 90 dias", year: "Este ano" } as const;
export type DashboardPeriod = keyof typeof DASHBOARD_PERIODS;
type CountValue = { count: number; value: number };
export type CrmKindMetric = { won: number; lost: number; revenue: number };
export type CrmDashboard = {
  period: { kind_metrics?: { equipment: CrmKindMetric; supplies: CrmKindMetric; other: CrmKindMetric }; won: CountValue; lost: CountValue; created: { count: number }; cycle_days: number | null; cycle_kinds?: { equipment: { days: number | null; count: number }; supplies: { days: number | null; count: number }; other: number } };
  previous: { won: CountValue; lost: CountValue; created: { count: number } };
  open: { count: number; value: number; stages: Array<{ stage_id: string | null; count: number; value: number; avg_days: number | null }> };
  series: Array<{ bucket: string; revenue: number; won: number; created: number }>;
  loss_reasons: Array<{ reason: string; count: number; value: number }>;
  origins: Array<{ origin: string; count: number }>;
  sellers: Array<{ name: string; won: number; revenue: number; lost: number; created: number }>;
  activities: { overdue: number; today: number; done: number; meetings_scheduled?: number; meetings_done?: number; meetings_deals?: number; meetings_won?: number };
  proposals: CountValue;
  inactive_sellers?: { sellers: number; lost: number; lost_value: number; won: number; revenue: number; created: number };
};
export type CrmDashboardResponse = Pick<CrmBoardResponse, "me" | "pipeline" | "pipelines" | "stages" | "sellers" | "owner"> & {
  period: DashboardPeriod; range: { from: string; to: string; prevFrom: string; bucket: "day" | "week" | "month" }; dashboard: CrmDashboard;
};

// ── Templates de propostas ──
export type CrmProposalTemplate = {
  id: string; name: string; description: string | null; is_active: boolean; items: import("./templates").TemplateItem[];
  payment_terms: CrmPaymentTerms | null; freight_type: string | null; freight_value: number; valid_days: number | null;
  intro_text: string | null; terms_text: string | null; notes: string | null; created_by_name: string | null; updated_at: string;
};
export type CrmTemplateList = { templates: CrmProposalTemplate[]; can_edit: boolean };
