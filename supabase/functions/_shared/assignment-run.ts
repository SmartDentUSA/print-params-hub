// Resultado de cada distribuição (lia-assign) por lead. O atendimento só mostra
// o vendedor confirmado nessa distribuição, nunca o dono antigo do cadastro.

export const ASSIGN_WAIT_MS = 120_000; // tempo máximo aguardando a distribuição em curso
export const ASSIGN_RESULT_TTL_MS = 24 * 60 * 60_000; // validade do resultado confirmado

export type AssignmentRun = {
  started_at: string;
  finished_at: string | null;
  owner_name: string | null;
  owner_id: string | null;
  deal_id: string | null;
};

export type AssignmentResult = { flow: string | null; owner_name: string | null; owner_id: string | null; deal_id: string | null };

const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const realName = (v: unknown) => { const s = text(v); return s && !/^\d+$/.test(s) ? s : ""; };
const numericId = (v: unknown) => { const n = Number(text(v)); return Number.isInteger(n) && n > 0 ? String(n) : ""; };

/** Lê a resposta do lia-assign. Só uma distribuição concluída com sucesso confirma vendedor. */
export function parseAssignResult(status: number, body: unknown): AssignmentResult {
  const b = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const ok = status >= 200 && status < 300 && b.success === true && b.skipped !== true;
  return {
    flow: text(b.flow) || text(b.reason) || null,
    owner_name: ok ? realName(b.owner) || realName(b.owner_preserved) || null : null,
    owner_id: ok ? numericId(b.owner_id) || null : null,
    deal_id: ok ? numericId(b.piperun_id) || null : null,
  };
}

export type SellerPick = { wait: true } | { wait: false; ownerId: string | null; ownerName: string | null; dealId: string | null } | null;

/**
 * Escolhe o vendedor do cartão do atendimento:
 * 1) distribuição em curso → aguarda; 2) vendedor confirmado na última distribuição;
 * 3) dono do negócio aberto em Vendas; 4) cadastro do lead (nome antes do código, pois o
 * lia-assign atualiza o nome e o código pode estar defasado).
 */
export function pickSeller(input: {
  now: number;
  run: AssignmentRun | null;
  vendasDeal: { owner_id: unknown; owner_name: unknown; piperun_deal_id: unknown } | null;
  lead: { proprietario_lead_crm: unknown; piperun_owner_id: unknown };
}): SellerPick {
  const { now, run, vendasDeal, lead } = input;
  if (run) {
    const age = now - Date.parse(run.started_at);
    if (!run.finished_at && age >= 0 && age < ASSIGN_WAIT_MS) return { wait: true };
    if (run.finished_at && age < ASSIGN_RESULT_TTL_MS && (numericId(run.owner_id) || realName(run.owner_name))) {
      return { wait: false, ownerId: numericId(run.owner_id) || null, ownerName: realName(run.owner_name) || null, dealId: text(run.deal_id) || null };
    }
  }
  if (vendasDeal && (numericId(vendasDeal.owner_id) || realName(vendasDeal.owner_name))) {
    return { wait: false, ownerId: numericId(vendasDeal.owner_id) || null, ownerName: realName(vendasDeal.owner_name) || null, dealId: text(vendasDeal.piperun_deal_id) || null };
  }
  const name = realName(lead.proprietario_lead_crm);
  if (name) return { wait: false, ownerId: null, ownerName: name, dealId: null };
  const id = numericId(lead.piperun_owner_id);
  return id ? { wait: false, ownerId: id, ownerName: null, dealId: null } : null;
}

// deno-lint-ignore no-explicit-any
type Sb = any;

/** Marca o início da distribuição antes de responder ao formulário. Nunca bloqueia o cadastro. */
export async function startAssignmentRun(sb: Sb, leadId: string): Promise<string | null> {
  try {
    const { data, error } = await sb.from("lead_assignment_runs").insert({ lead_id: leadId }).select("id").single();
    if (error) { console.warn("[assignment-run] start failed", error.code); return null; }
    return data?.id ?? null;
  } catch (e) { console.warn("[assignment-run] start failed", e); return null; }
}

export async function finishAssignmentRun(sb: Sb, runId: string | null, status: number, body: unknown) {
  if (!runId) return;
  try {
    const { error } = await sb.from("lead_assignment_runs")
      .update({ finished_at: new Date().toISOString(), http_status: status, ...parseAssignResult(status, body) }).eq("id", runId);
    if (error) console.warn("[assignment-run] finish failed", error.code);
  } catch (e) { console.warn("[assignment-run] finish failed", e); }
}

/** Distribuição já concluída dentro da própria requisição (chamadas aguardadas). */
export async function recordAssignmentRun(sb: Sb, leadId: string, status: number, body: unknown) {
  try {
    const now = new Date().toISOString();
    const { error } = await sb.from("lead_assignment_runs")
      .insert({ lead_id: leadId, started_at: now, finished_at: now, http_status: status, ...parseAssignResult(status, body) });
    if (error) console.warn("[assignment-run] record failed", error.code);
  } catch (e) { console.warn("[assignment-run] record failed", e); }
}
