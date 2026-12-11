// Revenue Intelligence do CRM — formatos devolvidos por `crm-actions` (ações `ri_*`) e utilitários de tela.
// Rótulos e regras vêm do servidor (`labels`); aqui ficam só os tipos e a leitura de arquivos.
export type RiOutcome = "ganho" | "perdido" | "aberto" | "sem_vinculo";
export type RiLabels = Record<string, Record<string, string>>;
export type RiBucket = { k: string; n: number; ids: string[]; ganhos: number; perdidos: number };
export type RiEvidence = { fala: string; interlocutor: string; timestamp: string; verificada: boolean };
export type RiRecord = {
  id: string; title: string; happened_at: string | null; cliente: string | null; vendedor: string | null; tipo: string | null; elegivel: boolean | null; status: "importada" | "analisando" | "analisada" | "erro";
  link_status: "pendente" | "sugerido" | "confirmado"; source: "upload" | "historico" | "meet"; chars: number; fragmento: boolean; engine_version: number; review_status: "pendente" | "aprovada" | "reprovada";
  classificacao: string | null; score: number | null; cobertura: number | null; seller_score: number | null; outcome: RiOutcome; deal_id: string | null; pipeline_id: number | null; lead_id: string | null; error: string | null; resumo: string | null; proximo_passo: string | null;
};
export type RiQuote = { texto: string; tipo: string; id: string; cliente: string };
export type RiSeller = {
  key: string; nome: string; reunioes: number; amostra_ok: boolean; score: number | null; fala_pct: number | null; ganhos: number; perdidos: number; taxa: number | null; abertos: number;
  competencias: Record<string, { media: number | null; n: number }>; forcas: string[]; gargalos: string[]; coaching: Array<{ tema: string; recomendacao: string; exemplo: string; id: string }>;
  evolucao: Array<{ mes: string; score: number | null; n: number }>; por_tipo: Array<{ tipo: string; score: number | null; n: number }>; ids: string[];
};
export type RiObjection = {
  sub: string; categoria: string; n: number; reunioes: number; incidencia_pct: number | null; resolvidas: number; parciais: number; abertas: number; taxa_resolucao: number | null; ganhos: number; perdidos: number; taxa: number | null;
  momentos: Record<string, number>; tipos: Record<string, number>; especificas: string[]; recomendacoes: string[];
  argumentos: Array<{ texto: string; situacao: string; outcome: RiOutcome; id: string }>; evidencias: Array<{ fala: string; interlocutor: string; timestamp: string; id: string; cliente: string }>; ids: string[];
  /** Clientes distintos com a objeção e relação com a qualificação do SDR (só nas análises que trazem esses campos). */
  clientes?: number; sdr?: Record<string, number>; intensidade?: Record<string, number>; produtos?: string[];
};
export type RiGroup = { n: number; score_medio: number | null; cobertura_media: number | null; objecoes_media: number | null; com_objecao_aberta: number; roi_discutido: number; sinais_compra_media: number | null };
export type RiOverview = {
  me: { is_admin: boolean; name: string }; labels: RiLabels; categorias: string[]; filtros?: { especialidades: string[]; ufs: string[]; origens: string[] }; sellers: Array<{ id: string; nome: string }>; registros: RiRecord[]; filtrados: string[];
  min_amostra: number; amostra_ok: boolean;
  processamento: { transcricoes: number; unicas: number; fragmentos: number; completas: number; analisadas: number; elegiveis: number; nao_comerciais: number; pendentes: number; erros: number; motor_anterior: number; vinculadas: number; cobertura_pct: number | null; por_tipo: RiBucket[]; evidencias: { total: number; verificadas: number } };
  qualidade: { liberado: boolean; comerciais_aprovadas: number; comerciais_necessarias: number; exclusao_aprovadas: number; exclusao_necessarias: number; vendedores: number; reprovadas: number; aguardando_revisao: number; pode_analisar: boolean };
  executiva: {
    qualificacao_sdr?: { n: number; ids: string[]; objecoes_antecipadas: number; objecoes_novas: number; perguntas: Array<{ texto: string; id: string }>; melhorias: Array<{ texto: string; id: string }> };
    apresentacoes: { n: number; ids: string[] }; conversao: { ganhos: number; perdidos: number; taxa: number | null; abertos: number; sem_vinculo: number; ids_ganhos: string[]; ids_perdidos: string[] };
    prioritarias: Array<{ id: string; cliente: string; vendedor: string; classificacao: string; score: number | null; proximo_passo: string; objecao_aberta: boolean; deal_id: string | null; pipeline_id: number | null }>;
    cross_sell: { oportunidades: number; fundamentadas: number; reunioes: number; ids: string[] }; barreiras: Array<{ sub: string; categoria: string; abertas: number; reunioes: number; ids: string[] }>;
    qualificacao: Array<{ k: string; n: number; ids: string[] }>; evolucao: Array<{ mes: string; reunioes: number; ganhos: number; perdidos: number; objecoes: number; qualificadas: number }>;
    recomendacoes: Array<{ titulo: string; texto: string; base: string; ids: string[] }>; receita_potencial: { total: number; n: number; ids: string[] };
  };
  compradores: {
    n: number; perfis: RiBucket[]; motivadores: RiBucket[]; dores_tipo: RiBucket[]; dores: RiQuote[]; aplicacoes: RiBucket[]; sinais_compra: RiQuote[]; sinais_risco: RiQuote[]; maturidade: RiBucket[]; equipamentos: RiBucket[];
    dimensoes_desconhecidas: Array<{ dimensao: string; n: number }>; comparacao: { ganhos: RiGroup; perdidos: RiGroup }; conversao_interesse: RiBucket[]; conversao_perfil: RiBucket[];
  };
  vendedores: RiSeller[];
  objecoes: { total: number; reunioes_com: number; n_reunioes: number; pareto: RiObjection[]; evolucao: Array<{ mes: string; total: number }>; heat: Record<string, Record<string, number>> };
  portfolio: {
    matriz: { aplicacoes: string[]; categorias: string[]; cells: Record<string, { elegiveis: number; explorados: number; ids: string[] }> };
    cobertura: Array<{ categoria: string; elegiveis: number; explorados: number; pct: number | null; ids: string[] }>; por_vendedor: Array<{ nome: string; cats: Record<string, { elegiveis: number; explorados: number }> }>;
    cross_sell: Array<{ produto: string; categoria: string; n: number; fundamentadas: number; base_instalada: number; ja_no_crm: number; ids: string[] }>;
    solicitados: Array<{ produto: string; categoria: string; n: number; ids: string[] }>; menos_explorados: Array<{ produto: string; categoria: string; elegiveis: number; explorados: number; ids: string[] }>;
    base_instalada: Array<{ produto: string; categoria: string; n: number; ids: string[] }>;
    tecnica: { afirmacoes: Record<string, number>; conflitos: Array<{ afirmacao: string; justificativa: string; fonte: string; id: string; vendedor: string }>; lacunas: Array<{ texto: string; id: string }> };
  };
  concorrencia: {
    marcas: Array<RiBucket & { produtos: string[]; cenarios: Record<string, number>; espontaneas: number; motivos: string[]; comparacoes: Array<{ texto: string; id: string }> }>;
    instalados: RiBucket[]; negociacao: Array<{ marca: string; produto: string; cliente: string; vendedor: string; id: string }>; objecoes_competitivas: { n: number; ids: string[] }; perdas: RiBucket[]; cenarios: RiBucket[];
  };
};
type Txt = { texto: string; evidencia: RiEvidence };
export type RiAnalysis = {
  versao: number; tipo: string; tipo_confianca: number | null; tipo_justificativa: string; elegivel: boolean; resumo: string; cliente_nome: string; vendedor_nome: string; participantes: Array<{ nome: string; papel: string }>;
  interesse_original: string; interesse_ampliado: string[]; evidencias: { total: number; verificadas: number };
  comprador: null | {
    perfil: { estilo: string; descricao: string }; contexto: string; estrutura: string; maturidade: string; maturidade_evidencia: string; equipamentos: Array<{ tipo: string; marca: string; modelo: string; concorrente: boolean }>;
    aplicacoes: Array<{ aplicacao: string; descricao: string; realiza_hoje: boolean; volume: string; evidencia: RiEvidence }>; custos: Array<{ item: string; valor: string; evidencia: RiEvidence }>;
    dores: Array<Txt & { tipo: string }>; motivadores: Array<{ motivador: string; texto: string }>; barreiras: string[]; decisores: Array<{ nome: string; papel: string }>; sinais_compra: Txt[]; sinais_risco: Txt[];
  };
  lead: null | { score: number | null; score_parcial: number | null; cobertura: number; classificacao: string; dimensoes: Array<{ dimensao: string; conhecida: boolean; nota: number | null; criterios: string; evidencias: RiEvidence[]; desconhecido: string[] }> };
  objecoes: Array<{ categoria: string; sub: string; especifica: string; tipo: string; evidencia: RiEvidence; momento: string; argumento_vendedor: string; reacao_cliente: string; situacao: string; resposta_sugerida: string }>;
  concorrentes: Array<{ marca: string; produto: string; cenario: string; mencionado_por: string; espontanea: boolean; motivo_preferencia: string; comparacao: string; evidencia: RiEvidence }>;
  financeiro: null | { investimento_discutido: string; forma_pagamento: string; capacidade_declarada: string; roi_discutido: boolean; roi_resumo: string; receita_potencial_brl: number | null; receita_base: string };
  marketing: null | Record<string, string[]>;
  vendedor: null | { score: number | null; avaliadas: number; fala_pct: number | null; competencias: Array<{ competencia: string; avaliada: boolean; nota: number | null; justificativa: string; evidencia: RiEvidence }>; pontos_fortes: string[]; gargalos: string[]; coaching: Array<{ tema: string; recomendacao: string; exemplo: string }> };
  tecnica: null | { afirmacoes: Array<{ afirmacao: string; classificacao: string; justificativa: string; fonte: string; evidencia: RiEvidence }>; argumentos: Array<{ argumento: string; produto: string; efeito: string }>; lacunas: string[] };
  portfolio: null | { produtos: Array<{ produto: string; categoria: string; status: string; aplicacoes: string[]; base_instalada: boolean; justificativa: string; evidencia: string; fonte: string; ja_no_crm: boolean }> };
  pre_pos?: null | { antecipado: string[]; objecoes_ja_identificadas: string[]; objecoes_novas: Array<{ objecao: string; momento: string }>; perguntas_que_cabiam: Array<{ pergunta: string; motivo: string }>; nao_identificavel_antes: string[]; mudanca_interesse: string; produtos_adicionais: string[]; melhorias_qualificacao: string[]; lead_score_pre: number | null };
  acoes: null | { proximo_passo: string; proximas: Array<{ acao: string; responsavel: string; quando: string; canal: string }>; materiais: Array<{ titulo: string; tipo: string; motivo: string }>; follow_up: { canal: string; mensagem: string } };
};
export type RiRagAudit = { consultas: string[]; entidades: Array<{ nome: string; tipo: string; citado: string; fatos: number }>; fatos: number; fatos_revisados: number; relacoes: number; regras: number; conflitos: number; fontes: Array<{ title: string; type: string; query: string }>; consultas_sem_resultado: string[]; produtos_sem_cadastro: string[] };
export type RiMeetingFull = {
  id: string; source: string; title: string; happened_at: string | null; lead_id: string | null; deal_id: string | null; team_member_id: string | null; seller_name: string | null; client_name: string | null; link_status: string; status: string;
  engine_version: number; meeting_type: string | null; eligible: boolean | null; review_status: "pendente" | "aprovada" | "reprovada"; review_note: string | null; reviewed_by: string | null; model: string | null; analyzed_at: string | null; error: string | null;
  metadata?: null | { identificacao?: { meeting_id?: string; agente_agendamento?: { nome?: string } | null }; qualificacao?: { capturado_em?: string; briefing_comercial?: string | null }; agendamento?: { situacao?: string }; integracoes?: { transcript_status?: string; metadata_file_status?: string } };
  transcript: string; analysis: RiAnalysis | null; rag_sources: RiRagAudit | null; history: Array<{ versao: number; model: string | null; analyzed_at: string | null; lead_score: number | null; seller_score: number | null }>;
  lead: { id: string; nome: string | null; email: string | null; cidade: string | null; uf: string | null } | null;
  deal: { id: string; deal_title: string | null; pipeline_id: number | null; pipeline_name: string | null; stage_name: string | null; status: string | null } | null;
};
export type RiLeadHit = { id: string; nome: string | null; email: string | null; cidade: string | null; uf: string | null; deals: Array<{ id: string; deal_title: string | null; pipeline_name: string | null; stage_name: string | null; status: string | null; owner_name: string | null }> };

