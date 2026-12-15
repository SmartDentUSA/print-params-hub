// Regras puras dos Casos clínicos, compartilhadas entre a função `clinical-cases` e as telas
// (src/lib/clinicalCases.ts reexporta este arquivo). Sem imports: roda no Deno e no navegador.

export const CC_DRIVE_ROOT_ID = "1O-TnzepSuVqshoIc1_7iy0QJlfEuxi-B";
export const CC_CATEGORY_ID = "67b81704-64f8-4739-b79f-24f46f70752c"; // D • Casos Clínicos
export const CC_FOLDER_CASES = "Casos clínicos";
export const CC_FOLDER_BEYOND = "Imagens BEYOND DIGITAL";

export const CC_SPECIALTIES = [
  "Dentística", "Prótese dentária", "Implantodontia", "Ortodontia", "Endodontia", "Periodontia", "Odontopediatria",
  "Cirurgia odontológica", "Cirurgia bucomaxilofacial", "DTM", "Oclusão", "Reabilitação oral", "Odontologia estética",
  "Laboratório de prótese dentária", "Odontologia digital", "Multidisciplinar", "Outras",
] as const;

export const CC_CLINICAL_STATUS = {
  em_planejamento: "Em planejamento", em_tratamento: "Em tratamento", resultado_provisorio: "Resultado provisório",
  concluido: "Tratamento concluído", em_acompanhamento: "Em acompanhamento",
} as const;
export type CcClinicalStatus = keyof typeof CC_CLINICAL_STATUS;
/** Casos já executados: exigem data de execução para publicar. */
export const CC_EXECUTED_STATUS: CcClinicalStatus[] = ["resultado_provisorio", "concluido", "em_acompanhamento"];

export const CC_EDITORIAL_STATUS = {
  rascunho: "Rascunho", submetido: "Submetido", em_revisao: "Em revisão", aguardando_ajustes: "Aguardando ajustes",
  aguardando_autor: "Aguardando aprovação do autor", aprovado: "Aprovado", publicado: "Publicado",
  arquivado: "Arquivado", despublicado: "Despublicado",
} as const;
export type CcEditorialStatus = keyof typeof CC_EDITORIAL_STATUS;

export const CC_AUTHOR_ROLES = {
  autor_principal: "Autor principal", coautor: "Coautor", responsavel_clinico: "Responsável clínico",
  responsavel_laboratorial: "Responsável laboratorial", responsavel_planejamento: "Responsável pelo planejamento digital",
  colaborador: "Colaborador",
} as const;
export type CcAuthorRole = keyof typeof CC_AUTHOR_ROLES;

export const CC_VIEW_TYPES = {
  principal: "Fotografia principal", frontal: "Vista frontal", lateral_direita: "Lateral direita", lateral_esquerda: "Lateral esquerda",
  oclusal_superior: "Oclusal superior", oclusal_inferior: "Oclusal inferior", sorriso: "Sorriso", macro: "Macrofotografia",
  radiografia: "Radiografia", tomografia: "Tomografia", escaneamento: "Escaneamento intraoral", modelo_digital: "Modelo digital",
  planejamento_digital: "Planejamento digital", cad: "Design CAD", simulacao: "Simulação / Mock-up", exame: "Exame complementar",
  outra: "Outra imagem",
} as const;
export type CcViewType = keyof typeof CC_VIEW_TYPES;

/** Seção do caso → subpasta do Drive (seção 22 e 23 do projeto). */
export const CC_SECTIONS = {
  inicial: { label: "Situação inicial", folder: "01 — Situação inicial" },
  planejamento: { label: "Planejamento", folder: "02 — Planejamento" },
  etapa: { label: "Step by step", folder: "03 — Step by step" },
  resultado: { label: "Resultado", folder: "04 — Resultado final" },
  acompanhamento: { label: "Acompanhamento", folder: "05 — Acompanhamento" },
  capa: { label: "Capa editorial", folder: "06 — Capa editorial" },
  derivado: { label: "Materiais derivados", folder: "07 — Materiais derivados" },
} as const;
export type CcSection = keyof typeof CC_SECTIONS;

