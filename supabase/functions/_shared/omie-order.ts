// Ganho no CRM → cliente e pedido de venda na Omie.
// A proposta aceita é a fonte dos dados; nenhum valor ou código é inferido no cliente.
import { proposalApprovalBlock } from "./crm-proposal-link.ts";

export type OmieParty = {
  entity: "pf" | "pj";
  name?: string | null;
  document?: string | null;
  trade_name?: string | null;
  state_registration?: string | null;
  contact_name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: {
    street?: string | null; number?: string | null; complement?: string | null; district?: string | null;
    postal_code?: string | null; city?: string | null; state?: string | null;
  };
};

export type OmieProposal = {
  id: string;
  number: string;
  status: string;
  party: OmieParty;
  items: Array<{ name: string; sku?: string | null; quantity: number; unit_price: number; list_price?: number | null }>;
  totals: { total: number; freight?: number | null; payment_discount?: number | null };
  payment_method?: string | null;
  installments?: number | null;
  freight_type?: string | null;
  payment_terms?: {
    ps?: { method?: string | null; entry_date?: string | null; entry_pct?: number | null; installments?: number | null; first_term_days?: number | null; interval_days?: number | null; due_day?: number | null };
    mrr?: { first_date?: string | null; due_day?: number | null; comment?: string | null };
    carrier?: string | null;
  } | null;
};

export class OmieExportError extends Error {
  constructor(message: string, public status = 502) { super(message); }
}

const text = (v: unknown) => { const s = String(v ?? "").trim(); return s || null; };
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const money = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
const cut = (v: unknown, max: number) => (text(v) ?? "").slice(0, max) || undefined;
const defined = <T extends Record<string, unknown>>(obj: T) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null)) as T;

/** Dados mínimos para faturamento. Complemento e inscrição estadual são opcionais. */
export function omiePartyMissing(party: OmieParty | null | undefined): string[] {
  if (!party) return ["dados de PF ou PJ"];
  const missing: string[] = [];
  const pj = party.entity === "pj";
  if (!text(party.name)) missing.push(pj ? "Razão social" : "Nome completo");
  const doc = digits(party.document);
  if (doc.length !== (pj ? 14 : 11)) missing.push(pj ? "CNPJ" : "CPF");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(party.email) ?? "")) missing.push("E-mail");
  if (digits(party.phone).length < 10) missing.push("Telefone");
  const a = party.address ?? {};
  if (!text(a.street)) missing.push("Logradouro");
  if (!text(a.number)) missing.push("Número do endereço");
  if (!text(a.district)) missing.push("Bairro");
  if (digits(a.postal_code).length !== 8) missing.push("CEP");
  if (!text(a.city)) missing.push("Cidade");
  if (!/^[A-Za-z]{2}$/.test(text(a.state) ?? "")) missing.push("UF");
  return missing;
}

/** Bloqueia antes de qualquer chamada ao PipeRun ou à Omie. */
export function omieProposalBlock(proposal: OmieProposal | null | undefined): string | null {
  if (!proposal || proposal.status !== "assinada") return "Para dar Ganho em Vendas, é obrigatório ter uma proposta aceita pelo cliente.";
  const missing = omiePartyMissing(proposal.party);
  if (missing.length) return `A proposta aceita não tem todos os dados de ${proposal.party?.entity === "pj" ? "PJ" : "PF"}: ${missing.join(", ")}. Atualize o contato e gere uma nova proposta para o cliente aceitar.`;
  if (!Array.isArray(proposal.items) || proposal.items.length === 0) return "A proposta aceita não tem itens para enviar à Omie.";
  const withoutSku = proposal.items.filter((i) => !text(i.sku));
  if (withoutSku.length) return `Todos os itens precisam do SKU usado como código Omie. Faltante em: ${withoutSku.map((i) => i.name).join("; ")}.`;
  return null;
}

function dateParts(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

function isoToDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
}

