// Regras puras da análise pós-reunião (sem rede) — testadas em rules_test.ts.
import type { MeetingSupport } from "../_shared/meeting-support.ts";

export const MEET_NOTES_FOLDER_ID = "1yiMle9IVXelCuGBr-HVQnrJ0aIRxUsUJ"; // "Meet Recordings" de oraculosmartdent@gmail.com
export const DOC_MIME = "application/vnd.google-apps.document";
/** Começa a procurar 15 min após o início (reuniões podem terminar antes do previsto; sem documento, só espera). */
export const SEARCH_AFTER_START_MS = 15 * 60 * 1000;
/** Para de procurar depois de 3 dias sem documento. */
export const GIVE_UP_AFTER_MS = 3 * 24 * 3600 * 1000;

/** Reunião feita antes do horário marcado: até 12 h antes do início, só os anexos do próprio evento são conferidos. */
export const EARLY_WINDOW_MS = 12 * 3600 * 1000;

export type Due = "wait" | "early" | "search" | "give_up";

export function dueState(scheduledStartIso: string | null | undefined, scheduledEndIso: string | null | undefined, now = new Date()): Due {
  const start = new Date(scheduledStartIso ?? "").getTime();
  const end = new Date(scheduledEndIso ?? scheduledStartIso ?? "").getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "give_up";
  const t = now.getTime();
  if (t < start - EARLY_WINDOW_MS) return "wait";
  if (t < start + SEARCH_AFTER_START_MS) return "early";
  if (t > end + GIVE_UP_AFTER_MS) return "give_up";
  return "search";
}

/** Data/hora no formato que o Google usa no nome do documento ("2026/11/10 18:27"). */
export function googleDocStamp(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 3 * 3600000); // Brasília (sem horário de verão)
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export interface DriveDoc { id: string; name: string; mimeType?: string; createdTime?: string; modifiedTime?: string }

/**
 * Escolhe o documento de anotações da reunião. Prioridade:
 * 1) anexo do próprio evento da agenda (o Google anexa as anotações ao evento);
 * 2) documento da pasta cujo nome começa pelo título do evento.
 * Nunca escolhe por proximidade de horário apenas — evita atribuir a reunião errada ao lead.
 */
export function pickNotesDocs(i: { attachments: Array<{ fileId?: string; title?: string; mimeType?: string }>; folderDocs: DriveDoc[]; eventSummary: string }): Array<{ id: string; name: string; via: string }> {
  const out: Array<{ id: string; name: string; via: string }> = [];
  // Anexos mais recentes primeiro (o Google acrescenta no fim quando as anotações são religadas).
  for (const a of [...i.attachments].reverse()) {
    if (a.fileId && (a.mimeType === DOC_MIME || /anota|notes|gemini/i.test(a.title ?? ""))) out.push({ id: a.fileId, name: a.title ?? "", via: "calendar_attachment" });
  }
  const title = norm(i.eventSummary);
  if (title.length >= 8) {
    const hits = i.folderDocs.filter((d) => (d.mimeType ?? DOC_MIME) === DOC_MIME && norm(d.name).startsWith(title));
    hits.sort((a, b) => String(b.createdTime ?? b.modifiedTime ?? "").localeCompare(String(a.createdTime ?? a.modifiedTime ?? "")));
    for (const h of hits) if (!out.some((o) => o.id === h.id)) out.push({ id: h.id, name: h.name, via: "folder_title" });
  }
  return out;
}

export function pickNotesDoc(i: Parameters<typeof pickNotesDocs>[0]) { return pickNotesDocs(i)[0] ?? null; }

