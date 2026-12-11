// Regras puras do CRM nativo (sem rede): posse do negócio e travas de etapa.

export function normName(v: unknown): string {
  return String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
}

export type Actor = { isAdmin: boolean; ownerId: number | null; name: string | null };
export type DealOwner = { owner_id: number | string | null; owner_name: string | null };

/** O negócio é do vendedor: pelo código do responsável; pelo nome só quando o negócio não tem código. */
export function ownsDeal(actor: Actor, deal: DealOwner): boolean {
  const dealOwner = deal.owner_id == null || deal.owner_id === "" ? null : Number(deal.owner_id);
  if (dealOwner != null && Number.isFinite(dealOwner)) return actor.ownerId != null && actor.ownerId === dealOwner;
  const a = normName(actor.name);
  return a.length > 0 && a === normName(deal.owner_name);
}

export function canAccessDeal(actor: Actor, deal: DealOwner): boolean {
  return actor.isAdmin || ownsDeal(actor, deal);
}

export type CrmAccess = "ok" | "disabled" | "none";
/** Quem entra no CRM: administrador sempre; membro da equipe só quando habilitado (`team_members.crm_enabled`). */
export function crmAccess(isAdmin: boolean, member: { crm_enabled?: boolean | null } | null): CrmAccess {
  if (isAdmin) return "ok";
  if (!member) return "none";
  return member.crm_enabled === true ? "ok" : "disabled";
}

export type StageLocks = { display_name: string; allow_win: boolean; allow_lose: boolean };

/** Devolve o motivo do bloqueio (texto para o usuário) ou null quando o fechamento é permitido. */
export function closeBlock(stage: StageLocks | null, outcome: "won" | "lost"): string | null {
  if (!stage) return null;
  if (outcome === "won" && !stage.allow_win) return `A etapa "${stage.display_name}" não permite marcar como ganho. Avance o negócio antes.`;
  if (outcome === "lost" && !stage.allow_lose) return `A etapa "${stage.display_name}" não permite marcar como perdido.`;
  return null;
}

/** Reabrir desfaz um Ganho: só administradores, só negócio ganho e nunca criando um segundo negócio aberto em Vendas para o mesmo lead. */
export function reopenBlock(input: { status: string | null; isAdmin: boolean; pipelineId: unknown; otherOpenSalesDeals: number }): string | null {
  if (!input.isAdmin) return "Só administradores reabrem um negócio ganho.";
  if (input.status !== "ganha") return "Só é possível reabrir um negócio que está como Ganho.";
  if (Number(input.pipelineId) === 18784 && input.otherOpenSalesDeals > 0) return "Este cliente já tem outro negócio aberto no funil de Vendas. Feche-o antes de reabrir este.";
  return null;
}

export const ACTIVITY_KINDS = ["ligacao", "reuniao", "follow_up", "tarefa"] as const;
export type ActivityKind = typeof ACTIVITY_KINDS[number];
export const ACTIVITY_LABEL: Record<ActivityKind, string> = {
  ligacao: "Ligação", reuniao: "Reunião", follow_up: "Follow-up", tarefa: "Tarefa",
};

/** Instante → "YYYY-MM-DD HH:mm:ss" no horário de São Paulo (formato aceito pelo PipeRun). */
export { meetingCalendarTitle, piperunLocalDateTime } from "../_shared/crm-meeting.ts";

export function safeFileName(name: string): string {
  const base = String(name ?? "arquivo").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (base || "arquivo").slice(-120);
}

// ── Proposta e dados para contrato ──
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const text = (v: unknown) => { const s = String(v ?? "").trim(); return s || null; };
const money = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

export type ProposalLine = { name: string; sku?: string | null; group?: string | null; quantity: number; unit_price: number; list_price?: number | null };

/** Listas da proposta, copiadas do cadastro do PipeRun (formas de pagamento e empresas marcadas como transportadora). */
export const PAYMENT_METHODS_PS = [
  { name: "Boleto" }, { name: "Cartão de Crédito" }, { name: "Cartão de Débito" }, { name: "Cheque" }, { name: "Financiamento Bancário" },
  { name: "Mensalidade Recorrente", installments: 24, first_term_days: 30, interval_days: 30 }, { name: "Transferência Bancária" },
] as const;
export const PAYMENT_METHODS_MRR = [{ name: "Recorrente" }] as const;
export const CARRIERS = ["BRASMEG", "TSA", "TNT MERCÚRIO", "LOG10", "JAMEF", "JADLOG", "COMETA", "CORREIOS - SEDEX - Sem Seguro", "CORREIOS - SEDEX - Com Seguro", "BRASPRESS"] as const;