/* ───────────── Vídeos (por link; o arquivo fica na plataforma de vídeo) ───────────── */

export const CC_VIDEO_SECTIONS = ["inicial", "planejamento", "etapa", "resultado"] as const;
export type CcVideoSection = typeof CC_VIDEO_SECTIONS[number];
export interface CcVideo { panda_id?: string; panda_folder_id?: string; panda_status?: string | null; original_filename?: string | null; id: string; url: string; title?: string | null; description?: string | null; section: CcVideoSection; step_id?: string | null }
export interface CcVideoEmbed { provider: "YouTube" | "Vimeo" | "Panda Video" | "Instagram" | "Vídeo"; embed_url: string | null }

/** Reconhece o endereço do vídeo. Devolve null quando não é um endereço https válido; `embed_url` null = só link (sem player). */
export function ccVideoEmbed(raw: string | null | undefined): CcVideoEmbed | null {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^www\.|^m\./, "").toLowerCase();
  const idOk = (v: string | null | undefined) => (v && /^[\w-]{6,64}$/.test(v) ? v : null);
  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    const id = idOk(host === "youtu.be" ? parts[0] : u.searchParams.get("v") ?? (["embed", "shorts", "live"].includes(parts[0]) ? parts[1] : null));
    return { provider: "YouTube", embed_url: id ? `https://www.youtube.com/embed/${id}` : null };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = u.pathname.split("/").filter(Boolean).find((p) => /^\d{6,12}$/.test(p));
    return { provider: "Vimeo", embed_url: id ? `https://player.vimeo.com/video/${id}` : null };
  }
  if (/^player-vz-[\w-]+\.tv\.pandavideo\.com(\.br)?$/.test(host)) {
    const id = idOk(u.searchParams.get("v"));
    return { provider: "Panda Video", embed_url: id ? `https://${host}/embed/?v=${id}` : null };
  }
  if (host === "instagram.com") return { provider: "Instagram", embed_url: null };
  return { provider: "Vídeo", embed_url: null };
}

export const CC_WORKFLOW_SUGGESTIONS = [
  "Digitalização e aquisição de dados", "Planejamento e desenho CAD", "Preparação CAM", "Manufatura", "Limpeza", "Pós-cura",
  "Acabamento e caracterização", "Prova clínica", "Instalação", "Acompanhamento",
];

export const CC_RESULT_ASPECTS = ["Estético", "Funcional", "Oclusal", "Recuperação anatômica", "Conforto", "Saúde bucal", "Outros"];
export const CC_RESULT_STATUS = { provisorio: "Provisório", definitivo: "Definitivo", em_acompanhamento: "Em acompanhamento" } as const;

export const CC_FOLLOWUP_PERIODS = [
  { label: "7 dias", days: 7 }, { label: "15 dias", days: 15 }, { label: "30 dias", days: 30 }, { label: "60 dias", days: 60 },
  { label: "90 dias", days: 90 }, { label: "6 meses", months: 6 }, { label: "1 ano", months: 12 }, { label: "2 anos", months: 24 },
  { label: "3 anos", months: 36 }, { label: "4 anos", months: 48 }, { label: "5 anos", months: 60 }, { label: "10 anos", months: 120 },
  { label: "15 anos", months: 180 }, { label: "20 anos", months: 240 },
] as { label: string; days?: number; months?: number }[];

export const CC_FOLLOWUP_CONDITIONS = {
  sem_alteracao: "Sem alteração observada", alteracao: "Alteração observada", intervencao: "Necessidade de intervenção",
} as const;
export const CC_FOLLOWUP_EVENTS = { manutencao: "Manutenção", reparo: "Reparo", substituicao: "Substituição", nova_intervencao: "Nova intervenção", intercorrencia: "Intercorrência" } as const;