export interface Analysis {
  resumo: string;
  dores: string[];
  objecoes: string[];
  proximos_passos: Array<{ responsavel: string; acao: string }>;
  produtos_citados: string[];
  temperatura: "quente" | "morno" | "frio";
  perfil_comercial: { estilo_decisao: string; prioridades: string[]; sensibilidade_preco: string; nivel_tecnico: string; sinais_compra: string[]; riscos: string[] };
  avaliacao_vendedor: { nota_conducao: number; pontos_fortes: string[]; melhorias: string[]; resumo: string };
  // Campos da análise ampliada (ausentes nos relatórios antigos).
  decisoes?: string[];
  desafios?: string[];
  conhece_smartdent?: { nivel: "ja_e_cliente" | "conhece" | "nao_conhece" | "nao_identificado"; evidencia: string };
  experiencia_digital?: { nivel: "ja_usa" | "teve_contato" | "sem_contato" | "nao_identificado"; evidencia: string };
  comportamento_lead?: string;
  /** Comportamento do vendedor na reunião, separado do comportamento do cliente (ausente nos relatórios antigos). */
  comportamento_vendedor?: string;
  /** Categorias do portfólio que o vendedor citou na reunião: sempre as de PORTFOLIO_CATEGORIES, na ordem. */
  cobertura_portfolio?: PortfolioCoverage[];
  /** Procedimentos que o cliente faz hoje: sempre os de PROCEDURES, na ordem. */
  procedimentos?: ProcedureStatus[];
  /** Apoio anexado pelo servidor: região, depoimentos, profissionais, clientes e materiais. */
  apoio?: MeetingSupport;
  tarefas_sugeridas?: SuggestedTask[];
  mapa_mental?: { tema: string; ramos: Array<{ titulo: string; itens: string[] }> };
  /** Panorama do cliente: a reunião somada a todo o histórico registrado (ausente nos relatórios antigos). */
  panorama_cliente?: Panorama;
}

export const PORTFOLIO_CATEGORIES = ["Soluções", "Resinas 3D", "Softwares", "Impressoras 3D", "Limpeza", "Pós impressão", "Finalização", "Cimentos", "Resinas diretas", "Fresagem", "Adesivos"] as const;
export const PROCEDURES = ["Coroas sobre implante", "Coroas sobre dente", "Inlay/Onlay", "Placas miorrelaxantes", "Placas de clareamento", "Alinhadores invisíveis", "Guias cirúrgicos"] as const;
export type ProcedureSituation = "faz" | "nao_faz" | "nao_mencionado";
export interface PortfolioCoverage { categoria: string; citou: boolean; produtos: string[]; evidencia: string }
export interface ProcedureStatus { procedimento: string; situacao: ProcedureSituation; evidencia: string }

/** Lista fixa e completa das categorias: o que a análise não trouxe entra como "não citou"; categorias fora da lista são descartadas. */
export function normalizeCoverage(xs: unknown): PortfolioCoverage[] {
  const arr = Array.isArray(xs) ? xs : [];
  return PORTFOLIO_CATEGORIES.map((categoria) => {
    const x = arr.find((r) => norm(String(r?.categoria ?? "")) === norm(categoria)) as Partial<PortfolioCoverage> | undefined;
    const produtos = (Array.isArray(x?.produtos) ? x!.produtos : []).map((p) => String(p).trim()).filter(Boolean).slice(0, 8);
    return { categoria, citou: x?.citou === true, produtos: x?.citou === true ? produtos : [], evidencia: x?.citou === true ? String(x?.evidencia ?? "").trim() : "" };
  });
}
/** Lista fixa e completa dos procedimentos: o que a análise não trouxe entra como "não mencionado". */
export function normalizeProcedures(xs: unknown): ProcedureStatus[] {
  const arr = Array.isArray(xs) ? xs : [];
  return PROCEDURES.map((procedimento) => {
    const x = arr.find((r) => norm(String(r?.procedimento ?? "")) === norm(procedimento)) as Partial<ProcedureStatus> | undefined;
    const situacao: ProcedureSituation = x?.situacao === "faz" || x?.situacao === "nao_faz" ? x.situacao : "nao_mencionado";
    return { procedimento, situacao, evidencia: situacao === "nao_mencionado" ? "" : String(x?.evidencia ?? "").trim() };
  });
}

