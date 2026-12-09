/** Relatório de reunião do negócio: tipos e leitura da transcrição (regras puras, sem rede). */
export type MeetingTask = { titulo: string; responsavel: "vendedor" | "lead"; prazo_dias: number };
export type MeetingAnalysis = {
  resumo?: string; decisoes?: string[]; dores?: string[]; desafios?: string[]; objecoes?: string[]; produtos_citados?: string[];
  proximos_passos?: Array<{ responsavel: string; acao: string }>;
  temperatura?: "quente" | "morno" | "frio";
  perfil_comercial?: { estilo_decisao?: string; prioridades?: string[]; sensibilidade_preco?: string; nivel_tecnico?: string; sinais_compra?: string[]; riscos?: string[] };
  conhece_smartdent?: { nivel: string; evidencia?: string };
  experiencia_digital?: { nivel: string; evidencia?: string };
  comportamento_lead?: string;
  comportamento_vendedor?: string;
  cobertura_portfolio?: Array<{ categoria: string; citou: boolean; produtos: string[]; evidencia?: string }>;
  procedimentos?: Array<{ procedimento: string; situacao: "faz" | "nao_faz" | "nao_mencionado"; evidencia?: string }>;
  apoio?: { base?: MeetingSupport["regiao"] } & Omit<MeetingSupport, "regiao">;
  avaliacao_vendedor?: { nota_conducao?: number; pontos_fortes?: string[]; melhorias?: string[]; resumo?: string };
  tarefas_sugeridas?: MeetingTask[];
  mapa_mental?: { tema: string; ramos: Array<{ titulo: string; itens: string[] }> };
  panorama_cliente?: MeetingPanorama;
};
/** Panorama do cliente no relatório: a reunião somada a todo o histórico registrado. */
export type MeetingPanorama = {
  resumo?: string; primeira_interacao?: string; origem_e_indicacao?: string; estrutura_digital?: string; interesse_ao_longo_do_tempo?: string;
  historico_comercial?: string[]; compras_e_cursos?: string[]; conteudos_acessados?: string[]; reunioes_anteriores?: string[]; vendedores_anteriores?: string[];
  recomendacao?: string;
};
/** Briefing pré-reunião gerado quando a reunião é agendada. */
export type MeetingBriefing = {
  resumo_executivo?: string; perfil?: string;
  primeira_interacao?: { data?: string; como?: string };
  origens?: string[]; indicacao_kol?: string;
  estrutura_digital?: { scanner?: string; impressora?: string; outros?: string; o_que_imprime?: string };
  interesse_atual?: { produto?: string; contexto?: string; mudanca_de_interesse?: string };
  historico_comercial?: string[]; compras?: string[]; conteudos_e_cursos?: string[]; reunioes_anteriores?: string[]; vendedores_anteriores?: string[]; anotacoes_relevantes?: string[];
  argumentos?: string[]; objecoes?: Array<{ objecao: string; resposta: string }>; perguntas?: string[]; roteiro?: string[]; alertas?: string[]; lacunas?: string[];
} & MeetingSupport;
export type SupportProfessional = { nome: string; cidade?: string; uf?: string; km?: number; especialidade?: string; area_atuacao?: string; instagram?: string; site?: string; youtube?: string; tiktok?: string; linkedin?: string; facebook?: string; whatsapp?: string; mesma_area?: boolean; mesma_solucao?: boolean };
/** Apoio anexado pelo sistema: região = cidade da pessoa com raio em km. */
export type MeetingSupport = {
  regiao?: { cidade: string; uf: string; raio_km: number } | null;
  depoimentos?: Array<{ titulo: string; url: string; cidade?: string; uf?: string; km?: number }>;
  profissionais?: SupportProfessional[];
  clientes?: Array<{ nome: string; cidade?: string; uf?: string; km?: number; especialidade?: string; comprou?: string; mesmo_produto?: boolean }>;
  materiais?: Array<{ tipo: "video" | "documento" | "ebook" | "artigo"; titulo: string; url: string }>;
};
export const PROCEDURE_LABEL: Record<string, string> = { faz: "Faz hoje", nao_faz: "Não faz", nao_mencionado: "Não mencionado" };
/** Link do WhatsApp com o contato do profissional pronto para o vendedor encaminhar; vazio quando não há nenhum contato. */
export function professionalShareUrl(p: SupportProfessional): string {
  const lines = [p.whatsapp ? `WhatsApp: https://wa.me/${p.whatsapp}` : "", p.instagram ? `Instagram: ${p.instagram}` : "", p.site ? `Site: ${p.site}` : ""].filter(Boolean);
  if (!lines.length) return "";
  const head = [p.nome, p.especialidade, [p.cidade, p.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ");
  return `https://wa.me/?text=${encodeURIComponent([head, ...lines].join("\n"))}`;
}
export const BRIEFING_STATUS_LABEL: Record<string, string> = { generating: "Briefing sendo preparado…", failed: "Não foi possível preparar o briefing; o sistema tenta de novo em alguns minutos" };
export type MeetingReport = {
  id: string; at: string; title: string | null; scheduled_start: string | null; seller_name: string | null; lead_name?: string | null;
  meet_url: string | null; doc_url: string | null; analysis: MeetingAnalysis; transcript: string;
};

export const KNOWS_LABEL: Record<string, string> = { ja_e_cliente: "Já é cliente", conhece: "Já conhece", nao_conhece: "Não conhece", nao_identificado: "Não identificado" };
export const DIGITAL_LABEL: Record<string, string> = { ja_usa: "Já usa", teve_contato: "Já teve contato", sem_contato: "Sem contato", nao_identificado: "Não identificado" };
export const ANALYSIS_STATUS_LABEL: Record<string, string> = {
  waiting_notes: "Aguardando a transcrição do Google Meet",
  waiting_access: "Transcrição encontrada, mas sem permissão de leitura",
  no_access: "Transcrição sem permissão de leitura — relatório não gerado",
  no_notes: "Nenhuma gravação ou transcrição foi encontrada para esta reunião",
  failed: "Relatório gerado, mas a nota não chegou ao PipeRun",
  done: "Relatório e transcrição prontos",
};

export type TranscriptSegment = { time: string | null; speaker: string; text: string };
export type ParsedTranscript = { notes: string; segments: TranscriptSegment[]; speakers: string[] };

const TIME_LINE = /^\(?(\d{1,2}:\d{2}:\d{2})\)?$/;
const SPEAKER_LINE = /^([^\s:][^:]{0,58}[^\s:]):\s+(\S.*)$/;

/**
 * Separa as anotações do Google da transcrição com falantes. A transcrição começa na primeira
 * marca de tempo sozinha na linha ("00:00:00"); antes disso, "Nome: texto" são tópicos das anotações.
 */
export function parseTranscript(text: string): ParsedTranscript {
  const lines = String(text ?? "").split(/\r?\n/);
  const first = lines.findIndex((l) => TIME_LINE.test(l.trim()));
  if (first < 0) return { notes: String(text ?? "").trim(), segments: [], speakers: [] };
  const segments: TranscriptSegment[] = [];
  let time: string | null = null;
  for (const raw of lines.slice(first)) {
    const line = raw.trim();
    if (!line) continue;
    const t = TIME_LINE.exec(line);
    if (t) { time = t[1]; continue; }
    const s = SPEAKER_LINE.exec(line);
    if (s) segments.push({ time, speaker: s[1].trim(), text: s[2].trim() });
    else if (segments.length) segments[segments.length - 1].text += ` ${line}`;
  }
  if (!segments.length) return { notes: String(text ?? "").trim(), segments: [], speakers: [] };
  return { notes: lines.slice(0, first).join("\n").trim(), segments, speakers: [...new Set(segments.map((s) => s.speaker))] };
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Busca sem diferenciar acentos nem maiúsculas, no texto e no nome de quem falou; filtro opcional por falante. */
export function searchSegments(segments: TranscriptSegment[], query: string, speaker?: string | null): TranscriptSegment[] {
  const q = fold(query.trim());
  return segments.filter((s) => (!speaker || s.speaker === speaker) && (!q || fold(s.text).includes(q) || fold(s.speaker).includes(q)));
}

/** Parágrafos das anotações que contêm o termo buscado (todos quando a busca está vazia). */
export function searchNotes(notes: string, query: string): string[] {
  const q = fold(query.trim());
  return notes.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p && (!q || fold(p).includes(q)));
}
