/** Tipos e regras de tela dos agentes do CRM. O servidor (`crm-actions/agents.ts`) é a fonte dos padrões e do prompt. */
export const AGENT_TOOL_KEYS = ["update_status", "add_tag", "remove_tag", "update_contact", "stop_ai"] as const;
export type AgentToolKey = typeof AGENT_TOOL_KEYS[number];
export const AGENT_TOOL_HELP: Record<AgentToolKey, string> = {
  update_status: "Troca o status do contato automaticamente quando um gatilho configurado é detectado na conversa.",
  add_tag: "Adiciona uma tag ao contato automaticamente quando um gatilho configurado é detectado na conversa.",
  remove_tag: "Remove uma tag do contato automaticamente quando um gatilho configurado é detectado na conversa.",
  update_contact: "Atualiza campos do contato (nome, e-mail, telefone, empresa) automaticamente quando um gatilho configurado é detectado na conversa.",
  stop_ai: "Para a IA neste contato quando um gatilho configurado é detectado.",
};
export const WEEK_DAY_LABELS = ["Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado", "Domingo"];

export type AgentDay = { enabled: boolean; from: string; to: string };
export type AgentSchedule = { enabled: boolean; timezone: string; days: AgentDay[] };
export type AgentTool = {
  enabled: boolean;
  triggers: { when: string; action: string }[];
  examples: { contact: string; action: string }[];
  stop_mode?: "handoff" | "pause";
  stop_keywords?: string[];
};
export type PlaybookStep = {
  id: string; type: "ask" | "say" | "action" | "end"; text?: string | null; expect?: "free" | "choice" | null;
  options?: { value: string; label: string; next: string }[] | null; action?: string | null; resource?: string | null; delay_seconds?: number | null; next?: string | null;
};
/** Fluxo por intenção ("quando o contato pedir X, faça A; se escolher B, faça C"), montado pelo Construtor. */
export type AgentPlaybook = { id: string; name: string; trigger: { intent: string; examples: string[] }; qualification_fields: string[]; steps: PlaybookStep[] };
export type AgentResources = {
  coupons: { key: string; code: string; valid_until: string | null; label: string; discount_type?: "percentage" | "fixed"; discount_value?: number; valid_from?: string | null; verified?: boolean; scope?: "insumos" }[];
  store_links: { key: string; product_slug: string; url: string }[];
  wa_groups: { key: string; product_slug: string; invite_link: string | null }[];
};
export const emptyResources = (): AgentResources => ({ coupons: [], store_links: [], wa_groups: [] });
export const PLAYBOOK_ACTION_LABELS: Record<string, string> = {
  create_lead: "Cria o lead no CRM", send_seller_contact: "Passa o contato do vendedor", send_group_link: "Envia o link do grupo", send_store_link: "Envia o link da loja",
  send_coupon: "Envia o cupom", set_status: "Muda o status (ainda não executado)", add_tag: "Adiciona tag (ainda não executado)", handoff: "Passa para o time",
};
export type AgentFollowupStep = { wait_value: number; wait_unit: "minutes" | "hours"; prompt: string };
export type AgentDraft = {
  id?: string | null;
  name: string; assistant_name: string; personality: string; welcome_message: string;
  company_name: string; company_description: string; instructions: string;
  is_active: boolean; is_default: boolean;
  /** Instâncias de WhatsApp (membros da equipe) em que o agente é usado. */
  instance_ids: string[];
  /** Origem CRM: identifica no CRM os leads qualificados por este agente. */
  conversion_origin: string;
  settings: { temperature: number; debounce_seconds: number; wait_cadence: boolean; segment_limit: number; segment_min: number; history_max: number; hours: AgentSchedule; playbooks?: AgentPlaybook[]; resources?: AgentResources; adaptive?: { enabled: boolean; playbook?: boolean }; scheduling?: { enabled: boolean; blocked_dates: string[] } };
  tools: Record<AgentToolKey, AgentTool>;
  followup: { enabled: boolean; statuses: string[]; mark_no_result: boolean; schedule: AgentSchedule; steps: AgentFollowupStep[] };
};
export type CrmAgent = AgentDraft & { id: string; updated_at: string; created_by_name: string | null };
export type AgentInstance = { id: string; owner: string; instance: string; phone: string | null; connected: boolean; used_by: { id: string; name: string } | null };
export type CrmAgentList = {
  agents: CrmAgent[]; instances?: AgentInstance[]; defaults: AgentDraft; tool_labels: Record<AgentToolKey, string>; followup_statuses: string[]; timezones: string[];
};
export const BUILDER_FIELD_LABELS = {
  name: "Nome no sistema", assistant_name: "Nome do assistente", company_name: "Empresa", company_description: "Descrição da empresa",
  personality: "Personalidade", welcome_message: "Mensagem de boas-vindas", instructions: "Instruções", conversion_origin: "Origem CRM",
  settings: "Configurações e horário", tools: "Ferramentas", followup: "Follow-up", resources: "Cupons, links e grupos", playbooks: "Fluxos",
} as const;
export type BuilderField = keyof typeof BUILDER_FIELD_LABELS;
/** Proposta do Construtor: textos, ou a parte inteira (configurações, ferramentas, follow-up, recursos, fluxos). */
export type BuilderChanges = Partial<Record<BuilderField, unknown>>;
export type BuilderPreviews = Partial<Record<BuilderField, string>>;
export const BUILDER_QUOTA = 40;