export const RI_SOURCE: Record<string, string> = { upload: "Importada", historico: "Histórico", meet: "Google Meet" };
export const RI_STATUS: Record<string, string> = { importada: "Aguardando análise", analisando: "Analisando…", analisada: "Analisada", erro: "Erro na análise" };
export const RI_LINK: Record<string, string> = { pendente: "Sem vínculo", sugerido: "Vínculo sugerido", confirmado: "Vinculada" };
export const RI_REVIEW: Record<string, string> = { pendente: "Aguardando revisão", aprovada: "Aprovada", reprovada: "Reprovada" };

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
/** "2026-11" → "nov/26". */
export const monthLabel = (m: string) => /^\d{4}-\d{2}$/.test(m) ? `${MONTHS[Number(m.slice(5)) - 1]}/${m.slice(2, 4)}` : m;

/** Onde uma fala citada começa na transcrição (sem diferenciar maiúsculas); tenta um trecho menor antes de desistir. -1 quando não está lá. */
export function findQuote(transcript: string, quote: string): number {
  const t = transcript.toLowerCase(), q = quote.trim().toLowerCase();
  for (const len of [60, 30, 18]) {
    if (q.length < Math.min(len, 12)) continue;
    const i = t.indexOf(q.slice(0, len));
    if (i >= 0) return i;
  }
  return -1;
}

