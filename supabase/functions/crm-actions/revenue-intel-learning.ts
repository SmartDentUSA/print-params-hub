// Revenue Intelligence — aprendizado contínuo (regras puras): eficiência do SDR, playbook adaptativo,
// necessidades de conteúdo para o marketing e conhecimento em revisão. Tudo sai das análises já feitas pelo motor
// existente; aqui não há IA nem banco. Nada é publicado nem altera instruções de agente sozinho.
// deno-lint-ignore-file no-explicit-any
import { RI_ENGINE_VERSION, normName, subLabel } from "./revenue-intel.ts";
import { contextStatus, type ContextStatus } from "../_shared/meeting-metadata.ts";
import type { RiRow } from "./revenue-intel-dashboard.ts";

/** Objeção ou lacuna vira "recorrente" a partir de duas reuniões diferentes. */
export const RI_RECURRENT = 2;
const avg = (xs: number[]) => xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
const pct = (a: number, b: number) => b ? Math.round((a / b) * 100) : null;
const STOP = new Set("para como qual quais quando onde porque sobre voce voces esta este esse essa isso aquele entre muito mais menos pelo pela pelos pelas com sem uma uns umas dos das que nao sim tem ter seu sua seus suas foi ser sao estao tinha poderia podia cliente lead antes depois reuniao".split(" "));
/** Palavras que identificam o assunto de um texto (sem acentos, sem palavras comuns). */
export const keywords = (text: unknown, max = 8): string[] => [...new Set(normName(text).split(" ").filter((w) => w.length > 3 && !STOP.has(w)))].slice(0, max);
/** Semelhança entre dois textos pelo conjunto de palavras (0 a 1). */
export function similarity(a: unknown, b: unknown): number {
  const x = new Set(keywords(a, 30)), y = new Set(keywords(b, 30));
  if (!x.size || !y.size) return 0;
  let both = 0; for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}
const eligible = (rows: RiRow[]) => rows.filter((r) => r.status === "analisada" && r.engine_version >= RI_ENGINE_VERSION && r.eligible === true && r.analysis?.lead);
const productOf = (r: RiRow) => String(r.metadata?.produto?.principal ?? r.analysis?.interesse_original ?? "").trim().slice(0, 160) || "Produto não identificado";
const ev = (r: RiRow) => ({ id: r.id, titulo: r.title, data: r.happened_at });

export type Indicator = { valor: number | null; n: number; ids: string[] };
export type SchedulingFacts = { offers: Array<{ conversation_id: string | null; status: string; result: string | null }>; meetings: Array<{ scheduled_end: string | null; status: string | null; analysis_status: string | null }> };
/**
 * Indicadores de eficiência do SDR. Cada indicador traz o denominador (`n`): sem dados o valor é nulo, nunca zero.
 * A nota anterior (cadastro) e a posterior (reunião) usam escalas diferentes e ficam lado a lado, sem subtração.
 */
