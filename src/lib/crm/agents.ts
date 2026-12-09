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
export type AgentFollowupStep = { wait_value: number; wait_unit: "minutes" | "hours"; prompt: string };
export type AgentDraft = {
  id?: string | null;
  name: string; assistant_name: string; personality: string; welcome_message: string;
  company_name: string; company_description: string; instructions: string;
  is_active: boolean; is_default: boolean;
  /** Instâncias de WhatsApp (membros da equipe) em que o agente é usado. */
  instance_ids: string[];
  settings: { temperature: number; debounce_seconds: number; wait_cadence: boolean; segment_limit: number; segment_min: number; history_max: number; hours: AgentSchedule };
  tools: Record<AgentToolKey, AgentTool>;
  followup: { enabled: boolean; statuses: string[]; mark_no_result: boolean; schedule: AgentSchedule; steps: AgentFollowupStep[] };
};
export type CrmAgent = AgentDraft & { id: string; updated_at: string; created_by_name: string | null };
export type AgentInstance = { id: string; owner: string; instance: string; phone: string | null; connected: boolean; used_by: { id: string; name: string } | null };
export type CrmAgentList = {
  agents: CrmAgent[]; instances?: AgentInstance[]; defaults: AgentDraft; tool_labels: Record<AgentToolKey, string>; followup_statuses: string[]; timezones: string[];
};
export const BUILDER_FIELD_LABELS = {
  assistant_name: "Nome do assistente", personality: "Personalidade", welcome_message: "Mensagem de boas-vindas", instructions: "Instruções",
} as const;
export type BuilderField = keyof typeof BUILDER_FIELD_LABELS;
export type BuilderChanges = Partial<Record<BuilderField, string>>;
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

export const applyChanges = (a: AgentDraft, changes: BuilderChanges): AgentDraft => ({ ...a, ...changes });

/** Marca ou desmarca uma instância no agente. */
export const toggleInstance = (ids: string[], id: string, on: boolean): string[] => (on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id));