export const CC_ASPECTS = [
  "Estabilidade de cor", "Alteração cromática", "Brilho", "Textura", "Integridade estrutural", "Fraturas", "Trincas", "Desgaste",
  "Adaptação marginal", "Anatomia", "Contatos proximais", "Oclusão", "Retenção", "Condição periodontal", "Condição peri-implantar",
  "Estabilidade radiográfica", "Evolução ortodôntica", "Conforto", "Função", "Higienização", "Manutenção",
];
/** Nenhum aspecto nasce avaliado: o padrão é sempre "não avaliado". */
export const CC_ASPECT_STATES = {
  nao_avaliado: "Não avaliado", nao_aplicavel: "Não aplicável", sem_alteracao: "Sem alteração observada",
  alteracao: "Alteração observada", intervencao: "Necessidade de intervenção",
} as const;

export const CC_AUTHORIZATIONS = {
  paciente: "Autorização do paciente", veracidade: "Veracidade das informações",
  dados_pessoais: "Remoção de dados pessoais desnecessários", curadoria: "Autorização para curadoria editorial",
  educacional: "Autorização para utilização educacional", publicacao: "Autorização para publicação nos canais definidos",
  imagem_profissional: "Autorização para utilização da imagem profissional", derivados: "Autorização para materiais derivados",
} as const;
export type CcAuthorizationKey = keyof typeof CC_AUTHORIZATIONS;
/** Sem estas, o caso não é publicado. */
export const CC_REQUIRED_AUTHORIZATIONS: CcAuthorizationKey[] = ["paciente", "veracidade", "dados_pessoais", "publicacao"];

export const CC_STEPS = [
  { key: "autor", n: "01", label: "Autor" }, { key: "identificacao", n: "02", label: "Identificação" },
  { key: "inicial", n: "03", label: "Situação inicial" }, { key: "planejamento", n: "04", label: "Planejamento" },
  { key: "etapas", n: "05", label: "Step by step" }, { key: "resultado", n: "06", label: "Resultado" },
  { key: "acompanhamento", n: "07", label: "Acompanhamento" }, { key: "conclusao", n: "08", label: "Conclusão" },
  { key: "seo", n: "09", label: "SEO e publicação" },
] as const;
export type CcStepKey = typeof CC_STEPS[number]["key"];

/** Modalidades do mesmo cadastro. "step" documenta só o processo de uso dos produtos (ex.: caracterização), sem paciente. */
export const CC_MODES = { rapido: "Caso rápido", completo: "Caso completo", step: "Step by step" } as const;
export type CcMode = keyof typeof CC_MODES;
const STEP_MODE_KEYS: CcStepKey[] = ["autor", "identificacao", "etapas"];
/** Etapas da janela em cada modalidade; no step by step são três, renumeradas de 01 a 03. */
export function ccVisibleSteps(mode: string | null | undefined): { key: CcStepKey; n: string; label: string }[] {
  if (mode === "step") return CC_STEPS.filter((s) => STEP_MODE_KEYS.includes(s.key)).map((s, i) => ({ ...s, n: String(i + 1).padStart(2, "0") }));
  return CC_STEPS.filter((s) => mode !== "rapido" || s.key !== "acompanhamento").map((s) => ({ ...s }));
}
/** No step by step não há paciente: bastam a veracidade e a autorização de publicação. */
export const CC_STEP_REQUIRED_AUTHORIZATIONS: CcAuthorizationKey[] = ["veracidade", "publicacao"];

/* ───────────── Datas com precisão declarada (dia, mês/ano ou só ano) ───────────── */

export type CcPrecision = "dia" | "mes" | "ano";
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** Aceita AAAA, AAAA-MM ou AAAA-MM-DD; devolve null para qualquer outra coisa (nunca completa a data). */
export function ccDatePrecision(value: string | null | undefined): CcPrecision | null {
  const v = String(value ?? "").trim();
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(v);
  if (!m) return null;
  const y = +m[1], mo = m[2] ? +m[2] : null, d = m[3] ? +m[3] : null;
  if (y < 1950 || y > 2100) return null;
  if (mo !== null && (mo < 1 || mo > 12)) return null;
  if (d !== null) {
    const dt = new Date(Date.UTC(y, mo! - 1, d));
    if (dt.getUTCMonth() !== mo! - 1 || dt.getUTCDate() !== d) return null;
    return "dia";
  }
  return mo !== null ? "mes" : "ano";
}