const text = (v: unknown) => (typeof v === "string" ? v : "");
/** Abre um agente salvo completando o que faltar com os padrões, para agentes antigos continuarem abrindo. */
export function toDraft(saved: Partial<AgentDraft> | null, defaults: AgentDraft): AgentDraft {
  const d: AgentDraft = JSON.parse(JSON.stringify(defaults));
  if (!saved) return d;
  const tools = { ...d.tools };
  for (const k of AGENT_TOOL_KEYS) tools[k] = { ...d.tools[k], ...(saved.tools?.[k] ?? {}) };
  return {
    ...d, id: saved.id ?? null,
    name: text(saved.name), assistant_name: text(saved.assistant_name), personality: text(saved.personality), welcome_message: text(saved.welcome_message),
    company_name: text(saved.company_name), company_description: text(saved.company_description), instructions: text(saved.instructions),
    is_active: !!saved.is_active, is_default: !!saved.is_default,
    instance_ids: Array.isArray(saved.instance_ids) ? saved.instance_ids : [],
    conversion_origin: text(saved.conversion_origin),
    settings: { ...d.settings, ...(saved.settings ?? {}), hours: { ...d.settings.hours, ...(saved.settings?.hours ?? {}) } },
    tools,
    followup: { ...d.followup, ...(saved.followup ?? {}), schedule: { ...d.followup.schedule, ...(saved.followup?.schedule ?? {}) } },
  };
}

/** "Copiar de seg": os outros dias abertos recebem o horário de segunda. */
export function copyMonday(s: AgentSchedule): AgentSchedule {
  const [mon] = s.days;
  return { ...s, days: s.days.map((d, i) => (i === 0 || !d.enabled ? d : { ...d, from: mon.from, to: mon.to })) };
}

const badDays = (s: AgentSchedule) => s.days.some((d) => d.enabled && d.from >= d.to);
/** O que impede salvar, na mesma regra do servidor. */
export function agentProblems(a: AgentDraft): string[] {
  const out: string[] = [];
  if (!a.name.trim()) out.push("Informe o nome do assistente no sistema (aba Perfil).");
  if (!a.assistant_name.trim()) out.push("Informe o nome do assistente (aba Perfil).");
  if (badDays(a.settings.hours)) out.push("Horário de atendimento: o início deve ser antes do fim.");
  if (badDays(a.followup.schedule)) out.push("Horários de follow-up: o início deve ser antes do fim.");
  if (a.followup.steps.some((s) => !s.prompt.trim() || !(s.wait_value >= 1))) out.push("Follow-up: cada etapa precisa de tempo de espera e mensagem.");
  for (const k of AGENT_TOOL_KEYS) {
    const t = a.tools[k];
    if (t.triggers.some((g) => !g.when.trim()) || t.examples.some((e) => !e.contact.trim())) { out.push("Ferramentas: há gatilho ou exemplo em branco."); break; }
  }
  return out;
}