export function sdrIndicators(all: RiRow[], facts: SchedulingFacts, now: Date) {
  const rows = eligible(all), withFicha = rows.filter((r) => r.metadata?.identificacao?.meeting_id), brief = rows.filter((r) => r.analysis!.pre_pos);
  const ids = (xs: RiRow[]) => xs.map((r) => r.id);
  const sum = (f: (r: RiRow) => number): Indicator => ({ valor: brief.length ? brief.reduce((s, r) => s + f(r), 0) : null, n: brief.length, ids: ids(brief.filter((r) => f(r) > 0)) });
  const form = withFicha.filter((r) => typeof r.metadata.qualificacao?.respostas_formulario?.cobertura_pct === "number");
  const pre = brief.filter((r) => typeof r.analysis!.pre_pos!.lead_score_pre === "number"), pos = brief.filter((r) => typeof r.analysis!.lead?.score === "number");
  const won = brief.filter((r) => r.outcome === "ganho"), lost = brief.filter((r) => r.outcome === "perdido");
  // Agendamento: por conversa (uma conversa com três ofertas conta uma vez).
  const convs = new Map<string, { booked: boolean; direct: boolean }>();
  facts.offers.forEach((o, i) => { const k = o.conversation_id ?? `sem_conversa_${i}`, c = convs.get(k) ?? { booked: false, direct: false }; if (o.status === "booked" || o.result === "reuniao_cancelada_na_agenda") c.booked = true; if (o.result === "sem_agendamento") c.direct = true; convs.set(k, c); });
  const booked = [...convs.values()].filter((c) => c.booked).length, direct = [...convs.values()].filter((c) => !c.booked && c.direct).length;
  // Comparecimento: a única evidência disponível é a transcrição; reunião ainda em busca de transcrição não entra na conta.
  const past = facts.meetings.filter((m) => m.status !== "cancelled" && m.scheduled_end && new Date(m.scheduled_end).getTime() < now.getTime());
  const held = past.filter((m) => m.analysis_status === "done" || m.analysis_status === "failed").length, noShow = past.filter((m) => m.analysis_status === "no_notes").length;
  const porContexto: Record<ContextStatus, number> = { briefing_original: 0, ficha_sem_briefing: 0, contexto_reconstruido: 0, metadados_incompletos: 0, sem_vinculo: 0 };
  for (const r of all) porContexto[contextStatus(r)]++;
  return {
    reunioes_analisadas: { valor: rows.length, n: all.length, ids: ids(rows) } as Indicator,
    com_ficha: { valor: withFicha.length, n: rows.length, ids: ids(withFicha) } as Indicator,
    com_briefing: { valor: brief.length, n: rows.length, ids: ids(brief) } as Indicator,
    cobertura_formulario: { valor: avg(form.map((r) => r.metadata.qualificacao.respostas_formulario.cobertura_pct)), n: form.length, ids: ids(form) } as Indicator,
    objecoes_antecipadas: sum((r) => r.analysis!.pre_pos!.objecoes_ja_identificadas.length),
    objecoes_novas: sum((r) => r.analysis!.pre_pos!.objecoes_novas.length),
    lacunas_evitaveis: sum((r) => r.analysis!.pre_pos!.perguntas_que_cabiam.length),
    nao_antecipaveis: sum((r) => r.analysis!.pre_pos!.nao_identificavel_antes.length),
    score_pre: { valor: avg(pre.map((r) => r.analysis!.pre_pos!.lead_score_pre as number)), n: pre.length, ids: ids(pre) } as Indicator,
    score_pos: { valor: avg(pos.map((r) => r.analysis!.lead!.score as number)), n: pos.length, ids: ids(pos) } as Indicator,
    conversao: { valor: pct(won.length, won.length + lost.length), n: won.length + lost.length, ids: ids([...won, ...lost]), ganhos: won.length, perdidos: lost.length, em_aberto: brief.length - won.length - lost.length },
    agendamento: { valor: pct(booked, convs.size), n: convs.size, agendadas: booked },
    encaminhamentos_sem_reuniao: { valor: convs.size ? direct : null, n: convs.size },
    comparecimento: { valor: pct(held, held + noShow), n: held + noShow, realizadas: held, sem_transcricao: noShow, aguardando: past.length - held - noShow },
    contexto: porContexto,
  };
}

