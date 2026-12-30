/**
 * piperun-vendas-open-recon
 *
 * Confere os negócios ABERTOS de um funil do PipeRun com o espelho local
 * `public.deals`. Só lê o PipeRun — nunca grava no CRM (Regra de Ouro).
 *
 *   ?pipeline_id=18784 (padrão: Funil de vendas; aceita os funis ativos de crm_pipelines)
 *   ?mode=count  (padrão) -> só relata as diferenças
 *   ?mode=apply           -> corrige o espelho:
 *       - aberto aqui e EXCLUÍDO no PipeRun            -> is_deleted = true
 *       - marcado como excluído aqui e aberto no PipeRun -> is_deleted = false
 *       - aberto aqui e fora da lista de abertos (mudou de funil / fechou)
 *         e aberto no PipeRun mas ausente aqui          -> smart-ops-sync-piperun?deal_ids=
 *         (caminho oficial do espelho; nada é adivinhado aqui)
 *       - sem código do responsável aqui                -> código do PipeRun, só quando é de um membro ativo da Equipe
 *
 * A listagem de abertos precisa de `deleted=0`: sem isso o PipeRun devolve também
 * os negócios excluídos e o espelho fica com mais negócios do que a tela do PipeRun.
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireStaffOrService } from "../_shared/require-staff.ts";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { piperunGet } from "../_shared/piperun-field-map.ts";

const VENDAS_PIPELINE_ID = 18784;
const SYNC_CHUNK = 50;
const MAX_SYNC_PER_RUN = 400;

type Deal = { id: number; owner_id?: number | null };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

async function fetchOpen(apiKey: string, pipelineId: number, deleted: 0 | 1) {
  const map = new Map<string, Deal>();
  let total: number | null = null;
  for (let page = 1; page <= 400; page++) {
    const res = await piperunGet(apiKey, "deals", { show: 200, page, pipeline_id: pipelineId, status: 0, deleted });
    if (!res.success) throw new Error(`PipeRun respondeu ${res.status} ao listar negócios abertos (página ${page}).`);
    const body = res.data as { data?: Deal[]; meta?: { total?: number; total_pages?: number } };
    const items = body?.data ?? [];
    if (total === null && body?.meta?.total != null) total = body.meta.total;
    for (const d of items) map.set(String(d.id), d);
    if (items.length === 0 || (body?.meta?.total_pages != null && page >= body.meta.total_pages)) break;
  }
  return { deals: map, total };
}

Deno.serve(async (req) => {
  { const __denied = await requireStaffOrService(req); if (__denied) return __denied; }
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY");
  if (!PIPERUN_API_KEY) return json({ error: "PIPERUN_API_KEY missing" }, 500);

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const url = new URL(req.url);
  const mode = (url.searchParams.get("mode") || "count").toLowerCase();
  const pipelineId = Number(url.searchParams.get("pipeline_id") || VENDAS_PIPELINE_ID);
  const startedAt = Date.now();

  try {
    const { data: known } = await supabase.from("crm_pipelines").select("piperun_pipeline_id").eq("piperun_pipeline_id", pipelineId).eq("is_active", true).maybeSingle();
    if (!known) return json({ error: "Funil não cadastrado no CRM." }, 400);

    const [open, deleted] = await Promise.all([fetchOpen(PIPERUN_API_KEY, pipelineId, 0), fetchOpen(PIPERUN_API_KEY, pipelineId, 1)]);

    // Espelho local: abertos do funil (visíveis e marcados como excluídos)
    const local: Array<{ piperun_deal_id: string; is_deleted: boolean | null; owner_id: number | null }> = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("deals").select("piperun_deal_id, is_deleted, owner_id")
        .eq("pipeline_id", pipelineId).eq("status", "aberta").not("piperun_deal_id", "is", null)
        .order("piperun_deal_id").range(from, from + 999);
      if (error) throw new Error(error.message);
      local.push(...((data ?? []) as any[]));
      if ((data ?? []).length < 1000) break;
    }
    const localIds = new Set(local.map((r) => String(r.piperun_deal_id)));
    const visible = local.filter((r) => r.is_deleted !== true);

    const deletedInPiperun = visible.filter((r) => !open.deals.has(String(r.piperun_deal_id)) && deleted.deals.has(String(r.piperun_deal_id))).map((r) => String(r.piperun_deal_id));
    const leftFunnel = visible.filter((r) => !open.deals.has(String(r.piperun_deal_id)) && !deleted.deals.has(String(r.piperun_deal_id))).map((r) => String(r.piperun_deal_id));
    const wronglyHidden = local.filter((r) => r.is_deleted === true && open.deals.has(String(r.piperun_deal_id))).map((r) => String(r.piperun_deal_id));
    const missingLocally = [...open.deals.keys()].filter((id) => !localIds.has(id));

    const { data: tms } = await supabase.from("team_members").select("piperun_owner_id").eq("ativo", true).not("piperun_owner_id", "is", null);
    const teamOwners = new Set((tms ?? []).map((t: any) => Number(t.piperun_owner_id)).filter((n) => Number.isFinite(n)));
    const ownerFill = new Map<number, string[]>();
    for (const r of local) {
      const remote = open.deals.get(String(r.piperun_deal_id));
      const owner = Number(remote?.owner_id);
      if (r.owner_id == null && remote && teamOwners.has(owner)) ownerFill.set(owner, [...(ownerFill.get(owner) ?? []), String(r.piperun_deal_id)]);
    }
    const ownerFillCount = [...ownerFill.values()].reduce((a, v) => a + v.length, 0);

    const toSync = [...leftFunnel, ...missingLocally].slice(0, MAX_SYNC_PER_RUN);
    let flagged = 0, restored = 0, owners = 0;
    if (mode === "apply") {
      const setFlag = async (ids: string[], value: boolean) => {
        let n = 0;
        for (let i = 0; i < ids.length; i += 200) {
          const { error, count } = await supabase.from("deals").update({ is_deleted: value }, { count: "exact" })
            .in("piperun_deal_id", ids.slice(i, i + 200)).eq("pipeline_id", pipelineId).eq("status", "aberta");
          if (error) throw new Error(error.message);
          n += count ?? 0;
        }
        return n;
      };
      flagged = await setFlag(deletedInPiperun, true);
      restored = await setFlag(wronglyHidden, false);
      for (const [owner, ids] of ownerFill) {
        for (let i = 0; i < ids.length; i += 200) {
          const { error, count } = await supabase.from("deals").update({ owner_id: owner }, { count: "exact" })
            .in("piperun_deal_id", ids.slice(i, i + 200)).eq("pipeline_id", pipelineId).is("owner_id", null);
          if (error) throw new Error(error.message);
          owners += count ?? 0;
        }
      }
      if (toSync.length) {
        const run = async () => {
          let ok = 0, failed = 0;
          for (let i = 0; i < toSync.length; i += SYNC_CHUNK) {
            const slice = toSync.slice(i, i + SYNC_CHUNK);
            try {
              const res = await fetch(`${SUPABASE_URL}/functions/v1/smart-ops-sync-piperun?deal_ids=${slice.join(",")}`, {
                method: "POST", headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
              });
              const out = await res.json().catch(() => ({}));
              ok += Number(out?.updated ?? 0) + Number(out?.created ?? 0);
            } catch (_) { failed += slice.length; }
            await new Promise((r) => setTimeout(r, 1500)); // limite de 120 req/min do PipeRun
          }
          await supabase.from("system_health_logs").insert({
            function_name: "piperun_vendas_open_recon", severity: failed > 0 ? "warning" : "info", error_type: "open_recon_sync",
            details: { pipeline_id: pipelineId, requested: toSync.length, synced: ok, failed, elapsed_ms: Date.now() - startedAt },
          });
        };
        // @ts-ignore EdgeRuntime existe nas Edge Functions
        EdgeRuntime.waitUntil(run());
      }
    }

    const drift = deletedInPiperun.length + leftFunnel.length + missingLocally.length + wronglyHidden.length;
    const payload = {
      success: true, mode, pipeline_id: pipelineId,
      piperun_open: open.deals.size, piperun_open_reported: open.total, local_open_before: visible.length,
      deleted_in_piperun: deletedInPiperun.length, left_funnel_or_closed: leftFunnel.length,
      open_missing_locally: missingLocally.length, wrongly_hidden: wronglyHidden.length, owner_missing: ownerFillCount,
      applied: mode === "apply" ? { flagged_deleted: flagged, restored, owners_filled: owners, sync_queued: toSync.length } : null,
      missing_sample: missingLocally.slice(0, 20), elapsed_ms: Date.now() - startedAt,
    };
    await supabase.from("system_health_logs").insert({
      function_name: "piperun_vendas_open_recon", severity: drift > 50 ? "warning" : "info",
      error_type: drift > 0 ? "vendas_open_drift" : "ok", details: payload,
    });
    return json(payload);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
