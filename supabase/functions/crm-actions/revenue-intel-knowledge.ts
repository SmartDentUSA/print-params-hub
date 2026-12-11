// Revenue Intelligence — conhecimento aprovado → base central (Product RAG V3) e busca híbrida de conteúdos (regras puras).
// A lista de recomendações é só a fila de revisão: o que a equipe aprova com fonte entra nas estruturas da base central
// (fonte, trecho, entidades e conflitos). Nada entra sem aprovação humana; dado de cliente nunca entra.
// deno-lint-ignore-file no-explicit-any
import { normName } from "./revenue-intel.ts";
import { keywords, similarity } from "./revenue-intel-learning.ts";

export const RI_RAG_SYSTEM = "revenue_intelligence";
export const RI_RAG_SOURCE_TYPE = "ri_conhecimento_aprovado";
/** Tipos que podem ir para a base central depois de aprovados, e com que peso. Os demais ficam só no CRM ou na revisão. */
export const RAG_TYPES: Record<string, { authority: number; validation: string; marketing: boolean; label: string }> = {
  fato_tecnico_validado: { authority: 60, validation: "reviewed", marketing: false, label: "Fato técnico validado" },
  informacao_comercial: { authority: 40, validation: "reviewed", marketing: true, label: "Informação comercial" },
};
export const RAG_BLOCKED_TYPES: Record<string, string> = {
  objecao_do_cliente: "Objeção de cliente é dado do CRM, não conhecimento da base.",
  experiencia_individual: "Experiência individual não vira conhecimento geral.",
  afirmacao_nao_verificada: "Afirmação não verificada não entra na base: valide com uma fonte e classifique de novo.",
  informacao_conflitante: "Informação em conflito com a base precisa ser resolvida antes de entrar.",
  informacao_pessoal: "Informação pessoal de cliente nunca entra na base de conhecimento.",
  lacuna_de_conhecimento: "Lacuna não é conhecimento: escreva a resposta validada e classifique.",
};
/** Menor semelhança para tratar um texto como já existente na base. */
export const RAG_DUPLICATE = 0.8;

/** Dados pessoais no texto: e-mail, telefone, CPF/CNPJ ou o nome de um cliente das reuniões de origem. */
export function personalData(text: string, clientNames: string[] = []): string[] {
  const t = String(text ?? ""), out: string[] = [];
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(t)) out.push("e-mail");
  if (/(?:\+?55\s*)?\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}/.test(t)) out.push("telefone");
  if (/\d{3}\.?\d{3}\.?\d{3}-?\d{2}|\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/.test(t)) out.push("CPF ou CNPJ");
  const n = ` ${normName(t)} `;
  for (const c of clientNames) { const parts = normName(c).split(" ").filter((w) => w.length >= 3); if (parts.length >= 2 && n.includes(` ${parts[0]} ${parts[1]} `)) { out.push("nome de cliente"); break; } }
  return out;
}

export type RagExisting = { source_id: string; title: string; text: string; authority: number; validation: string; source_type: string };
export type RagPlanInput = {
  rec: { id: string; kind: string; status: string; version: number; title: string; product: string | null; classification: string | null; payload: any; evidence: any[] };
  existing: RagExisting[]; entities: Array<{ id: string; canonical_name: string }>; openConflicts: number; blockingRules: string[]; clientNames: string[]; reviewer: string; now: string;
};
/**
 * Plano de entrada de um conhecimento na base central. Devolve os bloqueios (sem eles, o que será gravado) seguindo os passos:
 * já existe? duplicado? entidades? tipo? conflito? fonte? evidências? Só o texto validado pela equipe é gravado — nunca a fala original.
 */
