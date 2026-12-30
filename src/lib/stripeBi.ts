// BI Stripe RMS (exocad DentalCAD e exoplan): formatos devolvidos pelo banco e regras de tela.
// O valor baixado vem sempre da cobrança paga (uma vez por fatura); valor de tabela, planilha e
// pendências ficam em indicadores próprios e nunca são somados a ele.

export type BiFamily = "dentalcad" | "exoplan" | "desconhecido";
export type ChargeType = "ativacao" | "primeira_mensalidade" | "renovacao" | "trial_zero" | "desconhecido";

export interface BiTypeRow { family: string; charge_type: string; invoices: number; amount_paid: number | null; nominal_amount: number | null; discount_amount: number | null; with_checkout: number }
export interface BiReviewRow { reconciliation: string; invoices: number; amount_paid: number | null }
export interface BiCoverageRow {
  family: string; charge_kind: string; units: number; placeholders: number; lead_valido: number; pagamento_comprovado: number;
  data_venda: number; vendedor: number; id_dongle: number; numero_rms: number; id_smartdent: number; pre_ativacao_data: number;
  ativacao_concluida: number; ativacao_data: number; instalacao_data: number; assinatura_exata: number; assinatura_unica_no_lead: number;
  identificador_em_outro_lead: number;
}
export interface BiOverview {
  by_type: BiTypeRow[];
  review: BiReviewRow[];
  review_all: BiReviewRow[];
  months: Array<{ paid_month: string; invoices: number; amount_paid: number | null }>;
  failures: { events: number; invoices: number; linked: number; unlinked: number } | null;
  lifecycle: Array<{ event_type: string; events: number; linked: number; unlinked: number }>;
  subscriptions: Array<{ family: string; status: string; n: number }>;
  units_nominal: Array<{ family: string; units: number; valor_tabela: number | null }>;
  coverage: BiCoverageRow[];
  sheet: Array<{ status: string; review_reason: string; rows: number; amount: number | null }>;
}

/** Fatos derivados de uma unidade de licença (mesma leitura usada na ficha do lead). */
export interface UnitFacts {
  unit_id: string;
  family: string | null;
  charge_kind: string;
  product_name: string | null;
  unit_index: number;
  units_in_checkout: number;
  placeholder: boolean;
  paid_at: string | null;
  paid_at_fonte: "fatura" | "checkout" | null;
  valor_tabela_unidade: number | null;
  pago_unidade: number | null;
  desconto_unidade: number | null;
  charge_type: string | null;
  conciliacao: string | null;
  data_venda: string | null;
  data_venda_fonte: string | null;
  vendedor_informado: string | null;
  vendedor_fonte: string | null;
  stripe_seller_id: string | null;
  vendedor_nome?: string | null;
  id_dongle: string | null;
  numero_rms: string | null;
  id_smartdent: string | null;
  identificador_em_outro_lead: boolean;
  pre_ativacao_data: string | null;
  pre_ativacao_status: string | null;
  ativacao_status: string | null;
  ativacao_data: string | null;
  ativacao_prevista: string | null;
  ativacao_prevista_igual_compra: boolean;
  instalacao_data: string | null;
  instalacao_fonte: string | null;
  mensalidade_data: string | null;
  mensalidade_status: string | null;
  verificado: boolean | null;
  hw_suficiente: boolean | null;
  versoes_piratas: boolean | null;
  ativo: boolean | null;
  assinatura_vinculo: "exata" | "unica_no_lead" | "multiplas" | "sem_assinatura" | "sem_base";
  assinatura_status: string | null;
  assinatura_vencimento: string | null;
  assinatura_cancela_no_fim: boolean | null;
  assinatura_cancelada_em: string | null;
  mensalidades_pagas: number | null;
  primeira_mensalidade_paga_em: string | null;
  ultima_mensalidade_paga_em: string | null;
  ultima_mensalidade_valor: number | null;
  trials_zero: number | null;
}

export interface LedgerPayment { paid_at: string; family: string | null; offer: string | null; charge_type: string; amount_paid: number | null; nominal_amount: number | null; discount_amount: number | null }