/** Texto de um arquivo de legenda (.vtt/.srt) sem numeração nem marcas de tempo; texto comum passa igual. */
export function cleanTranscriptFile(raw: string): string {
  return raw.replace(/\r\n/g, "\n").split("\n")
    .filter((l) => !/^WEBVTT/.test(l) && !/^\d+$/.test(l.trim()) && !/^\d{1,2}:\d{2}(:\d{2})?[.,]\d{3}\s+-->/.test(l.trim()))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------- eficiência do SDR, análise automática e recomendações ----------
export type RiIndicator = { valor: number | null; n: number; ids: string[] };
export type RiSdr = {
  reunioes_analisadas: RiIndicator; com_ficha: RiIndicator; com_briefing: RiIndicator; cobertura_formulario: RiIndicator;
  objecoes_antecipadas: RiIndicator; objecoes_novas: RiIndicator; lacunas_evitaveis: RiIndicator; nao_antecipaveis: RiIndicator; score_pre: RiIndicator; score_pos: RiIndicator;
  conversao: RiIndicator & { ganhos: number; perdidos: number; em_aberto: number }; agendamento: { valor: number | null; n: number; agendadas: number };
  encaminhamentos_sem_reuniao: { valor: number | null; n: number }; comparecimento: { valor: number | null; n: number; realizadas: number; sem_transcricao: number; aguardando: number };
  contexto: Record<string, number>;
};
export type RiAuto = {
  config: { enabled: boolean; daily_limit: number; max_attempts: number; enabled_at: string | null; updated_by: string | null }; hoje: { usadas: number; limite: number }; prontas: number;
  fila: Array<{ id: string; title: string; happened_at: string | null; tentativas: number; proxima: string | null; erro: string | null; situacao: string | null; motivo: string }>;
};
export type RiRecKind = "playbook" | "marketing" | "knowledge";
export type RiRec = {
  id: string; kind: RiRecKind; product: string | null; profile: string | null; title: string; payload: Record<string, unknown> & { conteudos?: Array<{ tipo: string; titulo: string }> };
  evidence: Array<{ id: string; titulo?: string }>; frequency: number; classification: string | null; status: string; version: number;
  history: Array<{ version: number; status: string; by: string; at: string }>; reviewed_by: string | null; reviewed_at: string | null;
};
export const REC_KIND_INFO: Record<RiRecKind, { title: string; hint: string }> = {
  playbook: { title: "Playbook do SDR", hint: "Perguntas que teriam antecipado, antes da reunião, pontos que só apareceram na demonstração. São sugestões contextuais, não perguntas obrigatórias. O agente só usa as publicadas, e apenas quando a opção estiver ligada no agente; as instruções dele não são alteradas." },
  marketing: { title: "Conteúdos", hint: "Temas recorrentes nas reuniões e o que já existe sobre cada um. A classificação é uma sugestão por palavras do tema: confirme ou corrija antes de pedir conteúdo novo. Nada é publicado nem enviado ao Social Publisher daqui." },
  knowledge: { title: "Conhecimento", hint: "Afirmações técnicas feitas por vendedores que a base não confirmou ou contradiz, e lacunas de conhecimento. Ficam em revisão: nada vira fato técnico sozinho. Dados pessoais de clientes não entram aqui." },
};
export const REC_STATUS_LABEL: Record<string, string> = { rascunho: "Rascunho", em_revisao: "Em revisão", aprovada: "Aprovada", publicada: "Publicada", arquivada: "Arquivada", rejeitada: "Rejeitada" };
/** Próximas situações possíveis a partir de cada situação (a mesma regra é conferida no servidor). */
export const REC_NEXT: Record<string, Array<[string, string]>> = {
  rascunho: [["rejeitada", "Rejeitar"], ["aprovada", "Aprovar"]], em_revisao: [["rejeitada", "Rejeitar"], ["aprovada", "Aprovar"]], aprovada: [["rascunho", "Voltar para rascunho"], ["publicada", "Publicar"]],
  publicada: [["arquivada", "Arquivar"]], arquivada: [["rascunho", "Reabrir"]], rejeitada: [["rascunho", "Reabrir"]],
};
export const REC_CLASS_LABEL: Record<string, string> = {
  recorrente: "Recorrente", ocorrencia_unica: "Ocorrência única", existente_suficiente: "Conteúdo existente e suficiente", precisa_atualizacao: "Existe, mas precisa de atualização", parcial: "Parcialmente adequado",
  inexistente: "Conteúdo inexistente", validacao_tecnica: "Informação técnica a validar", afirmacao_nao_verificada: "Afirmação não verificada", informacao_conflitante: "Informação conflitante", lacuna_de_conhecimento: "Lacuna de conhecimento",
};
export const REC_FIELDS: Record<RiRecKind, Array<[string, string]>> = {
  playbook: [["lacuna", "Lacuna identificada"], ["pergunta_atual", "Pergunta atual do formulário"], ["pergunta_sugerida", "Nova pergunta sugerida"], ["contexto", "Quando usar"], ["beneficio", "Benefício esperado"]],
  marketing: [["necessidade", "Necessidade"], ["observacao", "Observação da equipe"]],
  knowledge: [["texto", "Afirmação ou lacuna"], ["justificativa", "Por que está em revisão"], ["observacao", "Observação da equipe"]],
};