export function ragPlan(i: RagPlanInput) {
  const p = i.rec.payload ?? {}, bloqueios: string[] = [];
  const texto = String(p.texto_validado ?? "").trim(), fonte = String(p.fonte ?? "").trim(), tipo = String(i.rec.classification ?? "");
  if (i.rec.kind !== "knowledge") bloqueios.push("Só itens de conhecimento vão para a base central.");
  if (i.rec.status !== "aprovada") bloqueios.push("O item precisa estar aprovado por um administrador.");
  if (!RAG_TYPES[tipo]) bloqueios.push(RAG_BLOCKED_TYPES[tipo] ?? "Classifique o item como fato técnico validado ou informação comercial.");
  if (texto.length < 20) bloqueios.push("Falta o texto validado pela equipe (a fala da reunião não é gravada na base).");
  if (fonte.length < 5) bloqueios.push("Falta a fonte que comprova a informação (documento, laudo, ficha técnica ou responsável técnico).");
  const pessoais = personalData(`${texto} ${i.rec.title} ${fonte}`, i.clientNames);
  if (pessoais.length) bloqueios.push(`O texto contém dado pessoal (${pessoais.join(", ")}). Remova antes de publicar.`);
  const scored = i.existing.map((e) => ({ ...e, sim: Math.max(similarity(e.text, texto), similarity(e.title, texto)) })).sort((a, b) => b.sim - a.sim);
  const duplicado = scored.find((e) => e.sim >= RAG_DUPLICATE) ?? null;
  const relacionados = scored.filter((e) => e.sim >= 0.35 && e !== duplicado).slice(0, 5).map((e) => ({ source_id: e.source_id, titulo: e.title, tipo: e.source_type, semelhanca: Math.round(e.sim * 100) }));
  // Conflito: o item nasceu de uma contradição, existem conflitos abertos ou regras de bloqueio para a entidade.
  const emConflito = p.tipo === "informacao_conflitante" || i.openConflicts > 0 || i.blockingRules.length > 0;
  const resolvido = String(p.conflito_resolvido ?? "").trim().length >= 10;
  if (emConflito && !resolvido) bloqueios.push("Há conflito com a base (regra, conflito aberto ou contradição apontada na reunião). Descreva como foi resolvido antes de publicar.");
  const cfg = RAG_TYPES[tipo] ?? RAG_TYPES.informacao_comercial;
  const recordId = `${i.rec.id}:v${i.rec.version}`;
  return {
    pode: !bloqueios.length && !duplicado, bloqueios, duplicado: duplicado ? { source_id: duplicado.source_id, titulo: duplicado.title, semelhanca: Math.round(duplicado.sim * 100) } : null,
    relacionados, entidades: i.entities.map((e) => ({ id: e.id, nome: e.canonical_name })), em_conflito: emConflito, tipo, tipo_label: RAG_TYPES[tipo]?.label ?? null,
    source: {
      source_type: RI_RAG_SOURCE_TYPE, title: i.rec.title.slice(0, 200), source_system: RI_RAG_SYSTEM, source_record_id: recordId, language: "pt", authority_level: cfg.authority, validation_status: cfg.validation,
      validated_by: i.reviewer, validated_at: i.now, version: String(i.rec.version), is_official: false, is_marketing: cfg.marketing, raw_text: texto,
      // Evidências: só identificadores das reuniões e datas — nenhum nome, fala ou dado de cliente.
      metadata: { origem: "revenue_intelligence", recomendacao_id: i.rec.id, versao: i.rec.version, tipo, produto: i.rec.product, fonte, conflito_resolvido: resolvido ? String(p.conflito_resolvido).trim().slice(0, 600) : null, evidencias: (i.rec.evidence ?? []).slice(0, 12).map((e: any) => ({ reuniao_id: e?.id ?? null, data: e?.data ?? null })), frequencia: (i.rec.evidence ?? []).length },
    },
    chunk: { chunk_index: 0, chunk_text: `${i.rec.product ? i.rec.product + ": " : ""}${texto}\nFonte: ${fonte}`, language: "pt", authority_level: cfg.authority, validation_status: cfg.validation, metadata: { recomendacao_id: i.rec.id, versao: i.rec.version, tipo } },
  };
}
/** Palavras para conferir, depois de gravar, se a busca dos agentes devolve o item. */
export const retrievalQuery = (texto: string) => keywords(texto, 4).join(" ");

// ---------- busca híbrida de conteúdos ----------
export const CONTENT_VERDICTS = ["suficiente", "parcialmente_suficiente", "necessita_atualizacao", "nao_relacionado", "nao_encontrado", "validacao_tecnica"] as const;
export type ContentVerdict = (typeof CONTENT_VERDICTS)[number];
export type Hit = { tipo: string; titulo: string; ref: string | null; atualizado_em: string | null; oficial: boolean; vias: string[]; trecho?: string | null; semelhanca?: number | null };
/** Junta os resultados das várias buscas (título exato, entidade, texto, significado, Drive) sem repetir o mesmo material. */
export function mergeHits(lists: Hit[][], max = 12): Hit[] {
  const m = new Map<string, Hit>();
  for (const h of lists.flat()) {
    const k = normName(h.titulo).slice(0, 120); if (!k) continue;
    const cur = m.get(k);
    if (!cur) m.set(k, { ...h, vias: [...new Set(h.vias)] });
    else { cur.vias = [...new Set([...cur.vias, ...h.vias])]; cur.trecho ||= h.trecho ?? null; cur.oficial ||= h.oficial; cur.ref ||= h.ref; cur.atualizado_em ||= h.atualizado_em; cur.semelhanca = Math.max(cur.semelhanca ?? 0, h.semelhanca ?? 0) || null; }
  }
  return [...m.values()].sort((a, b) => b.vias.length - a.vias.length || (b.semelhanca ?? 0) - (a.semelhanca ?? 0)).slice(0, max);
}
/** Palavras do assunto da dúvida, sem as do nome do produto: um material não serve só por citar o produto. */
export function subjectWords(need: string, product: string | null): string[] {
  const prod = new Set(keywords(product ?? "", 12));
  return keywords(need, 10).filter((w) => !prod.has(w));
}
const OLD_MS = 730 * 86400_000;
/**
 * Classificação sem IA: nunca diz "suficiente". Suficiente exige que alguém (ou a avaliação pedida pelo administrador)
 * confira o conteúdo do material contra a dúvida.
 */
