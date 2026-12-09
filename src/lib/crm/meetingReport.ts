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
  avaliacao_vendedor?: { nota_conducao?: number; pontos_fortes?: string[]; melhorias?: string[]; resumo?: string };
  tarefas_sugeridas?: MeetingTask[];
  mapa_mental?: { tema: string; ramos: Array<{ titulo: string; itens: string[] }> };
};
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
