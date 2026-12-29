/**
 * piperun-mirror-backfill
 *
 * Carga histórica dos funis CS Onboarding e Estagnados do PipeRun para o CRM do
 * Sistema B, em fatias de um minuto (agendamento temporário `piperun-mirror-backfill`).
 * Só lê o PipeRun. Cada fatia: lista algumas páginas do funil, põe na fila o que falta
 * ou está diferente aqui e manda um lote para `smart-ops-sync-piperun?deal_ids=&backfill=1`
 * (caminho oficial do espelho). Ao terminar duas conferências completas, desliga o agendamento.
 *
 *   POST {tick}            -> fatia (bilhete criado pelo agendamento; administrador ou chave de serviço também valem)
 *   GET  ?mode=status      -> andamento (administrador ou chave de serviço)
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { piperunGet } from "../_shared/piperun-field-map.ts";
import { requireAdminOrService } from "../_shared/require-admin.ts";
import { afterDrain, BACKFILL_PIPELINES, batchSize, initialState, PAGE_SIZE, PAGES_PER_TICK, remoteRow, type State, SYNC_CHUNK, TICK_BUDGET_MS } from "./logic.ts";

const STATE_KEY = "piperun_mirror_backfill";
const Body = z.object({ tick: z.string().uuid().optional() });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY");
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const url = new URL(req.url);
  const startedAt = Date.now();

  const queueCounts = async () => {
    const out: Record<string, number> = {};
    for (const status of ["pending", "processing", "done", "failed"]) {
      const { count } = await db.from("piperun_mirror_backfill_queue").select("piperun_deal_id", { count: "exact", head: true }).eq("status", status);
      out[status] = count ?? 0;
    }
    return out;
  };
  const loadState = async (): Promise<State> => {
    const { data } = await db.from("cron_state").select("meta").eq("key", STATE_KEY).maybeSingle();
    return (data?.meta as State | null)?.started_at ? (data!.meta as State) : initialState(new Date());
  };
  const saveState = async (state: State) => {
    const { error } = await db.from("cron_state").upsert({ key: STATE_KEY, value: state.finished ? "finished" : "running", meta: state, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw new Error(error.message);
  };

  try {
    if (url.searchParams.get("mode") === "status") {
      const denied = await requireAdminOrService(req, corsHeaders);
      if (denied) return denied;
      return json({ state: await loadState(), queue: await queueCounts() });
    }

    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    if (parsed.data.tick) {
      const { data: ok, error } = await db.rpc("fn_piperun_mirror_backfill_use_tick", { p_id: parsed.data.tick });
      if (error) throw new Error(error.message);
      if (!ok) return json({ error: "Bilhete inválido." }, 401);
    } else {
      const denied = await requireAdminOrService(req, corsHeaders);
      if (denied) return denied;
    }
    if (!PIPERUN_API_KEY) return json({ error: "PIPERUN_API_KEY ausente" }, 500);

    const { data: locked, error: lockError } = await db.rpc("fn_piperun_mirror_backfill_lock", { p_take: true });
    if (lockError) throw new Error(lockError.message);
    if (!locked) return json({ skipped: "em_andamento" });

    let state = await loadState();
    const summary: Record<string, unknown> = {};
    try {
      if (state.finished) {
        await db.rpc("fn_piperun_mirror_backfill_stop");
        return json({ finished: true, state });
      }

      // 1) Listagem do funil da vez
      let rateLimited = false;
      for (let n = 0; n < PAGES_PER_TICK && !state.listing_done; n++) {
        const pipelineId = BACKFILL_PIPELINES[state.idx];
        const key = String(pipelineId);
        const totals = state.totals[key] ?? { remote: null, listed: 0, enqueued: 0, not_in_remote: 0 };
        const res = await piperunGet(PIPERUN_API_KEY, "deals", { show: PAGE_SIZE, page: state.page, pipeline_id: pipelineId, deleted: 0 });
        if (!res.success) { rateLimited = true; summary.list_error = res.status; break; }
        const body = res.data as { data?: Record<string, unknown>[]; meta?: { total?: number; total_pages?: number } };
        const rows = (body?.data ?? []).map(remoteRow).filter((r) => r !== null);
        if (state.page === 1) { totals.remote = body?.meta?.total ?? null; totals.listed = 0; }
        if (rows.length) {
          const { data: added, error } = await db.rpc("fn_piperun_mirror_backfill_enqueue", { p_pipeline: pipelineId, p_pass: state.pass, p_rows: rows });
          if (error) throw new Error(error.message);
          totals.listed += rows.length;
          totals.enqueued += Number(added ?? 0);
        }
        const lastPage = rows.length === 0 || (body?.meta?.total_pages != null && state.page >= body.meta.total_pages);
        state.totals[key] = totals;
        if (lastPage) {
          const { data: gone, error } = await db.rpc("fn_piperun_mirror_backfill_close_pass", { p_pipeline: pipelineId, p_pass: state.pass });
          if (error) throw new Error(error.message);
          totals.not_in_remote += Number(gone ?? 0);
          state = { ...state, idx: state.idx + 1, page: 1 };
          if (state.idx >= BACKFILL_PIPELINES.length) state.listing_done = true;
        } else {
          state.page += 1;
        }
        await saveState(state);
      }

      // 2) Lote de negócios da fila
      let processed = 0, failed = 0;
      const limit = rateLimited ? 0 : batchSize(new Date());
      while (processed + failed < limit && Date.now() - startedAt < TICK_BUDGET_MS) {
        const { data: claimed, error } = await db.rpc("fn_claim_piperun_mirror_backfill", { p_limit: Math.min(SYNC_CHUNK, limit - processed - failed) });
        if (error) throw new Error(error.message);
        const items = (claimed ?? []) as Array<{ deal_id: string; reason: string; attempts: number }>;
        if (!items.length) break;
        const ids = items.map((i) => i.deal_id);
        let perDeal: Array<{ deal_id: string; ok: boolean; status?: number; error?: string; deleted?: boolean; pipeline_id?: number; stage_id?: number; deal_status?: string }> = [];
        let callError: string | null = null;
        try {
          const res = await fetch(`${SUPABASE_URL}/functions/v1/smart-ops-sync-piperun?backfill=1&deal_ids=${ids.join(",")}`, {
            method: "POST", headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
          });
          const out = await res.json().catch(() => ({}));
          perDeal = Array.isArray(out?.per_deal) ? out.per_deal : [];
          if (!res.ok || !perDeal.length) callError = `sync ${res.status}`;
        } catch (e) { callError = e instanceof Error ? e.message : String(e); }

        const { data: present } = await db.from("deals").select("piperun_deal_id,pipeline_id,stage_id,status").in("piperun_deal_id", ids);
        const have = new Map((present ?? []).map((r) => [String(r.piperun_deal_id), r]));
        const now = new Date().toISOString();
        for (const item of items) {
          const r = perDeal.find((p) => String(p.deal_id) === item.deal_id);
          const problem = callError ?? (!r ? "sem_resposta" : !r.ok ? (r.error ?? `piperun ${r.status ?? "?"}`) : !have.has(item.deal_id) ? "negocio_nao_gravado" : (have.get(item.deal_id)?.pipeline_id !== r.pipeline_id || have.get(item.deal_id)?.status !== r.deal_status || (r.stage_id != null && have.get(item.deal_id)?.stage_id !== r.stage_id)) ? "espelho_ainda_divergente" : null);
          if (!problem) {
            processed++;
            if (r?.deleted) await db.from("deals").update({ is_deleted: true }).eq("piperun_deal_id", item.deal_id);
            await db.from("piperun_mirror_backfill_queue").update({ status: "done", processed_at: now, last_error: r?.deleted ? "excluido_no_piperun" : null }).eq("piperun_deal_id", item.deal_id);
          } else {
            failed++;
            await db.from("piperun_mirror_backfill_queue").update({ status: r?.status === 429 ? "pending" : item.attempts >= 3 ? "failed" : "pending", ...(r?.status === 429 ? { attempts: Math.max(0, item.attempts - 1) } : {}), processed_at: now, last_error: String(problem).slice(0, 300) }).eq("piperun_deal_id", item.deal_id);
          }
        }
        // PipeRun recusando consultas: para o lote e volta na próxima fatia.
        if (callError || perDeal.some((p) => p.status === 429)) break;
      }

      // 3) Fila vazia depois da listagem completa: nova conferência ou fim
      if (state.listing_done) {
        const counts = await queueCounts();
        if (counts.pending + counts.processing === 0) {
          if (counts.failed > 0) {
            await db.rpc("fn_piperun_mirror_backfill_stop");
            return json({ ok: false, blocked: "falhas_na_carga", state, queue: counts });
          }
          state = afterDrain(state, new Date());
          await saveState(state);
          await db.from("system_health_logs").insert({
            function_name: "piperun_mirror_backfill", severity: counts.failed > 0 ? "warning" : "info",
            error_type: state.finished ? "backfill_finished" : "backfill_pass_done", details: { state, queue: counts },
          });
          if (state.finished) await db.rpc("fn_piperun_mirror_backfill_stop");
        }
      }
      return json({ ok: true, processed, failed, ...summary, pass: state.pass, pipeline_idx: state.idx, page: state.page, listing_done: state.listing_done, finished: state.finished, elapsed_ms: Date.now() - startedAt });
    } finally {
      await db.rpc("fn_piperun_mirror_backfill_lock", { p_take: false });
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