export function contentVerdict(need: { origem: string; texto: string; produto: string | null }, hits: Hit[], now: Date) {
  const fontes = (xs: Hit[]) => xs.slice(0, 6).map((h) => ({ titulo: h.titulo, tipo: h.tipo, ref: h.ref, vias: h.vias, atualizado_em: h.atualizado_em }));
  if (need.origem === "afirmacao_tecnica") return { classificacao: "validacao_tecnica" as ContentVerdict, justificativa: "Afirmação técnica dita em reunião: precisa de validação técnica antes de qualquer conteúdo.", fontes: fontes(hits), avaliado_por: "regra" };
  if (!hits.length) return { classificacao: "nao_encontrado" as ContentVerdict, justificativa: "Nenhum material encontrado na base técnica, nos artigos, vídeos, documentos do catálogo ou no Drive.", fontes: [], avaliado_por: "regra" };
  const words = subjectWords(need.texto, need.produto), minimo = Math.min(2, Math.max(1, words.length));
  const covers = (h: Hit) => { const t = ` ${normName(`${h.titulo} ${h.trecho ?? ""}`)} `; return words.filter((w) => t.includes(w)).length >= minimo || (h.vias.includes("significado") && (h.semelhanca ?? 0) >= 0.7); };
  const rel = words.length ? hits.filter(covers) : [];
  if (!rel.length) return { classificacao: "nao_relacionado" as ContentVerdict, justificativa: `Os ${hits.length} materiais encontrados citam o produto, mas nenhum trata do assunto da dúvida${words.length ? ` (${words.slice(0, 4).join(", ")})` : ""}.`, fontes: fontes(hits), avaliado_por: "regra" };
  const dated = rel.filter((h) => h.atualizado_em);
  if (dated.length === rel.length && dated.every((h) => now.getTime() - new Date(h.atualizado_em as string).getTime() > OLD_MS)) return { classificacao: "necessita_atualizacao" as ContentVerdict, justificativa: `${rel.length === 1 ? "O material que trata do assunto tem" : `Os ${rel.length} materiais que tratam do assunto têm`} mais de dois anos sem atualização.`, fontes: fontes(rel), avaliado_por: "regra" };
  return { classificacao: "parcialmente_suficiente" as ContentVerdict, justificativa: `${rel.length} ${rel.length === 1 ? "material trata" : "materiais tratam"} do assunto. Falta conferir se o conteúdo responde à dúvida por inteiro (avaliação do conteúdo ou conferência da equipe).`, fontes: fontes(rel), avaliado_por: "regra" };
}
/** Resultado da avaliação do conteúdo (IA pedida pelo administrador): só aceita as classes conhecidas e as fontes realmente enviadas. */
export function evalVerdict(out: any, hits: Hit[]) {
  const cls = (CONTENT_VERDICTS as readonly string[]).includes(out?.classificacao) && out.classificacao !== "validacao_tecnica" ? out.classificacao as ContentVerdict : "parcialmente_suficiente";
  const known = new Map(hits.map((h) => [normName(h.titulo), h]));
  const por = (Array.isArray(out?.por_conteudo) ? out.por_conteudo : []).map((x: any) => ({ h: known.get(normName(x?.titulo)), responde: ["sim", "parcial", "nao"].includes(x?.responde) ? x.responde : "nao", motivo: String(x?.motivo ?? "").slice(0, 300) })).filter((x: any) => x.h);
  // "Suficiente" só vale quando pelo menos um material enviado responde por inteiro.
  const final = cls === "suficiente" && !por.some((x: any) => x.responde === "sim") ? "parcialmente_suficiente" : !hits.length ? "nao_encontrado" : cls;
  return { classificacao: final as ContentVerdict, justificativa: String(out?.justificativa ?? "").slice(0, 600), fontes: por.map((x: any) => ({ titulo: x.h.titulo, tipo: x.h.tipo, ref: x.h.ref, vias: x.h.vias, atualizado_em: x.h.atualizado_em, responde: x.responde, motivo: x.motivo })), avaliado_por: "avaliacao_do_conteudo" };
}