/** Linha = quantidade × preço unitário; o desconto da forma de pagamento (%) incide sobre os itens, nunca sobre o frete; desconto = diferença para o preço de tabela; total = itens + frete. */
export function proposalTotals(lines: ProposalLine[], freight = 0, paymentDiscountPct = 0) {
  const items = lines.map((l) => {
    const unit = money(l.unit_price);
    const list = Math.max(money(l.list_price ?? unit), unit);
    return { name: l.name, sku: l.sku ?? null, group: l.group ?? null, quantity: Number(l.quantity), list_price: list, unit_price: unit, total: money(Number(l.quantity) * unit) };
  });
  const itemsTotal = money(items.reduce((a, i) => a + i.total, 0));
  const pct = Math.min(100, Math.max(0, Number(paymentDiscountPct) || 0));
  const paymentDiscount = money(itemsTotal * pct / 100);
  const subtotal = money(itemsTotal - paymentDiscount);
  const listTotal = money(items.reduce((a, i) => a + i.quantity * i.list_price, 0));
  const fr = money(Math.max(0, Number(freight) || 0));
  return { items, list_total: listTotal, discount: money(listTotal - subtotal), payment_discount: paymentDiscount, subtotal, freight: fr, total: money(subtotal + fr) };
}

export type ContractEntity = "pf" | "pj";

/** Escolha do vendedor vence; sem escolha, segue o faturamento que veio do PipeRun (empresa → PJ), senão PF. */
export function defaultContractEntity(chosen: unknown, billingEntity: unknown): ContractEntity {
  if (chosen === "pf" || chosen === "pj") return chosen;
  return billingEntity === "company" ? "pj" : "pf";
}

type Addr = { street?: unknown; number?: unknown; complement?: unknown; district?: unknown; postal_code?: unknown };
const addrOf = (v: unknown): Addr => (v && typeof v === "object" && !Array.isArray(v) ? v as Addr : {});

/** Dados que entram na proposta/contrato conforme o tipo escolhido; `missing` lista o que falta preencher. */
export function contractParty(entity: ContractEntity, lead: Record<string, unknown> | null) {
  const l = lead ?? {};
  const pj = entity === "pj";
  const a = addrOf(pj ? l.empresa_endereco : l.pessoa_endereco);
  const name = pj ? text(l.empresa_razao_social) ?? text(l.empresa_nome) : text(l.nome);
  const doc = digits(pj ? l.empresa_cnpj : l.pessoa_cpf);
  const document = doc.length === (pj ? 14 : 11) ? doc : null;
  const missing: string[] = [];
  if (!name) missing.push(pj ? "Razão social" : "Nome completo");
  if (!document) missing.push(pj ? "CNPJ" : "CPF");
  return {
    entity, name, document, missing,
    trade_name: pj ? text(l.empresa_nome) : null,
    state_registration: pj ? text(l.empresa_ie) : null,
    contact_name: text(l.nome),
    email: (pj ? text(l.empresa_email_nf) : null) ?? text(l.email),
    phone: text(l.telefone_normalized) ?? (pj ? text(l.empresa_telefone) : null),
    address: {
      street: text(a.street), number: text(a.number), complement: text(a.complement), district: text(a.district),
      postal_code: text(a.postal_code) ?? (pj ? null : text(l.prof_cep)),
      city: pj ? text(l.empresa_cidade) : text(l.prof_city) ?? text(l.cidade),
      state: pj ? text(l.empresa_uf) : text(l.prof_state) ?? text(l.uf),
    },
  };
}

// Funis em que o CRM do sistema é a origem: grava aqui primeiro e só depois envia ao PipeRun
// (KOLs clientes, KOL expansão e Outra oportunidade). Nos demais, o PipeRun confirma antes.
export const CRM_FIRST_PIPELINES = [107400, 109840, 109841] as const;
export function isCrmFirst(pipelineId: unknown): boolean {
  return (CRM_FIRST_PIPELINES as readonly number[]).includes(Number(pipelineId));
}

/** Troca de funil: só fica "CRM primeiro" quando origem e destino são funis CRM-first; qualquer funil do PipeRun exige a confirmação dele antes. */
export function pipelineMoveMode(fromPipeline: unknown, toPipeline: unknown): "same" | "crm_first" | "piperun_first" {
  if (Number(fromPipeline) === Number(toPipeline)) return "same";
  return isCrmFirst(fromPipeline) && isCrmFirst(toPipeline) ? "crm_first" : "piperun_first";
}
/** Etapa de destino na troca de funil: a escolhida (se for do funil) ou a primeira etapa do funil. */
export function targetStage<T extends { id: string; position: number }>(stages: T[], stageId?: string | null): T | null {
  if (stageId) return stages.find((s) => s.id === stageId) ?? null;
  return [...stages].sort((a, b) => a.position - b.position)[0] ?? null;
}

