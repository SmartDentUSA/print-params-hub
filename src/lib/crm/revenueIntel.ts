// Revenue Intelligence do CRM — formatos devolvidos por `crm-actions` (ações `ri_*`) e rótulos de tela.
export type RiMeeting = {
  id: string; source: "upload" | "historico" | "meet"; title: string; happened_at: string | null; lead_id: string | null; deal_id: string | null;
  team_member_id: string | null; seller_name: string | null; client_name: string | null; link_status: "pendente" | "sugerido" | "confirmado";
  status: "importada" | "analisando" | "analisada" | "erro"; lead_score: number | null; seller_score: number | null; interest: string | null; analyzed_at: string | null; error: string | null; created_at: string;
};
export type RiAnalysis = {
  resumo: string; tipo_reuniao: string; cliente_nome: string; vendedor_nome: string;
  lead: { score: number; temperatura: "quente" | "morno" | "frio"; criterios: Record<string, number>; sinais_compra: string[]; riscos: string[]; estagio_decisao: string; justificativa: string };
  portfolio: { cobertura: Array<{ categoria: string; citou: boolean; produtos: string[]; evidencia: string }>; produtos_interesse: string[]; cross_sell: Array<{ produto: string; motivo: string; prioridade: "alta" | "media" | "baixa" }> };
  vendedor: {
    score: number; tecnica: { score: number; acertos: string[]; erros: Array<{ afirmacao: string; correcao: string; fonte: string }> };
    comportamento: { score: number; fala_pct: number; escuta: number; descoberta: number; objecoes: number; fechamento: number; pontos_fortes: string[]; melhorias: string[] };
  };
  objecoes: Array<{ categoria: string; fala: string; tratada: "sim" | "parcial" | "nao"; resposta_vendedor: string; resposta_sugerida: string }>;
  follow_up: Array<{ acao: string; quando: string; canal: string; mensagem: string }>;
  proximo_passo: string;
};
export type RiMeetingFull = RiMeeting & {
  transcript: string; analysis: RiAnalysis | null; rag_sources: { consultas: string[]; fontes: Array<{ title: string; type: string; query: string }> } | null;
  lead: { id: string; nome: string | null; email: string | null; cidade: string | null; uf: string | null } | null;
  deal: { id: string; deal_title: string | null; pipeline_id: number | null; pipeline_name: string | null; stage_name: string | null; status: string | null } | null;
};
export type RiOverview = {
  me: { is_admin: boolean; name: string };
  counts: { total: number; analisadas: number; pendentes: number; erros: number; sem_vinculo: number };
  dashboard: {
    total: number; analisadas: number; lead_score_medio: number | null; vendedor_score_medio: number | null; temperaturas: Record<string, number>;
    vendedores: Array<{ nome: string; reunioes: number; score: number | null; tecnica: number | null; comportamento: number | null; lead_score: number | null }>;
    objecoes: Array<{ categoria: string; total: number; tratadas: number; parciais: number; taxa_tratamento: number }>;
    cross_sell: Array<{ produto: string; n: number; alta: number }>;
    cobertura: Array<{ categoria: string; reunioes: number; pct: number }>;
    follow_ups: Array<{ meeting_id: string; title: string; cliente: string; vendedor: string; acao: string; quando: string; canal: string }>;
  };
  sellers: Array<{ id: string; nome: string }>;
};
export type RiLeadHit = { id: string; nome: string | null; email: string | null; cidade: string | null; uf: string | null; deals: Array<{ id: string; deal_title: string | null; pipeline_name: string | null; stage_name: string | null; status: string | null; owner_name: string | null }> };

export const RI_SOURCE: Record<string, string> = { upload: "Importada", historico: "Histórico", meet: "Google Meet" };
export const RI_STATUS: Record<string, string> = { importada: "Aguardando análise", analisando: "Analisando…", analisada: "Analisada", erro: "Erro na análise" };
export const RI_LINK: Record<string, string> = { pendente: "Sem vínculo", sugerido: "Vínculo sugerido", confirmado: "Vinculada" };
export const RI_CRITERIA: Record<string, string> = { aderencia: "Aderência à solução", necessidade: "Necessidade", autoridade: "Poder de decisão", orcamento: "Orçamento", prazo: "Prazo de compra", engajamento: "Engajamento" };
export const RI_OBJECTION: Record<string, string> = { preco: "Preço", prazo: "Prazo", confianca: "Confiança", tecnica: "Técnica", concorrencia: "Concorrência", necessidade: "Necessidade", decisor: "Decisor", outro: "Outra" };
export const RI_TEMP: Record<string, string> = { quente: "Quente", morno: "Morno", frio: "Frio" };
export const RI_CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", email: "E-mail", ligacao: "Ligação", reuniao: "Reunião", outro: "Outro" };
export const RI_TREATED: Record<string, string> = { sim: "Tratada", parcial: "Tratada em parte", nao: "Não tratada" };

/** Texto de um arquivo de legenda (.vtt/.srt) sem numeração nem marcas de tempo; texto comum passa igual. */
export function cleanTranscriptFile(raw: string): string {
  return raw.replace(/\r\n/g, "\n").split("\n")
    .filter((l) => !/^WEBVTT/.test(l) && !/^\d+$/.test(l.trim()) && !/^\d{1,2}:\d{2}(:\d{2})?[.,]\d{3}\s+-->/.test(l.trim()))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