export function ccFormatDate(value: string | null | undefined): string {
  const p = ccDatePrecision(value);
  if (!p) return "";
  const [y, m, d] = String(value).split("-");
  if (p === "ano") return y;
  if (p === "mes") return `${MONTHS[+m - 1]} de ${y}`;
  return `${d}/${m}/${y}`;
}

/** Primeiro dia do período informado, só para ordenar e calcular intervalos aproximados. */
function anchor(value: string): Date {
  const [y, m, d] = value.split("-");
  return new Date(Date.UTC(+y, m ? +m - 1 : 0, d ? +d : 1));
}

/** Tempo decorrido entre duas datas, em palavras; "" quando não dá para calcular. */
export function ccElapsed(from: string | null | undefined, to: string | null | undefined): string {
  const pf = ccDatePrecision(from), pt = ccDatePrecision(to);
  if (!pf || !pt) return "";
  const a = anchor(String(from)), b = anchor(String(to));
  if (b < a) return "";
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (pf === "dia" && pt === "dia" && b.getUTCDate() < a.getUTCDate()) months -= 1;
  const approx = pf !== "dia" || pt !== "dia" ? "cerca de " : "";
  if (pf === "ano" || pt === "ano") {
    const years = b.getUTCFullYear() - a.getUTCFullYear();
    return years <= 0 ? "menos de 1 ano" : `${approx}${years} ${years === 1 ? "ano" : "anos"}`;
  }
  if (months >= 12) {
    const years = Math.floor(months / 12), rest = months % 12;
    return `${approx}${years} ${years === 1 ? "ano" : "anos"}${rest ? ` e ${rest} ${rest === 1 ? "mês" : "meses"}` : ""}`;
  }
  if (months >= 1) return `${approx}${months} ${months === 1 ? "mês" : "meses"}`;
  if (pf !== "dia" || pt !== "dia") return "menos de 1 mês";
  const days = Math.round((b.getTime() - a.getTime()) / 86400000);
  return `${days} ${days === 1 ? "dia" : "dias"}`;
}

export interface CcDates {
  avaliacao?: string | null; inicio?: string | null; execucao?: string | null; instalacao?: string | null;
  conclusao?: string | null; resultado_imediato?: string | null; proximo_acompanhamento?: string | null;
}
/** Referência do acompanhamento: conclusão, senão instalação, senão execução. */
export function ccReferenceDate(d: CcDates | null | undefined): string | null {
  return [d?.conclusao, d?.instalacao, d?.execucao].find((v) => ccDatePrecision(v)) ?? null;
}

/** Acompanhamento efetivamente documentado: até a última avaliação registrada, nunca a idade do caso. */
export function ccDocumentedFollowup(dates: CcDates | null | undefined, followups: { evaluated_on?: string | null }[]): { last: string | null; label: string } {
  const ref = ccReferenceDate(dates);
  const valid = followups.map((f) => f.evaluated_on).filter((v): v is string => !!ccDatePrecision(v)).sort((a, b) => anchor(a).getTime() - anchor(b).getTime());
  const last = valid[valid.length - 1] ?? null;
  return { last, label: ref && last ? ccElapsed(ref, last) : "" };
}

/* ───────────── Nomes, slugs e pastas ───────────── */

export function ccSlug(text: string, max = 80): string {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/g, "");
}