/** Aplica as mudanças aceitas: configurações preservam fluxos e recursos; fluxos e recursos ficam dentro das configurações. */
export function applyChanges(a: AgentDraft, changes: BuilderChanges): AgentDraft {
  const { settings, playbooks, resources, ...rest } = changes as Record<string, unknown>;
  const next = { ...a, ...(rest as Partial<AgentDraft>) };
  next.settings = { ...a.settings, ...((settings as Partial<AgentDraft["settings"]>) ?? {}) };
  if (playbooks) next.settings.playbooks = playbooks as AgentPlaybook[];
  if (resources) next.settings.resources = resources as AgentResources;
  return next;
}

/** Marca ou desmarca uma instância no agente. */
export const toggleInstance = (ids: string[], id: string, on: boolean): string[] => (on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id));

/** Resposta do Dashboard Agentes (`agent_dashboard`). Contagens por tipo de acontecimento em `totals`/`previous`. */
export type AgentEventKind = "opened" | "lead_created" | "handoff" | "human_reply" | "meeting_scheduled" | "link_ecommerce" | "link_knowledge" | "coupon_sent" | "resolved_ai" | "resolved_human" | "reopened";
export type AgentRank = { label: string; count: number };
export type AgentDashboard = {
  totals: Partial<Record<AgentEventKind, number>>; previous: Partial<Record<AgentEventKind, number>>;
  outside_hours: number; first_human_seconds: number | null; resolution_seconds: number | null; queue_count: number;
  waiting: { conversation_id: string; name: string | null; reason: string | null; since: string }[];
  reasons: AgentRank[]; channels: AgentRank[]; people: AgentRank[];
  origins: { label: string; leads: number; handoffs: number; meetings: number }[];
  heatmap: { dow: number; hour: number; count: number }[];
  series: { bucket: string; opened: number; resolved: number; reopened: number }[];
};
export type AgentDashboardResponse = {
  agents: { id: string; name: string; conversion_origin: string | null; is_active: boolean }[];
  agent_id: string | null; period: string; range: { from: string; to: string; bucket: "day" | "week" | "month" }; dashboard: AgentDashboard;
  /** Encaminhamentos do período que ficaram sem vendedor definido. */
  pending_handoffs?: { conversation_id: string | null; contact_name: string | null; reason: string | null; created_at: string }[];
};
/** Duração média em texto curto; sem dados quando não há o que medir. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "Sem dados";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  const h = Math.floor(seconds / 3600), m = Math.round((seconds % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}
/** Parte dos atendimentos resolvidos que a IA encerrou sem passar por pessoa; null sem resolvidos. */
export function aiResolvedShare(t: Partial<Record<AgentEventKind, number>>): number | null {
  const ai = Number(t.resolved_ai ?? 0), total = ai + Number(t.resolved_human ?? 0);
  return total ? (ai / total) * 100 : null;
}

/** Agendamento simulado no chat de teste: estado guardado só na tela. */
export type SchedSimOption = { n: number; start: string; end: string; rule: string };
export type SchedSim = { seller_id?: string | null; now?: string | null; offer?: { seller_id: string; seller_name: string; product: string | null; options: SchedSimOption[] } | null };
export type SchedTraceStep = { label: string; detail: string; ok: boolean };
/** Data bloqueada válida e ainda não listada (AAAA-MM-DD), em ordem. */
export function addBlockedDate(list: string[], date: string): string[] {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !list.includes(date) ? [...list, date].sort() : list;
}