export interface Panorama {
  resumo: string; primeira_interacao: string; origem_e_indicacao: string; estrutura_digital: string; interesse_ao_longo_do_tempo: string;
  historico_comercial: string[]; compras_e_cursos: string[]; conteudos_acessados: string[]; reunioes_anteriores: string[]; vendedores_anteriores: string[];
  recomendacao: string;
}

export interface SuggestedTask { titulo: string; responsavel: "vendedor" | "lead"; prazo_dias: number }

/** Texto máximo lido da reunião: cabe uma apresentação longa inteira, com a transcrição. */
export const MAX_TEXT = 200_000;
export const MAX_TASKS = 8;
export const TASK_AUTHOR = "Análise da reunião";
export const MEETING_CHANNELS = ["blueprint", "crm_nativo"] as const;

export const KNOWS_LABEL: Record<string, string> = { ja_e_cliente: "já é cliente", conhece: "já conhece", nao_conhece: "não conhece", nao_identificado: "não identificado" };
export const DIGITAL_LABEL: Record<string, string> = { ja_usa: "já usa", teve_contato: "já teve contato", sem_contato: "sem contato", nao_identificado: "não identificado" };

/** Tarefas que viram atividade no negócio: só as do vendedor, sem repetição, no máximo MAX_TASKS. */
export function sellerTasks(a: Pick<Analysis, "tarefas_sugeridas">): SuggestedTask[] {
  const seen = new Set<string>();
  const out: SuggestedTask[] = [];
  for (const t of a.tarefas_sugeridas ?? []) {
    const titulo = String(t?.titulo ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const key = norm(titulo);
    if (!titulo || t.responsavel !== "vendedor" || seen.has(key)) continue;
    seen.add(key);
    out.push({ titulo, responsavel: "vendedor", prazo_dias: Number.isFinite(t.prazo_dias) ? Math.max(0, Math.round(t.prazo_dias)) : 0 });
    if (out.length >= MAX_TASKS) break;
  }
  return out;
}

/** Prazo da tarefa: só existe quando a reunião combinou um prazo; nunca é inventado. */
export function taskDueAt(meetingEndIso: string | null | undefined, prazoDias: number): string | null {
  const end = new Date(meetingEndIso ?? "").getTime();
  if (!Number.isFinite(end) || !(prazoDias > 0) || prazoDias > 365) return null;
  return new Date(end + prazoDias * 86_400_000).toISOString();
}

/** Uma análise por reunião: negócios do PipeRun têm uma reunião de apresentação; no CRM cada agendamento é uma. */
export function analysisDedupe(st: { deal_id?: unknown; crm_activity_id?: unknown }): string {
  return st.crm_activity_id ? `meetanalysis:crm:${st.crm_activity_id}` : `meetanalysis:${st.deal_id}`;
}

const list = (t: string, xs: string[] | undefined) => (xs?.length ? [`${t}`, ...xs.map((x) => `• ${x}`), ""] : []);

/** Nota do PipeRun com o relatório. Só o que veio da análise; sem preços inventados. */
export function buildReportNote(a: Analysis, docUrl: string, meetUrl: string | null, names: { lead?: string | null; seller?: string | null } = {}): string {
  const leadName = String(names.lead ?? "").trim() || "cliente";
  const sellerName = String(names.seller ?? "").trim() || "vendedor";
  const L: string[] = ["🧠 Relatório da Apresentação · Blueprint Intelligence", ""];
  if (meetUrl) L.push(`🎥 Reunião: ${meetUrl}`);
  L.push(`📄 Anotações/transcrição: ${docUrl}`, "", "📝 Resumo", a.resumo, "");
  L.push(...list("✅ Decisões", a.decisoes));
  L.push(...list("😣 Principais dores", a.dores));
  L.push(...list("🧩 Desafios hoje", a.desafios));
  L.push(...list("🚧 Objeções", a.objecoes));
  if (a.proximos_passos?.length) {
    L.push("➡️ Próximos passos", ...a.proximos_passos.map((p) => `• [${p.responsavel}] ${p.acao}`), "");
  }
  L.push(...list("📦 Produtos citados", a.produtos_citados));
  const p = a.perfil_comercial;
  L.push(`🌡️ Temperatura: ${a.temperatura}`, "", `👤 Perfil comercial de ${leadName}`);
  L.push(`• Estilo de decisão: ${p.estilo_decisao}`, `• Sensibilidade a preço: ${p.sensibilidade_preco}`, `• Nível técnico: ${p.nivel_tecnico}`);
  if (p.prioridades?.length) L.push(`• Prioridades: ${p.prioridades.join("; ")}`);
  if (p.sinais_compra?.length) L.push(`• Sinais de compra: ${p.sinais_compra.join("; ")}`);
  if (p.riscos?.length) L.push(`• Riscos: ${p.riscos.join("; ")}`);
  if (a.conhece_smartdent) L.push(`• Smart Dent: ${KNOWS_LABEL[a.conhece_smartdent.nivel] ?? a.conhece_smartdent.nivel}${a.conhece_smartdent.evidencia ? ` — ${a.conhece_smartdent.evidencia}` : ""}`);
  if (a.experiencia_digital) L.push(`• Odontologia digital: ${DIGITAL_LABEL[a.experiencia_digital.nivel] ?? a.experiencia_digital.nivel}${a.experiencia_digital.evidencia ? ` — ${a.experiencia_digital.evidencia}` : ""}`);
  if (a.comportamento_lead) L.push("", `🙋 Comportamento na reunião — ${leadName}`, a.comportamento_lead);
  const v = a.avaliacao_vendedor;
  if (a.comportamento_vendedor) L.push("", `🧑‍💼 Comportamento na reunião — ${sellerName}`, a.comportamento_vendedor);
  L.push("", `🎯 Condução de ${sellerName}: ${v.nota_conducao}/10`, v.resumo);
  if (v.pontos_fortes?.length) L.push(`• Pontos fortes: ${v.pontos_fortes.join("; ")}`);
  if (v.melhorias?.length) L.push(`• A melhorar: ${v.melhorias.join("; ")}`);
  const tasks = sellerTasks(a);
  if (tasks.length) L.push("", "🗒️ Tarefas criadas no negócio", ...tasks.map((t) => `• ${t.titulo}${t.prazo_dias > 0 ? ` (em ${t.prazo_dias} dia${t.prazo_dias > 1 ? "s" : ""})` : ""}`));
  if (a.cobertura_portfolio?.length) {
    const yes = a.cobertura_portfolio.filter((c) => c.citou), no = a.cobertura_portfolio.filter((c) => !c.citou);
    L.push("", "🧰 Portfólio citado na reunião");
    if (yes.length) L.push(...yes.map((c) => `• ${c.categoria}${c.produtos.length ? `: ${c.produtos.join(", ")}` : ""}`));
    if (no.length) L.push(`• Não citou: ${no.map((c) => c.categoria).join(", ")}`);
  }
  const does = (a.procedimentos ?? []).filter((x) => x.situacao === "faz");
  if (does.length) L.push("", `🦷 Procedimentos que ${leadName} faz hoje`, ...does.map((x) => `• ${x.procedimento}`));
  const pc = a.panorama_cliente;
  if (pc?.resumo) {
    L.push("", `🧭 Panorama de ${leadName}`, pc.resumo);
    if (pc.interesse_ao_longo_do_tempo) L.push(`• Interesse ao longo do tempo: ${pc.interesse_ao_longo_do_tempo}`);
    if (pc.recomendacao) L.push(`• Recomendação: ${pc.recomendacao}`);
  }
  return L.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** A conta organizadora fala pelo vendedor: o rótulo "Oraculo SmartDent" da transcrição vira o nome do vendedor responsável. */
export function relabelSpeakers(text: string, sellerName: string | null | undefined): string {
  const name = String(sellerName ?? "").replace(/\s+/g, " ").trim();
  if (!name) return text;
  return text.replace(/or[aá]culo\s*smart\s*dent/gi, name);
}