/** Nome de arquivo para organização e publicação: minúsculas, hífens, sem acentos, sem dados de paciente ou negócio. */
export function ccOptimizedFilename(parts: (string | null | undefined)[], ext: string, index?: number): string {
  const base = ccSlug(parts.filter(Boolean).join(" "), 90) || "imagem-caso-clinico";
  const clean = String(ext || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  return `${base}${index && index > 1 ? `-${index}` : ""}.${clean}`;
}

const folderSafe = (s: string) => String(s || "").replace(/[\/\\]/g, "-").replace(/\s+/g, " ").trim();
/** "Nome completo — ID negócio"; sem negócio, usa o identificador interno e a pendência fica registrada. */
export function ccProfessionalFolder(name: string, businessId: string | null | undefined, leadId: string): { name: string; pending: boolean } {
  const biz = String(businessId ?? "").trim();
  return { name: folderSafe(`${name || "Profissional"} — ${biz || leadId.slice(0, 8)}`), pending: !biz };
}
export const ccCaseFolder = (code: string, title: string) => folderSafe(`${code} — ${title || "Caso clínico"}`).slice(0, 120);
export const ccStepFolder = (position: number, title: string) => folderSafe(`${String(position).padStart(2, "0")} — ${title || "Etapa"}`).slice(0, 100);
export function ccFollowupFolder(evaluatedOn: string, reference: string | null): string {
  const elapsed = ccElapsed(reference, evaluatedOn).replace(/^cerca de /, "");
  return folderSafe(`${evaluatedOn}${elapsed ? ` — ${elapsed}` : ""}`);
}

/* ───────────── Fluxo editorial ───────────── */

const TRANSITIONS: Record<CcEditorialStatus, CcEditorialStatus[]> = {
  rascunho: ["submetido"], submetido: ["em_revisao", "aguardando_ajustes", "rascunho"],
  em_revisao: ["aguardando_ajustes", "aguardando_autor", "aprovado"], aguardando_ajustes: ["submetido", "em_revisao"],
  aguardando_autor: ["aprovado", "aguardando_ajustes"], aprovado: ["publicado", "em_revisao"],
  publicado: ["despublicado", "arquivado"], despublicado: ["publicado", "arquivado", "em_revisao"], arquivado: ["rascunho"],
};
/** Aprovar, publicar e despublicar são atos de administrador. */
const ADMIN_ONLY: CcEditorialStatus[] = ["aprovado", "publicado", "despublicado"];
export function ccNextStatuses(current: CcEditorialStatus, isAdmin: boolean): CcEditorialStatus[] {
  return (TRANSITIONS[current] ?? []).filter((s) => isAdmin || !ADMIN_ONLY.includes(s));
}
export const ccCanTransition = (from: CcEditorialStatus, to: CcEditorialStatus, isAdmin: boolean) => ccNextStatuses(from, isAdmin).includes(to);

export interface CcMediaLite { section: string; is_primary?: boolean | null; pair_key?: string | null; pair_side?: string | null; status?: string | null }
export interface CcCaseLite {
  title?: string | null; specialty?: string | null; clinical_status?: string | null; dates?: CcDates | null;
  initial?: Record<string, any> | null; result?: Record<string, any> | null; authorizations?: Record<string, any> | null;
  authors?: { role: string }[]; media?: CcMediaLite[]; mode?: string | null;
  steps?: { title?: string | null; description?: string | null }[];
}

/** O que impede a publicação. Lista vazia = pode publicar. */
export function ccPublishBlockers(c: CcCaseLite): string[] {
  const out: string[] = [];
  if (c.mode === "step") {
    if (!String(c.title ?? "").trim()) out.push("Informe o título do step by step.");
    if (!(c.authors ?? []).some((a) => a.role === "autor_principal")) out.push("Defina o autor principal.");
    if (!(c.steps ?? []).some((s) => String(s.title ?? "").trim() && String(s.description ?? "").trim())) out.push("Adicione ao menos uma etapa com título e descrição.");
    const live = (c.media ?? []).filter((m) => m.status !== "removed");
    if (live.some((m) => m.section === "resultado" && m.is_primary) && !live.some((m) => m.section === "inicial" && m.is_primary)) out.push("Para a comparação antes e depois, envie a fotografia principal do antes.");
    for (const key of CC_STEP_REQUIRED_AUTHORIZATIONS) if (c.authorizations?.[key] !== true) out.push(`Falta registrar: ${CC_AUTHORIZATIONS[key]}.`);
    return out;
  }
  if (!String(c.title ?? "").trim()) out.push("Informe o título do caso.");
  if (!String(c.specialty ?? "").trim()) out.push("Informe a especialidade principal.");
  if (!(c.authors ?? []).some((a) => a.role === "autor_principal")) out.push("Defina o autor principal.");
  const executed = CC_EXECUTED_STATUS.includes(c.clinical_status as CcClinicalStatus);
  if (executed && !ccDatePrecision(c.dates?.execucao)) out.push("Informe a data de execução do caso (dia, mês e ano ou somente ano).");
  const media = (c.media ?? []).filter((m) => m.status !== "removed");
  const hasAfter = media.some((m) => m.section === "resultado" && m.is_primary);
  const hasBefore = media.some((m) => m.section === "inicial" && m.is_primary);
  if (hasAfter && !hasBefore) out.push("Para a comparação antes e depois, envie a fotografia principal inicial.");
  for (const key of CC_REQUIRED_AUTHORIZATIONS) {
    if (c.authorizations?.[key] !== true) out.push(`Falta registrar: ${CC_AUTHORIZATIONS[key]}.`);
  }
  return out;
}

/** Campos essenciais do caso rápido ainda vazios (aviso, não bloqueia salvar rascunho). */
export function ccQuickMissing(c: CcCaseLite): string[] {
  const out: string[] = [];
  const has = (v: unknown) => String(v ?? "").trim().length > 0;
  if (!(c.authors ?? []).some((a) => a.role === "autor_principal")) out.push("Autor");
  if (!has(c.title)) out.push("Título");
  if (!has(c.specialty)) out.push("Especialidade");
  if (!ccDatePrecision(c.dates?.execucao)) out.push("Data de execução");
  if (!has(c.initial?.queixa)) out.push("Queixa principal");
  if (!has(c.initial?.condicao)) out.push("Condição inicial");
  const media = (c.media ?? []).filter((m) => m.status !== "removed");
  if (!media.some((m) => m.section === "inicial")) out.push("Fotografia inicial");
  if (!has(c.result?.descricao)) out.push("Resultado clínico");
  if (!media.some((m) => m.section === "resultado")) out.push("Fotografia final");
  return out;
}

export interface CcProductRef { id?: string | null; name: string; brand?: string | null; category?: string | null; external?: boolean; image_url?: string | null; url?: string | null }
/** Produtos do caso sem repetição, na ordem em que aparecem nas etapas. */
export function ccConsolidateProducts(steps: { products?: CcProductRef[] | null }[]): CcProductRef[] {
  const seen = new Set<string>(); const out: CcProductRef[] = [];
  for (const s of steps) for (const p of s.products ?? []) {
    const key = p.id ? `id:${p.id}` : `n:${ccSlug(p.name)}`;
    if (!p.name?.trim() || seen.has(key)) continue;
    seen.add(key); out.push(p);
  }
  return out;
}

/** Meta description factual a partir do que foi preenchido; nunca acrescenta resultado ou produto. */
export function ccMetaDescription(c: { title?: string | null; specialty?: string | null; procedure?: string | null; summary?: string | null; mode?: string | null }, followupLabel = ""): string {
  const base = String(c.summary ?? "").trim() || (c.mode === "step" ? [`Step by step: ${c.title || ""}.`, "Etapas, produtos e tecnologias documentados."] : [
    c.procedure ? `Caso clínico de ${c.specialty || "odontologia"}: ${c.procedure}.` : `Caso clínico de ${c.specialty || "odontologia"}: ${c.title || ""}.`,
    "Situação inicial, planejamento, etapas e resultado documentados.",
    followupLabel ? `Acompanhamento de ${followupLabel.replace(/^cerca de /, "")}.` : "",
  ]).filter(Boolean).join(" ");
  const clean = base.replace(/\s+/g, " ").trim();
  return clean.length <= 160 ? clean : `${clean.slice(0, 157).replace(/\s+\S*$/, "")}...`;
}
