// Regras puras do link público da proposta do CRM (cliente abre, aceita, pede alteração ou recusa).
// Usadas por crm-actions (gera o link e a proposta na timeline) e crm-proposal-public (página do cliente).

export const PROPOSAL_PUBLIC_ORIGIN = "https://www.smartdent.com.br";
export const proposalLink = (token: string) => `${PROPOSAL_PUBLIC_ORIGIN}/proposta/${token}`;

export function newProposalToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
export const isProposalToken = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);

export type ProposalDecision = "aceitar" | "alterar" | "recusar";
export const DECISION_STATUS: Record<ProposalDecision, "assinada" | "alteracao_solicitada" | "recusada"> = {
  aceitar: "assinada", alterar: "alteracao_solicitada", recusar: "recusada",
};
/** Situações em que o cliente ainda pode responder. */
export const OPEN_STATUSES = ["emitida", "enviada", "visualizada"] as const;
export const isAwaitingAnswer = (status: unknown) => (OPEN_STATUSES as readonly string[]).includes(String(status));

/** Data de hoje em São Paulo (AAAA-MM-DD), para a validade da proposta. */
export const saoPauloDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
export const isExpired = (validUntil: unknown, now = new Date()) => typeof validUntil === "string" && validUntil.slice(0, 10) < saoPauloDay(now);

/** Por que o cliente não pode responder agora; null quando pode. Recusar e pedir alteração valem mesmo vencida. */
export function responseBlock(p: { status: unknown; valid_until?: unknown }, decision: ProposalDecision, input: { name?: string | null; note?: string | null }, now = new Date()): string | null {
  if (p.status === "cancelada") return "Esta proposta não está mais disponível. Fale com o seu consultor.";
  if (!isAwaitingAnswer(p.status)) return "Esta proposta já foi respondida.";
  if (decision === "aceitar") {
    if (isExpired(p.valid_until, now)) return "A validade desta proposta terminou. Peça uma proposta atualizada ao seu consultor.";
    if ((input.name ?? "").trim().length < 3) return "Informe o seu nome completo para aceitar.";
  }
  if (decision === "alterar" && (input.note ?? "").trim().length < 3) return "Descreva a alteração que você deseja.";
  return null;
}

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Formato anterior, mantido somente para reconhecer os aceites já registrados. */
function legacyAcceptanceText(p: Row): string {
  const items = (Array.isArray(p.items) ? p.items : []).map((i: Row) => `${num(i.quantity)} x ${i.name ?? ""} | ${num(i.unit_price).toFixed(2)} | ${num(i.total).toFixed(2)}`);
  return [
    `Proposta ${p.number ?? ""}`, `Cliente: ${p.party?.name ?? ""} (${p.contract_entity ?? ""}) ${p.party?.document ?? ""}`.trim(),
    ...items,
    `Frete: ${num(p.totals?.freight).toFixed(2)}`, `Total: ${num(p.totals?.total).toFixed(2)}`,
    `Pagamento: ${JSON.stringify(p.payment_terms ?? { method: p.payment_method ?? null, installments: p.installments ?? null })}`,
    `Validade: ${p.valid_until ?? ""}`, `Observacoes: ${p.notes ?? ""}`, `Condicoes: ${p.terms_text ?? ""}`,
  ].join("\n");
}

/** Texto canônico de TUDO que o cliente vê e aprova, inclusive PF/PJ, contato, telefone e endereço. */
export function acceptanceText(p: Row): string {
  return JSON.stringify(publicProposalView({ ...p, status: "emitida", responded_at: null, accepted_name: null }, new Date("2026-01-01T12:00:00Z")));
}
export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, "0")).join("");
}

/** A versão respondida e o comprovante do aceite usam exatamente o mesmo conteúdo. */
export const proposalContentVersion = (p: Row) => sha256Hex(acceptanceText(p));