function addDays(base: { year: number; month: number; day: number }, days: number) {
  const d = new Date(Date.UTC(base.year, base.month - 1, base.day + days, 12));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function withDueDay(base: { year: number; month: number; day: number }, dueDay?: number | null) {
  if (!dueDay) return base;
  const last = new Date(Date.UTC(base.year, base.month, 0)).getUTCDate();
  return { ...base, day: Math.min(Math.max(1, Math.trunc(dueDay)), last) };
}

const brDate = (d: { year: number; month: number; day: number }) => `${String(d.day).padStart(2, "0")}/${String(d.month).padStart(2, "0")}/${d.year}`;
const isoDate = (d: { year: number; month: number; day: number }) => `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;

export type OmieInstallment = { data_vencimento: string; numero_parcela: number; percentual: number; valor: number; tipo_documento?: string };

/** Parcelas customizadas da Omie (código 999), preservando o total aceito até o último centavo. */
export function buildOmieInstallments(proposal: OmieProposal, now = new Date()): OmieInstallment[] {
  const total = money(proposal.totals.total);
  const ps = proposal.payment_terms?.ps ?? {};
  const mrr = proposal.payment_terms?.mrr ?? {};
  const count = Math.max(1, Math.min(999, Math.trunc(ps.installments ?? proposal.installments ?? 1)));
  const entryPct = Math.max(0, Math.min(100, Number(ps.entry_pct) || 0));
  const entryValue = ps.entry_date && entryPct > 0 ? money(total * entryPct / 100) : 0;
  const financed = money(total - entryValue);
  const values: Array<{ value: number; date: string }> = [];
  if (entryValue > 0 && entryValue < total) values.push({ value: entryValue, date: ps.entry_date! });
  const firstDays = Math.max(0, Math.trunc(ps.first_term_days ?? 30));
  const interval = Math.max(1, Math.trunc(ps.interval_days ?? 30));
  const base = mrr.first_date && !ps.method && !proposal.payment_method ? isoToDate(mrr.first_date) : dateParts(now);
  let assigned = 0;
  for (let i = 0; i < count; i++) {
    const value = i === count - 1 ? money(financed - assigned) : money(financed / count);
    assigned = money(assigned + value);
    values.push({ value, date: isoDate(addDays(withDueDay(addDays(base, firstDays + i * interval), ps.due_day ?? mrr.due_day), 0)) });
  }
  if (!values.length) values.push({ value: total, date: isoDate(addDays(base, firstDays)) });
  let pctAssigned = 0;
  return values.map((v, i) => {
    const percentual = i === values.length - 1 ? money(100 - pctAssigned) : money(total > 0 ? v.value * 100 / total : 100 / values.length);
    pctAssigned = money(pctAssigned + percentual);
    const method = ps.method ?? proposal.payment_method;
    return { data_vencimento: brDate(isoToDate(v.date)), numero_parcela: i + 1, percentual, valor: v.value, ...(method === "Boleto" ? { tipo_documento: "BOL" } : {}) };
  });
}

export function buildOmieClientPayload(party: OmieParty, opts: { integrationCode: string; omieCode?: number | null; byDocument?: boolean }): Record<string, unknown> {
  const phone = digits(party.phone);
  const national = phone.startsWith("55") && phone.length >= 12 ? phone.slice(2) : phone;
  const payload = defined({
    razao_social: cut(party.name, 60),
    nome_fantasia: cut(party.trade_name ?? party.name, 100),
    cnpj_cpf: digits(party.document),
    email: cut(party.email, 500),
    telefone1_ddd: cut(national.slice(0, 2), 5),
    telefone1_numero: cut(national.slice(2), 15),
    contato: cut(party.contact_name, 100),
    endereco: cut(party.address?.street, 60),
    endereco_numero: cut(party.address?.number, 60),
    complemento: cut(party.address?.complement, 60),
    bairro: cut(party.address?.district, 60),
    cep: digits(party.address?.postal_code),
    cidade: cut(party.address?.city, 40),
    estado: cut(party.address?.state?.toUpperCase(), 2),
    inscricao_estadual: cut(party.state_registration, 20),
  });
  if (opts.byDocument) return payload; // UpsertClienteCpfCnpj rejeita códigos de cliente/integração.
  return { ...payload, ...(opts.omieCode ? { codigo_cliente_omie: opts.omieCode } : { codigo_cliente_integracao: opts.integrationCode }) };
}

/** Mesma categoria e conta dos pedidos que já entram na Omie por integração: "1.01.03 Clientes - Venda e Revenda de Mercadoria" e Bradesco. */
const orderCategory = () => text(Deno.env.get("OMIE_ORDER_CATEGORY")) ?? "1.01.03";
const orderAccount = () => Number(Deno.env.get("OMIE_ORDER_ACCOUNT")) || 6917002074;

export function buildOmieOrderPayload(input: { dealId: string; proposal: OmieProposal; clientCode: number; productCodes: Record<string, number>; now?: Date; integrationKey?: string; sellerCode?: number | null }) {
  const { dealId, proposal, clientCode, productCodes } = input;
  const parcels = buildOmieInstallments(proposal, input.now);
  const freight = money(proposal.totals.freight ?? 0);
  const discount = money(proposal.totals.payment_discount ?? 0);
  const freightType = (proposal.freight_type ?? "").toUpperCase();
  return {
    cabecalho: defined({
      codigo_cliente: clientCode,
      codigo_pedido_integracao: input.integrationKey ?? `CRM:${dealId}`,
      data_previsao: brDate(dateParts(input.now ?? new Date())),
      etapa: "50", // Faturar, conforme a API oficial de Pedidos de Venda.
      quantidade_itens: proposal.items.length,
      codigo_parcela: "999",
      qtde_parcelas: parcels.length,
      ...(discount > 0 ? { tipo_desconto_pedido: "V", valor_desconto_pedido: discount } : {}),
    }),
    det: proposal.items.map((item, index) => {
      // O pedido exige o identificador interno do produto na Omie; o SKU é só o "código" visível.
      const productCode = productCodes[String(item.sku).trim()];
      if (!productCode) throw new OmieExportError(`O SKU ${item.sku} não foi localizado na Omie. Nenhum pedido foi criado.`, 409);
      return {
      ide: { codigo_item_integracao: String(index + 1) },
      produto: {
        codigo_produto: productCode,
        descricao: String(item.name).slice(0, 120),
        quantidade: Number(item.quantity),
        unidade: "UN",
        valor_unitario: money(item.unit_price),
      },
      };
    }),
    frete: { modalidade: freightType.startsWith("FOB") ? "1" : freightType.startsWith("CIF") ? "0" : "9", ...(freight > 0 ? { valor_frete: freight } : {}) },
    informacoes_adicionais: { codigo_categoria: orderCategory(), codigo_conta_corrente: orderAccount(), consumidor_final: "S", enviar_email: "N", ...(input.sellerCode ? { codVend: input.sellerCode } : {}) },
    observacoes: { obs_venda: [`Proposta ${proposal.number} aceita no CRM Smart Dent`, proposal.payment_terms?.carrier ? `Transportadora: ${proposal.payment_terms.carrier}` : null].filter(Boolean).join(" | ").slice(0, 2000) },
    lista_parcelas: { parcela: parcels },
  };
}

async function omieCall(endpoint: string, call: string, param: Record<string, unknown>, fetchImpl: typeof fetch): Promise<any> {
  const appKey = Deno.env.get("OMIE_APP_KEY");
  const appSecret = Deno.env.get("OMIE_APP_SECRET");
  if (!appKey || !appSecret) throw new OmieExportError("A conexão com a Omie não está configurada.", 503);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetchImpl(`https://app.omie.com.br/api/v1${endpoint}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ call, app_key: appKey, app_secret: appSecret, param: [param] }), signal: controller.signal,
    });
    const raw = await res.text();
    const data = raw ? JSON.parse(raw) : {};
    const apiError = data?.faultstring || data?.error || (data?.fatal ? data?.description : null);
    if (!res.ok || apiError) throw new OmieExportError(`Omie recusou ${call}: ${String(apiError || `HTTP ${res.status}`).slice(0, 700)}`, 502);
    return data;
  } catch (e) {
    if (e instanceof OmieExportError) throw e;
    throw new OmieExportError(`A Omie não respondeu em ${call}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 750), 502);
  } finally { clearTimeout(timeout); }
}

const responseClientCode = (data: any) => Number(data?.codigo_cliente_omie ?? data?.codigo_cliente ?? data?.clientes_cadastro?.codigo_cliente_omie) || null;

async function findClientByDocument(document: string, fetchImpl: typeof fetch): Promise<number | null> {
  const list = await omieCall("/geral/clientes/", "ListarClientes", {
    pagina: 1, registros_por_pagina: 50, apenas_importado_api: "N", clientesFiltro: { cnpj_cpf: document },
  }, fetchImpl);
  const rows = Array.isArray(list?.clientes_cadastro) ? list.clientes_cadastro : [];
  const matches: number[] = rows.filter((row: any) => digits(row?.cnpj_cpf) === document).map((row: any) => responseClientCode(row)).filter((code: number | null): code is number => typeof code === "number");
  const codes: number[] = [...new Set<number>(matches)];
  if (codes.length > 1) throw new OmieExportError("A Omie tem mais de um cliente com este CPF/CNPJ. Regularize a duplicidade antes de dar Ganho; nenhum pedido foi criado.", 409);
  return codes[0] ?? null;
}

/** O documento da proposta manda na identidade: um código antigo no lead nunca pode trocar o CPF/CNPJ de outro cliente. */
export async function upsertOmieClientByDocument(party: OmieParty, integrationCode: string, fetchImpl: typeof fetch = fetch): Promise<number> {
  const document = digits(party.document);
  let clientCode = await findClientByDocument(document, fetchImpl);
  if (clientCode) {
    await omieCall("/geral/clientes/", "UpsertCliente", buildOmieClientPayload(party, { integrationCode, omieCode: clientCode }), fetchImpl);
  } else {
    const upsert = await omieCall("/geral/clientes/", "UpsertClienteCpfCnpj", buildOmieClientPayload(party, { integrationCode: "", byDocument: true }), fetchImpl);
    clientCode = responseClientCode(upsert);
    if (!clientCode) clientCode = await findClientByDocument(document, fetchImpl);
  }
  if (!clientCode) throw new OmieExportError("A Omie atualizou o cliente, mas não devolveu o código necessário para o pedido.", 502);
  return clientCode;
}

/** Converte cada SKU da proposta no identificador interno do produto na Omie (somente leitura). */
export async function resolveOmieProducts(items: OmieProposal["items"], fetchImpl: typeof fetch = fetch): Promise<Record<string, number>> {
  const codes: Record<string, number> = {};
  for (const sku of [...new Set(items.map((i) => String(i.sku ?? "").trim()))]) {
    let product: any;
    try {
      product = await omieCall("/geral/produtos/", "ConsultarProduto", { codigo: sku }, fetchImpl);
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      if (/n[ãa]o respondeu|REDUNDANT|HTTP 5/i.test(detail)) throw e;
      throw new OmieExportError(`O SKU ${sku} não foi localizado na Omie (${detail.slice(0, 300)}). Nenhum pedido foi criado.`, 409);
    }
    const code = Number(product?.codigo_produto) || null;
    if (!code || String(product?.codigo ?? "").trim() !== sku) throw new OmieExportError(`O SKU ${sku} não foi localizado na Omie. Nenhum pedido foi criado.`, 409);
    if (product?.inativo === "S" || product?.bloqueado === "S") throw new OmieExportError(`O produto de SKU ${sku} está inativo ou bloqueado na Omie. Nenhum pedido foi criado.`, 409);
    codes[sku] = code;
  }
  return codes;
}

export type OmieSellerOwner = { name?: string | null; email?: string | null };
type OmieSellerRow = { codigo?: number; nome?: string; email?: string; inativo?: string };
/** "84 - DANIELE OLIVEIRA" e "Daniele Oliveira" viram a mesma chave; o número na frente é só o prefixo usado na Omie. */
const sellerNameKey = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/^\s*\d+\s*-\s*/, "").replace(/[^A-Z0-9]+/g, " ").trim();

/** Vendedor ativo da Omie do dono do negócio: e-mail exato primeiro, depois nome; ambiguidade não escolhe ninguém. */
export function matchOmieSeller(sellers: OmieSellerRow[], owner: OmieSellerOwner): number | null {
  const active = sellers.filter((s) => s.inativo !== "S" && Number(s.codigo) > 0);
  const email = String(owner.email ?? "").trim().toLowerCase();
  const byEmail = email ? active.filter((s) => String(s.email ?? "").trim().toLowerCase() === email) : [];
  if (byEmail.length === 1) return Number(byEmail[0].codigo);
  const name = sellerNameKey(owner.name);
  const byName = name ? (byEmail.length > 1 ? byEmail : active).filter((s) => sellerNameKey(s.nome) === name) : [];
  return byName.length === 1 ? Number(byName[0].codigo) : null;
}

export async function resolveOmieSeller(owner: OmieSellerOwner, fetchImpl: typeof fetch = fetch): Promise<number> {
  const sellers: OmieSellerRow[] = [];
  for (let page = 1; page <= 10; page++) {
    const res = await omieCall("/geral/vendedores/", "ListarVendedores", { pagina: page, registros_por_pagina: 100, apenas_importado_api: "N" }, fetchImpl);
    sellers.push(...(Array.isArray(res?.cadastro) ? res.cadastro : []));
    if (page >= Number(res?.total_de_paginas ?? 1)) break;
  }
  const code = matchOmieSeller(sellers, owner);
  if (!code) throw new OmieExportError(`O vendedor ${text(owner.name) ?? "responsável"} não tem cadastro ativo na Omie com o mesmo e-mail ou nome. Sem ele a comissão não é identificada; nenhum pedido foi criado.`, 409);
  return code;
}

const responseOrder = (data: any) => {
  const p = data?.pedido_venda_produto ?? data;
  const c = p?.cabecalho ?? p;
  return { code: Number(c?.codigo_pedido) || null, number: text(c?.numero_pedido), integration: text(c?.codigo_pedido_integracao) };
};

/** Executa com uma trava por negócio; uma resposta perdida pode ser repetida sem criar outro pedido. */
export async function exportAcceptedProposalToOmie(sb: any, input: { deal: { id: string }; proposal: OmieProposal; lead: { id: string; omie_codigo_cliente?: number | null }; seller: OmieSellerOwner }, fetchImpl: typeof fetch = fetch) {
  // Repete a trava aqui para nenhum outro chamador contornar a aprovação do cliente.
  const approvalBlock = await proposalApprovalBlock(input.proposal);
  if (approvalBlock) throw new OmieExportError(approvalBlock, 409);
  const block = omieProposalBlock(input.proposal);
  if (block) throw new OmieExportError(block, 409);
  const { data: existing } = await sb.from("crm_omie_exports").select("*").eq("deal_id", input.deal.id).maybeSingle();
  // Depois de uma reabertura que excluiu o pedido, a chave ganha um sufixo novo e nunca reutiliza a do pedido excluído.
  const key = text(existing?.idempotency_key) ?? `CRM:${input.deal.id}`;
  if (existing?.status === "done") {
    if (existing.proposal_id !== input.proposal.id) throw new OmieExportError(`Este negócio já tem o pedido ${existing.omie_order_number ?? existing.omie_order_code} ligado a outra proposta. Nenhum novo pedido foi criado.`, 409);
    return { clientCode: Number(existing.omie_client_code), orderCode: Number(existing.omie_order_code), orderNumber: existing.omie_order_number ?? null, reused: true };
  }
  if (existing?.status === "processing" && existing.locked_at && Date.now() - new Date(existing.locked_at).getTime() < 120_000) {
    throw new OmieExportError("Já existe um envio deste negócio para a Omie em andamento. Aguarde e tente novamente.", 409);
  }
  let claimed = false;
  if (!existing) {
    const { error } = await sb.from("crm_omie_exports").insert({ deal_id: input.deal.id, proposal_id: input.proposal.id, idempotency_key: key, status: "processing", attempts: 1, locked_at: new Date().toISOString() });
    claimed = !error;
  } else {
    const { data } = await sb.from("crm_omie_exports").update({ proposal_id: input.proposal.id, status: "processing", attempts: Number(existing.attempts ?? 0) + 1, locked_at: new Date().toISOString(), last_error: null })
      .eq("id", existing.id).eq("status", existing.status).eq("updated_at", existing.updated_at).select("id").maybeSingle();
    claimed = !!data;
  }
  if (!claimed) throw new OmieExportError("Outro envio deste negócio começou ao mesmo tempo. Aguarde e tente novamente.", 409);

  try {
    // Produtos primeiro: é só leitura, então um SKU inválido não altera o cliente.
    const productCodes = await resolveOmieProducts(input.proposal.items, fetchImpl);
    const sellerCode = await resolveOmieSeller(input.seller, fetchImpl);
    const clientCode = await upsertOmieClientByDocument(input.proposal.party, `CRM:${input.lead.id}:${input.proposal.party.entity}`, fetchImpl);
    await sb.from("lia_attendances").update({ omie_codigo_cliente: clientCode }).eq("id", input.lead.id).is("merged_into", null);

    let order: { code: number | null; number: string | null; integration: string | null };
    try {
      order = responseOrder(await omieCall("/produtos/pedido/", "IncluirPedido", buildOmieOrderPayload({ dealId: input.deal.id, proposal: input.proposal, clientCode, productCodes, integrationKey: key, sellerCode }), fetchImpl));
    } catch (firstError) {
      // Se a primeira resposta se perdeu depois da gravação, recupera pelo código único em vez duplicar.
      try {
        const found = responseOrder(await omieCall("/produtos/pedido/", "ConsultarPedido", { codigo_pedido_integracao: key }, fetchImpl));
        if (!found.code || found.integration !== key) throw firstError;
        order = found;
      } catch {
        throw firstError;
      }
    }
    if (!order.code) throw new OmieExportError("A Omie não devolveu o código do pedido. Confira antes de tentar novamente.", 502);
    await sb.from("crm_omie_exports").update({ status: "done", omie_client_code: clientCode, omie_order_code: order.code, omie_order_number: order.number, locked_at: null, last_error: null }).eq("deal_id", input.deal.id);
    return { clientCode, orderCode: order.code, orderNumber: order.number, reused: false };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await sb.from("crm_omie_exports").update({ status: "error", omie_client_code: null, locked_at: null, last_error: message.slice(0, 1500) }).eq("deal_id", input.deal.id).eq("status", "processing");
    throw e;
  }
}

export const OMIE_INVOICED_MESSAGE = "Este pedido não pode ser excluído por ter sido faturado.";

/**
 * Reabertura de um Ganho: exclui o pedido somente enquanto ele está na etapa 50 (Faturar).
 * Fora dela lança 409 antes de alterar qualquer coisa. Sem pedido gravado, não chama a Omie.
 */
export async function removeOmieOrderForReopen(sb: any, dealId: string, fetchImpl: typeof fetch = fetch): Promise<{ deleted: boolean; orderNumber: string | null }> {
  const { data: row } = await sb.from("crm_omie_exports").select("*").eq("deal_id", dealId).maybeSingle();
  if (!row) return { deleted: false, orderNumber: null };
  if (row.status === "processing" && row.locked_at && Date.now() - new Date(row.locked_at).getTime() < 120_000) throw new OmieExportError("Há um envio deste negócio para a Omie em andamento. Aguarde e tente novamente.", 409);
  if (row.status !== "done" || !row.omie_order_code) return { deleted: false, orderNumber: null };
  const orderCode = Number(row.omie_order_code);
  const orderNumber = text(row.omie_order_number) ?? String(orderCode);
  let gone = false;
  try {
    const found = await omieCall("/produtos/pedido/", "ConsultarPedido", { codigo_pedido: orderCode }, fetchImpl);
    const stage = text((found?.pedido_venda_produto ?? found)?.cabecalho?.etapa);
    if (stage !== "50") throw new OmieExportError(OMIE_INVOICED_MESSAGE, 409);
  } catch (e) {
    // Pedido já excluído direto na Omie: não há o que excluir, só liberar o negócio.
    if (e instanceof OmieExportError && e.status !== 409 && /n[ãa]o (est[áa] )?(cadastrad|encontrad|localizad)/i.test(e.message)) gone = true; else throw e;
  }
  if (!gone) await omieCall("/produtos/pedido/", "ExcluirPedido", { codigo_pedido: orderCode }, fetchImpl);
  const round = Number(String(row.idempotency_key ?? "").split(":r")[1] ?? 0) + 1;
  await sb.from("crm_omie_exports").update({
    status: "error", omie_order_code: null, omie_order_number: null, locked_at: null,
    idempotency_key: `CRM:${dealId}:r${round}`, last_error: `Pedido ${orderNumber} excluído da Omie na reabertura do negócio.`,
  }).eq("deal_id", dealId);
  return { deleted: !gone, orderNumber };
}