export type RecItem = { key: string; product: string | null; profile: string | null; title: string; payload: Record<string, any>; evidence: Array<Record<string, any>>; frequency: number; classification: string | null };
const top = (xs: string[]) => { const m = new Map<string, number>(); for (const x of xs) if (x) m.set(x, (m.get(x) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k); };

/**
 * Sugestões de playbook: perguntas que cabiam antes da reunião, agrupadas por produto e por assunto.
 * São sugestões contextuais — nunca perguntas obrigatórias para todo lead — e nascem como rascunho.
 */
export function playbookCandidates(all: RiRow[]): RecItem[] {
  const rows = eligible(all).filter((r) => r.analysis!.pre_pos).sort((a, b) => String(a.happened_at ?? "").localeCompare(String(b.happened_at ?? "")));
  type G = { product: string; question: string; rows: Map<string, RiRow>; motivos: string[]; perfis: string[]; perguntas: Array<{ id: string; pergunta: string; motivo: string }>; campos: string[] };
  const groups: G[] = [];
  for (const r of rows) for (const q of r.analysis!.pre_pos!.perguntas_que_cabiam) {
    const product = productOf(r);
    let g = groups.find((x) => x.product === product && similarity(x.question, q.pergunta) >= 0.5);
    if (!g) { g = { product, question: q.pergunta, rows: new Map(), motivos: [], perfis: [], perguntas: [], campos: [] }; groups.push(g); }
    g.rows.set(r.id, r); if (q.motivo) g.motivos.push(q.motivo); if (r.perfil) g.perfis.push(r.perfil);
    g.perguntas.push({ id: r.id, pergunta: q.pergunta, motivo: q.motivo });
    for (const c of r.metadata?.qualificacao?.respostas_formulario?.campos ?? []) if (c?.nome) g.campos.push(String(c.nome));
  }
  return groups.map((g) => {
    const n = g.rows.size, atual = [...new Set(g.campos)].map((c) => ({ c, s: similarity(c, g.question) })).sort((a, b) => b.s - a.s)[0];
    return {
      key: `${normName(g.product)}|${keywords(g.question, 6).sort().join(" ")}`.slice(0, 240), product: g.product, profile: top(g.perfis)[0] ?? null, title: g.question.slice(0, 200),
      payload: {
        lacuna: top(g.motivos)[0] ?? "", pergunta_atual: atual && atual.s >= 0.5 ? atual.c : null, pergunta_sugerida: g.question,
        contexto: `Usar quando o contato demonstrar interesse em ${g.product} e este ponto ainda não tiver aparecido na conversa. Não é pergunta obrigatória.`,
        beneficio: `Antecipa, antes da reunião, um ponto que só apareceu na demonstração em ${n} ${n === 1 ? "reunião" : "reuniões"}.`,
      },
      evidence: [...g.rows.values()].slice(0, 12).map((r) => ({ ...ev(r), pergunta: g.perguntas.find((p) => p.id === r.id)?.pergunta ?? "", motivo: g.perguntas.find((p) => p.id === r.id)?.motivo ?? "" })),
      frequency: n, classification: n >= RI_RECURRENT ? "recorrente" : "ocorrencia_unica",
    };
  }).sort((a, b) => b.frequency - a.frequency);
}

export type ContentHit = { tipo: string; titulo: string; ref: string | null; atualizado_em: string | null; oficial: boolean };
export const CONTENT_CLASSES = ["existente_suficiente", "precisa_atualizacao", "parcial", "inexistente", "validacao_tecnica"] as const;
/**
 * Classificação SUGERIDA de uma necessidade de conteúdo a partir do que já existe (regra fixa; a equipe confirma ou corrige).
 * Com material encontrado, nunca sugere produzir conteúdo novo.
 */
export function classifyContent(need: { origem: string }, hits: ContentHit[], now: Date): (typeof CONTENT_CLASSES)[number] {
  if (need.origem === "afirmacao_tecnica") return "validacao_tecnica";
  if (!hits.length) return "inexistente";
  const dated = hits.filter((h) => h.atualizado_em), old = (h: ContentHit) => now.getTime() - new Date(h.atualizado_em as string).getTime() > 730 * 86400_000;
  if (dated.length === hits.length && dated.every(old)) return "precisa_atualizacao";
  return hits.length >= 2 && hits.some((h) => h.oficial) ? "existente_suficiente" : "parcial";
}

/** Necessidades de conteúdo: objeções recorrentes e pedidos de material repetidos nas reuniões. Uma reunião conta uma vez por tema. */
export function marketingNeeds(all: RiRow[]): RecItem[] {
  const rows = eligible(all);
  type G = { key: string; origem: string; texto: string; rows: Map<string, RiRow>; exemplos: string[]; produtos: string[] };
  const m = new Map<string, G>();
  const add = (key: string, origem: string, texto: string, r: RiRow, exemplo: string, produto?: string) => {
    const g: G = m.get(key) ?? { key, origem, texto, rows: new Map<string, RiRow>(), exemplos: [] as string[], produtos: [] as string[] };
    g.rows.set(r.id, r); if (exemplo && g.exemplos.length < 6) g.exemplos.push(exemplo); g.produtos.push(produto || productOf(r)); m.set(key, g);
  };
  const loose: Array<{ origem: string; texto: string; r: RiRow }> = [];
  for (const r of rows) {
    const a = r.analysis!;
    for (const o of a.objecoes) if (o.tipo !== "pergunta") add(`objecao:${o.sub}`, "objecao", subLabel(o.sub), r, o.especifica || o.evidencia.fala, (o as any).produto);
    for (const t of a.marketing?.demandas_nao_atendidas ?? []) loose.push({ origem: "demanda_nao_atendida", texto: t, r });
    for (const t of a.marketing?.materiais_cientificos ?? []) loose.push({ origem: "material_pedido", texto: t, r });
    for (const t of a.marketing?.videos ?? []) loose.push({ origem: "material_pedido", texto: t, r });
    for (const x of a.tecnica?.afirmacoes ?? []) if (x.classificacao === "nao_verificada" || x.classificacao === "conflitante") loose.push({ origem: "afirmacao_tecnica", texto: x.afirmacao, r });
  }
  // Pedidos em texto livre: agrupados por semelhança.
  const clusters: Array<{ origem: string; texto: string }> = [];
  for (const l of loose) {
    let c = clusters.find((x) => x.origem === l.origem && similarity(x.texto, l.texto) >= 0.5);
    if (!c) { c = { origem: l.origem, texto: l.texto }; clusters.push(c); }
    add(`${c.origem}:${keywords(c.texto, 6).sort().join(" ")}`, c.origem, c.texto, l.r, l.texto);
  }
  return [...m.values()].filter((g) => g.rows.size >= RI_RECURRENT).sort((a, b) => b.rows.size - a.rows.size).map((g) => ({
    key: g.key.slice(0, 240), product: top(g.produtos)[0] ?? null, profile: top([...g.rows.values()].map((r) => r.perfil ?? ""))[0] ?? null, title: g.texto.slice(0, 200),
    payload: { origem: g.origem, necessidade: g.texto, exemplos: [...new Set(g.exemplos)], busca: keywords(`${g.texto} ${g.exemplos[0] ?? ""}`, 6), conteudos: [] as ContentHit[] },
    evidence: [...g.rows.values()].slice(0, 12).map(ev), frequency: g.rows.size, classification: null,
  }));
}

export const KNOWLEDGE_TYPES = ["fato_tecnico_validado", "informacao_comercial", "objecao_do_cliente", "experiencia_individual", "afirmacao_nao_verificada", "informacao_conflitante", "informacao_pessoal"] as const;
/**
 * Candidatos a conhecimento: só afirmações técnicas do VENDEDOR que a base não confirmou ou contradiz, e lacunas de conhecimento.
 * Entram em revisão — declaração de vendedor ou cliente nunca vira fato técnico sozinha. Dados do cliente (perfil, dores,
 * equipamentos, valores) são informação pessoal e ficam só no CRM: não passam por aqui.
 */
export function knowledgeCandidates(all: RiRow[]): RecItem[] {
  const rows = eligible(all);
  type G = { tipo: (typeof KNOWLEDGE_TYPES)[number] | "lacuna_de_conhecimento"; texto: string; rows: Map<string, RiRow>; justificativa: string; fonte: string; produtos: string[] };
  const gs: G[] = [];
  const add = (tipo: G["tipo"], texto: string, r: RiRow, justificativa = "", fonte = "") => {
    let g = gs.find((x) => x.tipo === tipo && similarity(x.texto, texto) >= 0.6);
    if (!g) { g = { tipo, texto, rows: new Map(), justificativa, fonte, produtos: [] }; gs.push(g); }
    g.rows.set(r.id, r); g.produtos.push(productOf(r));
  };
  for (const r of rows) {
    for (const x of r.analysis!.tecnica?.afirmacoes ?? []) {
      if (x.classificacao === "nao_verificada") add("afirmacao_nao_verificada", x.afirmacao, r, x.justificativa);
      else if (x.classificacao === "conflitante" || x.classificacao === "desatualizada") add("informacao_conflitante", x.afirmacao, r, x.justificativa, x.fonte);
    }
    for (const l of r.analysis!.tecnica?.lacunas ?? []) add("lacuna_de_conhecimento", l, r);
  }
  return gs.sort((a, b) => b.rows.size - a.rows.size).map((g) => ({
    key: `${g.tipo}|${keywords(g.texto, 8).sort().join(" ")}`.slice(0, 240), product: top(g.produtos)[0] ?? null, profile: null, title: g.texto.slice(0, 200),
    payload: { tipo: g.tipo, texto: g.texto, justificativa: g.justificativa, fonte_conflitante: g.fonte || null, dito_por: g.tipo === "lacuna_de_conhecimento" ? null : "vendedor" },
    evidence: [...g.rows.values()].slice(0, 12).map(ev), frequency: g.rows.size, classification: g.tipo,
  }));
}

export type RecRow = { id: string; kind: string; key: string; title: string; payload: any; classification: string | null; status: string; version: number; history: any[]; edited: boolean; frequency: number; evidence: any[] };
/**
 * Atualização automática de uma recomendação já existente: frequência e evidências sempre; texto só enquanto ninguém editou
 * nem aprovou. Assim uma nova rodada nunca desfaz o trabalho de revisão.
 */
export function mergeRec(cur: RecRow, item: RecItem): Record<string, unknown> {
  const frozen = cur.edited || !["rascunho", "em_revisao"].includes(cur.status);
  return frozen ? { frequency: item.frequency, evidence: item.evidence } : { frequency: item.frequency, evidence: item.evidence, title: item.title, payload: { ...item.payload, ...(cur.payload?.conteudos?.length && !item.payload.conteudos?.length ? { conteudos: cur.payload.conteudos } : {}) }, classification: item.classification ?? cur.classification };
}
const TRANSITIONS: Record<string, string[]> = { rascunho: ["aprovada", "rejeitada"], em_revisao: ["aprovada", "rejeitada"], aprovada: ["publicada", "rascunho"], publicada: ["arquivada"], arquivada: ["rascunho"], rejeitada: ["rascunho"] };
export const canMove = (from: string, to: string) => (TRANSITIONS[from] ?? []).includes(to);
const snapshot = (r: RecRow, by: string, at: string) => ({ version: r.version, title: r.title, payload: r.payload, classification: r.classification, status: r.status, by, at });
/** Edição: guarda a versão anterior, sobe a versão e volta para rascunho (uma versão editada precisa de nova aprovação antes de publicar). */
export function editRec(r: RecRow, change: { title?: string; payload?: Record<string, unknown>; classification?: string | null }, by: string, at: string) {
  return { title: change.title ?? r.title, payload: { ...r.payload, ...(change.payload ?? {}) }, classification: change.classification === undefined ? r.classification : change.classification, version: r.version + 1, status: "rascunho", edited: true, history: [...(r.history ?? []), snapshot(r, by, at)].slice(-20) };
}
/** Volta para a versão anterior (conteúdo e situação), como uma nova versão; nada do histórico é apagado. */
export function rollbackRec(r: RecRow, by: string, at: string) {
  const prev = [...(r.history ?? [])].reverse().find((h) => h && h.version < r.version && !h.rollback);
  if (!prev) return null;
  return { title: prev.title, payload: prev.payload, classification: prev.classification ?? null, status: prev.status, version: r.version + 1, edited: true, history: [...(r.history ?? []), { ...snapshot(r, by, at), rollback: true, restored: prev.version }].slice(-20) };
}
