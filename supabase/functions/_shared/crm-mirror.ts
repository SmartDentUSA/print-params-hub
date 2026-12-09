/**
 * Faz um negócio recém-criado no PipeRun aparecer no CRM do sistema, pelo caminho
 * oficial do espelho (smart-ops-sync-piperun?deal_ids=). Não bloqueia quem chama.
 */
declare const EdgeRuntime: { waitUntil?: (p: Promise<unknown>) => void } | undefined;

export function mirrorDealToCrm(dealId: number | string | null | undefined): void {
  const id = Number(dealId);
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!Number.isFinite(id) || id <= 0 || !url || !key) return;
  const run = fetch(`${url}/functions/v1/smart-ops-sync-piperun?deal_ids=${id}`, {
    method: "POST", headers: { Authorization: `Bearer ${key}` },
  }).then((r) => r.text()).catch((e) => console.warn("[crm-mirror]", id, (e as Error).message));
  try { (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) ? EdgeRuntime.waitUntil(run) : void run; } catch { void run; }
}