export const FAMILY_LABEL: Record<string, string> = { dentalcad: "exocad DentalCAD RMS", exoplan: "exoplan RMS", desconhecido: "Produto não identificado" };
export const CHARGE_LABEL: Record<string, string> = {
  ativacao: "Ativação", primeira_mensalidade: "1ª mensalidade", renovacao: "Renovação", trial_zero: "Avaliação gratuita (R$ 0)", desconhecido: "Não classificado",
};
export const REVIEW_LABEL: Record<string, string> = {
  sem_lead: "Pagas sem lead identificado", sem_historico: "Pagas sem registro no histórico", historico_duplicado: "Com registro repetido no histórico",
};
export const SHEET_REASON_LABEL: Record<string, string> = {
  sem_vinculo_comprovado: "Sem correspondência comprovada", possivel_duplicata: "Possível linha repetida", natureza_indeterminada: "Valor sem cobrança correspondente",
};
export const SUBSCRIPTION_LINK_LABEL: Record<string, string> = {
  exata: "Assinatura desta licença",
  unica_no_lead: "Única assinatura do cliente neste produto (não comprovada por licença)",
  multiplas: "Cliente com mais de uma assinatura neste produto: sem vínculo por licença",
  sem_assinatura: "Sem assinatura registrada",
  sem_base: "Sem dados para vincular assinatura",
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

export interface FamilyTotals {
  family: string;
  ativacao: { invoices: number; paid: number; nominal: number; discount: number };
  primeira: { invoices: number; paid: number };
  renovacao: { invoices: number; paid: number };
  trial: number;
  outros: { invoices: number; paid: number };
  /** Total efetivamente pago na Stripe (ativações + mensalidades + não classificados). */
  baixado: number;
}

/** Soma por produto o valor baixado, mantendo ativação, 1ª mensalidade, renovação e avaliação gratuita separadas. */
export function familyTotals(rows: BiTypeRow[] | null | undefined, family: string): FamilyTotals {
  const t: FamilyTotals = {
    family, ativacao: { invoices: 0, paid: 0, nominal: 0, discount: 0 }, primeira: { invoices: 0, paid: 0 },
    renovacao: { invoices: 0, paid: 0 }, trial: 0, outros: { invoices: 0, paid: 0 }, baixado: 0,
  };
  for (const r of rows ?? []) {
    if (r.family !== family) continue;
    const paid = num(r.amount_paid);
    if (r.charge_type === "ativacao") {
      t.ativacao.invoices += r.invoices; t.ativacao.paid += paid; t.ativacao.nominal += num(r.nominal_amount); t.ativacao.discount += num(r.discount_amount);
    } else if (r.charge_type === "primeira_mensalidade") { t.primeira.invoices += r.invoices; t.primeira.paid += paid; }
    else if (r.charge_type === "renovacao") { t.renovacao.invoices += r.invoices; t.renovacao.paid += paid; }
    else if (r.charge_type === "trial_zero") { t.trial += r.invoices; }
    else { t.outros.invoices += r.invoices; t.outros.paid += paid; }
    t.baixado += paid;
  }
  for (const k of ["ativacao", "primeira", "renovacao", "outros"] as const) t[k].paid = round2(t[k].paid);
  t.ativacao.nominal = round2(t.ativacao.nominal); t.ativacao.discount = round2(t.ativacao.discount); t.baixado = round2(t.baixado);
  return t;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Famílias presentes nos indicadores, com as duas do RMS sempre primeiro. */
export function familiesOf(o: BiOverview | null): string[] {
  const seen = new Set<string>(["dentalcad", "exoplan"]);
  for (const r of o?.by_type ?? []) seen.add(r.family);
  return [...seen];
}

/** Período do mês (dias de São Paulo, como o banco agrupa); "all" não filtra. */
export function monthRange(month: string): { from: string | null; to: string | null } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return { from: null, to: null };
  const y = Number(m[1]), mo = Number(m[2]);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, "0")}` };
}

/** Assinaturas atuais por situação: ativas (inclui avaliação), em atraso e canceladas. */
export function subscriptionCounts(o: BiOverview | null, family: string) {
  const out = { ativas: 0, trial: 0, atraso: 0, canceladas: 0, sem_status: 0 };
  for (const s of o?.subscriptions ?? []) {
    if (s.family !== family) continue;
    if (s.status === "active") out.ativas += s.n;
    else if (s.status === "trialing") out.trial += s.n;
    else if (s.status === "past_due" || s.status === "unpaid") out.atraso += s.n;
    else if (s.status === "canceled") out.canceladas += s.n;
    else out.sem_status += s.n;
  }
  return out;
}

/** Marcador de mensalidade (sem evento da Stripe) é estado de cadastro, não compra. */
export function isRealStripePurchase(unit: { stripe_event_id?: string | null }): boolean {
  return !!unit.stripe_event_id;
}

type TimelineEvent = { event_type?: string | null; entity_id?: string | null; dedupe_hash?: string | null; source_channel?: string | null; event_data?: Record<string, unknown> | null };

/**
 * Chave de repetição na linha do tempo. Pagamento de fatura: a própria fatura. Ciclo de vida e falha da Stripe:
 * o evento Stripe (várias transições da mesma assinatura não podem sumir). Checagens do RMS: a transição registrada.
 */
export function timelineDedupeKey(ev: TimelineEvent): string {
  const type = ev.event_type || "";
  const base = `${type}|${ev.entity_id}`;
  if (type === "stripe_invoice_paid") return base;
  const stripeEvent = ev.event_data && typeof ev.event_data.stripe_event_id === "string" ? ev.event_data.stripe_event_id : null;
  if (type.startsWith("stripe_") && stripeEvent) return `${type}|evt:${stripeEvent}`;
  if (type.startsWith("rms_") && ev.dedupe_hash) return `${type}|${ev.dedupe_hash}`;
  return base;
}

export const fmtBRL = (v: number | null | undefined) =>
  v == null ? "N/D" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2 });

export const fmtDay = (iso: string | null | undefined) => {
  if (!iso) return "N/D";
  // datas puras (AAAA-MM-DD) não passam por fuso
  const pure = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (pure) return `${pure[3]}/${pure[2]}/${pure[1]}`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "N/D" : d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
};

/** Fonte de um campo, em palavras: "planilha:Doc:Aba:L4" → "Planilha Doc, aba Aba, linha 4". */
export function sourceLabel(fonte: string | null | undefined): string | null {
  if (!fonte) return null;
  const m = /^planilha:(.+):([^:]+):L(\d+)$/.exec(fonte);
  if (m) return `Planilha ${m[1]}, aba ${m[2]}, linha ${m[3]}`;
  if (fonte === "edicao_manual") return "Informado pela equipe";
  return fonte;
}