/** Ganho só com a proposta vigente aceita e o comprovante correspondente aos dados atuais. */
export async function proposalApprovalBlock(p: Row | null | undefined): Promise<string | null> {
  if (!p || p.status !== "assinada") return "Para dar Ganho em Vendas, a proposta mais recente precisa ter sido aprovada pelo cliente.";
  if (!String(p.accepted_name ?? "").trim() || !p.responded_at || !String(p.accepted_text_hash ?? "").trim()) {
    return "A proposta mais recente não tem o aceite completo do cliente, com nome, data e código de aprovação.";
  }
  const currentHash = await sha256Hex(acceptanceText(p));
  const legacyHash = await sha256Hex(legacyAcceptanceText(p));
  if (p.accepted_text_hash !== currentHash && p.accepted_text_hash !== legacyHash) {
    return "Os dados atuais da proposta não correspondem ao conteúdo aprovado pelo cliente. Gere uma nova proposta e peça uma nova aprovação.";
  }
  return null;
}

/** Dados de contrato autorizados pelo proprietário, somente da proposta acessada pelo token. */
export function publicProposalView(p: Row, now = new Date()) {
  return {
    number: p.number, status: p.status, created_at: p.created_at, valid_until: p.valid_until ?? null, expired: isExpired(p.valid_until, now),
    can_answer: isAwaitingAnswer(p.status),
    client_name: p.party?.name ?? null, entity: p.contract_entity,
    contract: {
      document: p.party?.document ?? null, contact_name: p.party?.contact_name ?? null, phone: p.party?.phone ?? null,
      address: Object.fromEntries(["street", "number", "complement", "district", "postal_code", "city", "state"].map((key) => [key, p.party?.address?.[key] ?? null])),
    },
    items: (Array.isArray(p.items) ? p.items : []).map((i: Row) => ({ name: i.name, quantity: num(i.quantity), list_price: num(i.list_price), unit_price: num(i.unit_price), total: num(i.total) })),
    totals: p.totals ?? {}, payment_terms: p.payment_terms ?? null, payment_method: p.payment_method ?? null, installments: p.installments ?? null,
    freight_type: p.freight_type ?? null, notes: p.notes ?? null, intro_text: p.intro_text ?? null, terms_text: p.terms_text ?? null,
    seller: { name: p.seller?.name ?? p.created_by_name ?? null, phone: p.seller?.phone ?? null },
    responded_at: p.responded_at ?? null, accepted_name: p.status === "assinada" ? p.accepted_name ?? null : null,
  };
}

/**
 * Evento `crm_proposal` da proposta criada no CRM, no mesmo formato das propostas do PipeRun
 * (`_shared/crm-timeline-events.ts`), para a timeline, o briefing e a análise lerem as duas da mesma forma.
 */
export function proposalTimelineRow(leadId: string, p: Row, deal: Row, seller: string | null) {
  const items = (Array.isArray(p.items) ? p.items : []).slice(0, 40).map((i: Row) => ({
    name: i.name, nome: i.name, sku: i.sku ?? null, quantity: num(i.quantity), qtd: num(i.quantity),
    price: num(i.unit_price), unit_price: num(i.unit_price), list_price: num(i.list_price), total: num(i.total),
  }));
  const total = num(p.totals?.total);
  const dealNumber = Number(deal.piperun_deal_id);
  return {
    lead_id: leadId, event_type: "crm_proposal", entity_type: "crm_proposal", entity_id: String(p.id), entity_name: `Proposta ${p.number}`,
    event_timestamp: p.created_at, source_channel: "crm_nativo", value_numeric: total, dedupe_hash: `crm:proposal:${p.id}`,
    event_data: {
      kind: "proposta", kind_label: "Proposta", icon: "📄", status: p.status, number: p.number,
      valor: total, valor_frete: num(p.totals?.freight), parcelas: p.installments ?? null, vendedor: seller, by: seller,
      link: p.public_token ? proposalLink(p.public_token) : null,
      deal_id: Number.isFinite(dealNumber) && dealNumber > 0 ? dealNumber : null, crm_deal_uuid: deal.id,
      funil: deal.pipeline_name ?? null, etapa: deal.stage_name ?? null,
      pagamento: p.payment_method ?? null, validade: p.valid_until ?? null,
      items, fonte: "crm_nativo", dedupe_key: `proposal:${p.id}`,
    },
  };
}