// ── Dashboard ──
export const DASHBOARD_PERIODS = ["month", "last_month", "7", "30", "90", "year"] as const;
export type DashboardPeriod = typeof DASHBOARD_PERIODS[number];
const SP_OFFSET_MS = 3 * 3600_000; // São Paulo = UTC-3, sem horário de verão

/**
 * Janela do dashboard no calendário de São Paulo: `to` nunca passa de agora, o período de comparação
 * tem a mesma duração e termina onde o atual começa; o agrupamento do gráfico cresce com a janela.
 */
export function dashboardRange(period: DashboardPeriod, now: Date = new Date()) {
  const sp = new Date(now.getTime() - SP_OFFSET_MS); // relógio de São Paulo lido como UTC
  const y = sp.getUTCFullYear(), m = sp.getUTCMonth();
  const spMidnight = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd) + SP_OFFSET_MS);
  let from: Date, to = now;
  if (period === "month") from = spMidnight(y, m, 1);
  else if (period === "last_month") { from = spMidnight(y, m - 1, 1); to = spMidnight(y, m, 1); }
  else if (period === "year") from = spMidnight(y, 0, 1);
  else from = spMidnight(y, m, sp.getUTCDate() - (Number(period) - 1));
  const span = to.getTime() - from.getTime();
  const days = span / 86400_000;
  return {
    from: from.toISOString(), to: to.toISOString(), prevFrom: new Date(from.getTime() - span).toISOString(),
    bucket: days <= 62 ? "day" as const : days <= 200 ? "week" as const : "month" as const,
  };
}

// ── Cadastro do contato: valores efetivos ──
const LI_ADDR: Record<string, string> = { street: "lojaintegrada_endereco", number: "lojaintegrada_numero", complement: "lojaintegrada_complemento", district: "lojaintegrada_bairro", postal_code: "lojaintegrada_cep" };
const addrObj = (v: unknown): Record<string, unknown> =>
  typeof v === "string" ? { street: v } : v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};

/**
 * O cadastro profissional (prof_*, endereço em objeto) costuma estar vazio em leads que vieram do PipeRun ou da loja,
 * que guardam cidade/UF em `cidade`/`uf`, endereço como texto corrido ou nos campos da Loja Integrada.
 * Devolve o lead com esses valores no lugar dos campos vazios, sem trocar nada que já esteja preenchido.
 */
// deno-lint-ignore no-explicit-any
export function contactView(lead: Record<string, unknown> | null): Record<string, any> | null {
  if (!lead) return lead;
  const pf = addrObj(lead.pessoa_endereco);
  const pessoa = Object.fromEntries(Object.entries(LI_ADDR).map(([k, li]) => [k, text(pf[k]) ?? text(lead[li])]));
  const pj = addrObj(lead.empresa_endereco);
  const empresa = Object.fromEntries(Object.keys(LI_ADDR).map((k) => [k, text(pj[k])]));
  return {
    ...lead, pessoa_endereco: pessoa, empresa_endereco: empresa,
    prof_city: text(lead.prof_city) ?? text(lead.cidade), prof_state: text(lead.prof_state) ?? text(lead.uf),
    prof_cep: text(lead.prof_cep) ?? pessoa.postal_code,
  };
}

// ── Dashboard: ranking só de vendedores ativos ──
export type SellerRow = { name: string; won: number; revenue: number; lost: number; lost_value?: number; created: number };
/** Vendedores ativos ficam no ranking; os demais viram um único total (o usuário acompanha os perdidos deles como "reativados"). */
export function splitSellers(rows: SellerRow[], activeNames: string[]) {
  const active = new Set(activeNames.map(normName));
  const kept: SellerRow[] = [];
  const inactive = { sellers: 0, lost: 0, lost_value: 0, won: 0, revenue: 0, created: 0 };
  for (const r of rows) {
    if (active.has(normName(r.name))) { kept.push(r); continue; }
    inactive.sellers += 1; inactive.lost += Number(r.lost) || 0; inactive.lost_value += Number(r.lost_value) || 0;
    inactive.won += Number(r.won) || 0; inactive.revenue += Number(r.revenue) || 0; inactive.created += Number(r.created) || 0;
  }
  return { active: kept, inactive };
}

