// Regras puras do resumo do histórico do lead (sem dependências externas, para teste).
export const LEAD_SUMMARY_MODEL = "openai/gpt-6-astra" as const;
export const LEAD_SUMMARY_COOLDOWN_MS = 60_000;
const NOISE = /snapshot|sync|backfill|merge|enrich|score|recalc|cognitive|audit/i;
export const LEAD_COLS = "id, nome, email, telefone_normalized, cidade, uf, especialidade, area_atuacao, empresa_nome, produto_interesse, produto_interesse_auto, lead_status, real_status, status_atual_lead_crm, proprietario_lead_crm, ultima_etapa_comercial, origem_primeiro_contato, form_name, tags_crm, ltv_total, total_deals_all, equip_scanner, equip_scanner_idade_meses, equip_scanner_bancada, equip_impressora, equip_impressora_idade_meses, equip_cad, equip_fresadora, equip_pos_impressao, equip_upgrade_signal, equip_upgrade_produto, astron_courses_total, astron_courses_completed, astron_last_login_at, created_at";

export type LeadSummary = { resumo: string; pontos: string[]; instrucoes: string[]; alertas: string[] };
type Rows = Record<string, unknown>[];

export const LEAD_SUMMARY_SCHEMA = {
  type: "object", additionalProperties: false, required: ["resumo", "pontos", "instrucoes", "alertas"],
  properties: {
    resumo: { type: "string" },
    pontos: { type: "array", items: { type: "string" } },
    instrucoes: { type: "array", items: { type: "string" } },
    alertas: { type: "array", items: { type: "string" } },
  },
} as const;

export const LEAD_SUMMARY_INSTRUCTIONS = [
  "Você orienta os vendedores da Smart Dent (odontologia digital: resinas 3D, scanners intraorais, impressoras 3D, CAD).",
  "Com os dados em JSON, escreva em português do Brasil um resumo breve do histórico DESTA PESSOA para o vendedor ler em 30 segundos antes do contato.",
  "O assunto é a pessoa e toda a relação dela com a Smart Dent (todos os negócios, compras, cursos, suporte e interações), não um negócio específico.",
  "Use somente os dados fornecidos. Nunca invente pessoas, produtos, valores, datas ou conversas; o que não constar fica de fora.",
  "Pessoa e empresa são distintas: não atribua à pessoa compras de outra empresa sem evidência.",
  "Valores em reais só quando vierem dos negócios ou notas fiscais; não sugira preços nem descontos.",
  "resumo: 2 a 3 frases curtas dizendo quem é, de onde veio e em que momento está com a Smart Dent.",
  "pontos: até 5 fatos do histórico que importam para a venda (compras, equipamentos que tem, interesses, negócios anteriores com vendedor e desfecho), com data dd/mm/aaaa quando houver.",
  "instrucoes: 3 a 4 instruções diretas ao vendedor sobre como conduzir o próximo contato, no imperativo, coerentes com o histórico.",
  "alertas: riscos e cuidados (negócio perdido antes e o motivo, outro vendedor já atendeu, chamado de suporte aberto, muito tempo sem contato); lista vazia se não houver.",
  "Cada item com até 25 palavras. Sem links, sem markdown, sem as palavras 'lead' ou 'JSON'.",
].join("\n");

/** Tudo o que a IA lê: sempre o lead inteiro, nunca filtrado pelo negócio aberto. */
export function leadSummaryContext(input: { lead: Record<string, unknown>; deals: Rows; invoices: Rows; tickets: Rows; timeline: Rows; today: string }) {
  const timeline = input.timeline.filter((a) => !NOISE.test(String(a.event_type ?? ""))).slice(0, 80);
  return {
    context: { hoje: input.today, pessoa: input.lead, negocios: input.deals, notas_fiscais: input.invoices, chamados_suporte: input.tickets, linha_do_tempo: timeline },
    sources: { negocios: input.deals.length, notas_fiscais: input.invoices.length, chamados: input.tickets.length, eventos: timeline.length },
  };
}

const clean = (list: unknown, max: number) => (Array.isArray(list) ? list : []).map((s) => String(s ?? "").trim()).filter(Boolean).slice(0, max);
export function normalizeLeadSummary(raw: unknown): LeadSummary | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const resumo = String(r.resumo ?? "").trim();
  if (!resumo) return null;
  return { resumo, pontos: clean(r.pontos, 5), instrucoes: clean(r.instrucoes, 4), alertas: clean(r.alertas, 4) };
}

