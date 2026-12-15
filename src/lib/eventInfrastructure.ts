// Rótulos e regras de apresentação do painel de infraestrutura dos eventos.
// As decisões (o que existe, o que falta) vêm do servidor; aqui só há texto e conversões.

export const EVENT_PHASES = [
  { key: "criacao", label: "Criação" },
  { key: "planejamento", label: "Planejamento" },
  { key: "infraestrutura", label: "Infraestrutura" },
  { key: "programacao", label: "Programação" },
  { key: "divulgacao", label: "Divulgação" },
  { key: "pre_evento", label: "Pré-evento" },
  { key: "execucao", label: "Execução" },
  { key: "pos_evento", label: "Pós-evento" },
  { key: "conversao_comercial", label: "Conversão comercial" },
  { key: "inteligencia_encerramento", label: "Inteligência e encerramento" },
] as const;

export const PHASE_STATUS = [
  { value: "nao_iniciada", label: "Não iniciada" },
  { value: "em_andamento", label: "Em andamento" },
  { value: "concluida", label: "Concluída" },
  { value: "bloqueada", label: "Bloqueada" },
] as const;

export type ResourceState = "nao_aplicavel" | "pendente" | "configurado" | "em_validacao" | "homologado" | "erro";

export const RESOURCE_STATES: Record<ResourceState, { label: string; className: string }> = {
  nao_aplicavel: { label: "Não aplicável", className: "bg-muted text-muted-foreground border-border" },
  pendente: { label: "Pendente", className: "bg-amber-100 text-amber-900 border-amber-300" },
  configurado: { label: "Configurado", className: "bg-sky-100 text-sky-900 border-sky-300" },
  em_validacao: { label: "Em validação", className: "bg-violet-100 text-violet-900 border-violet-300" },
  homologado: { label: "Homologado", className: "bg-emerald-100 text-emerald-900 border-emerald-300" },
  erro: { label: "Erro", className: "bg-red-100 text-red-900 border-red-300" },
};

export const RESOURCE_LABELS: Record<string, string> = {
  cadastro: "Cadastro do evento",
  drive: "Google Drive",
  formularios: "Formulários",
  landing: "Landing page",
  links: "Links rastreáveis",
  qr_codes: "QR Codes",
  campanhas: "Campanhas",
  palestrantes: "Palestrantes",
  programacao: "Programação",
  tv: "TV",
  comunidade: "Comunidade",
  brindes: "Brindes e benefícios",
  indicadores: "Indicadores",
  planejamento: "Planejamento",
  fases: "Fases",
};

/** Situações que só uma pessoa pode marcar; "Configurado", "Pendente" e "Erro" são sempre detectadas. */
export const MANUAL_STATE_OPTIONS = [
  { value: "auto", label: "Automático" },
  { value: "nao_aplicavel", label: "Não aplicável" },
  { value: "em_validacao", label: "Em validação" },
  { value: "homologado", label: "Homologado" },
] as const;

export const FORM_PURPOSE_LABELS: Record<string, string> = {
  feira_evento: "Cadastro de leads",
  kol_expansao: "KOL Expansão",
  distribuicao: "Distribuição",
};

export const RESULT_LABELS: Record<string, string> = {
  created: "Criado",
  skipped: "Já existia",
  pending: "Pendente",
  error: "Erro",
  ok: "Registrado",
};

/** Mesma regra do servidor para sugerir o endereço enquanto a pessoa digita. */
export function normalizeEventSlug(input: string): string {
  return (input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[ºª]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isValidEventSlug(slug: string): boolean {
  return slug.length > 0 && slug.length <= 120 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug);
}

/** Uma linha por item; linhas vazias são ignoradas. */
export function linesToList(text: string): string[] {
  return (text || "").split("\n").map((l) => l.trim()).filter(Boolean);
}

export function listToLines(list: unknown): string {
  return Array.isArray(list) ? list.filter((x) => typeof x === "string").join("\n") : "";
}

/** Orçamento em formato brasileiro ("12.500,50"). Vazio ou inválido fica sem valor, nunca zero. */
export function parseBudget(text: string): number | null {
  const raw = (text || "").trim();
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d.,-]/g, "");
  const normalized = cleaned.includes(",") || /^\d{1,3}(\.\d{3})+$/.test(cleaned)
    ? cleaned.replace(/\./g, "").replace(",", ".")
    : cleaned;
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100) / 100;
}

export function formatBudget(value: number | null | undefined): string {
  return value == null ? "" : value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
