/**
 * piperun-mirror-backfill
 *
 * Carga histórica dos funis CS Onboarding e Estagnados do PipeRun para o CRM do
 * Sistema B, em fatias de um minuto (agendamento temporário `piperun-mirror-backfill`).
 * Só lê o PipeRun. Cada fatia: lista algumas páginas do funil, põe na fila o que falta
 * ou está diferente aqui e manda um lote para `smart-ops-sync-piperun?deal_ids=&backfill=1`
 * (caminho oficial do espelho) e copia anexos para o arquivo privado do CRM. Só desliga o
 * agendamento após duas conferências completas sem falha, divergência ou anexo pendente.
 *
 *   POST {tick}            -> fatia (bilhete criado pelo agendamento; administrador ou chave de serviço também valem)
 *   GET  ?mode=status      -> andamento (administrador ou chave de serviço)
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { piperunGet } from "../_shared/piperun-field-map.ts";
import { requireAdminOrService } from "../_shared/require-admin.ts";
import { afterDrain, afterLastPage, BACKFILL_PIPELINES, batchSize, COOLDOWN_MS, initialState, nextQueueState, PAGE_SIZE, PAGES_PER_TICK, remoteRow, type State, SYNC_CHUNK, TICK_BUDGET_MS } from "./logic.ts";

const FILE_BUCKET = "crm-deal-files";
const FILES_PER_TICK = 60;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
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
  const fileCounts = async () => {
    const out: Record<string, number> = {};
    for (const status of ["pending", "processing", "done", "failed"]) {
      const { count, error } = await db.from("piperun_file_archive").select("file_key", { count: "exact", head: true }).eq("status", status);
      if (error) throw new Error(error.message);
      out[status] = count ?? 0;
    }
    return out;
  };
  // Copia o arquivo e registra no negócio; repetir não duplica (caminho único por arquivo).
  const copyFile = async (f: { file_key: string; piperun_deal_id: string; file_name: string; url: string; source_created_at: string | null; attempts: number }) => {
    try {
      const { data: deal } = await db.from("deals").select("id,lead_id").eq("piperun_deal_id", f.piperun_deal_id).maybeSingle();
      if (!deal) throw new Error("negocio_ausente");
      const res = await fetch(f.url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) { await res.body?.cancel(); throw new Error(`download ${res.status}`); }
      if (Number(res.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) { await res.body?.cancel(); throw new Error("arquivo_grande"); }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const mime = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0];
      // Página de erro ou de login não é o anexo.
      if (!bytes.length || (mime === "text/html" && !/\.html?$/i.test(f.file_name))) throw new Error("conteudo_invalido");
      const safe = f.file_name.normalize("NFD").replace(/[^\w.-]+/g, "_").slice(-120);
      const path = `piperun/${f.piperun_deal_id}/${f.file_key.replace(":", "-")}-${safe}`;
      const up = await db.storage.from(FILE_BUCKET).upload(path, bytes, { contentType: mime, upsert: true });
      if (up.error) throw new Error(up.error.message);
      const { data: row } = await db.from("crm_deal_files").select("id").eq("storage_path", path).maybeSingle();
      if (!row) {
        const { error } = await db.from("crm_deal_files").insert({ deal_id: deal.id, lead_id: deal.lead_id, storage_path: path, file_name: f.file_name,
          mime_type: mime, size_bytes: bytes.length, created_by_name: "PipeRun", ...(f.source_created_at ? { created_at: f.source_created_at } : {}) });
        if (error) throw new Error(error.message);
      }
      await db.from("piperun_file_archive").update({ status: "done", storage_path: path, size_bytes: bytes.length, copied_at: new Date().toISOString(), last_error: null }).eq("file_key", f.file_key);
    } catch (e) {
      await db.from("piperun_file_archive").update({ status: f.attempts >= 5 ? "failed" : "pending", last_error: String(e instanceof Error ? e.message : e).slice(0, 300) }).eq("file_key", f.file_key);
    }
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
      const state = await loadState();
      const { data: divergences } = await db.rpc("fn_piperun_mirror_backfill_divergences", { p_pass: state.pass }).limit(200);
      return json({ state, queue: await queueCounts(), files: await fileCounts(), divergences });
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
      const cooling = Date.parse(state.cooldown_until ?? "") > Date.now();
      let rateLimited = cooling;
      for (let n = 0; n < PAGES_PER_TICK && !state.listing_done && !cooling; n++) {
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
          const { count: seen, error: seenError } = await db.from("piperun_mirror_backfill_seen")
            .select("piperun_deal_id", { count: "exact", head: true }).eq("pipeline_id", pipelineId).eq("pass", state.pass);
          if (seenError) throw new Error(seenError.message);
          const end = afterLastPage(state, pipelineId, seen ?? 0, body?.meta?.total ?? totals.remote);
          if (end.close) {
            const { data: gone, error } = await db.rpc("fn_piperun_mirror_backfill_close_pass", { p_pipeline: pipelineId, p_pass: state.pass });
            if (error) throw new Error(error.message);
            totals.not_in_remote += Number(gone ?? 0);
          }
          state = end.state;
        } else {
          state.page += 1;
        }
        await saveState(state);
      }

      // 2) Lote de negócios da fila
      let processed = 0, failed = 0;
      const limit = rateLimited ? 0 : batchSize(new Date());
      // Só restam repetições: um negócio por chamada, para um negócio pesado não derrubar os vizinhos.
      const { count: fresh } = await db.from("piperun_mirror_backfill_queue").select("piperun_deal_id", { count: "exact", head: true }).eq("status", "pending").is("last_error", null);
      const chunk = fresh === 0 ? 1 : SYNC_CHUNK;
      while (processed + failed < limit && Date.now() - startedAt < TICK_BUDGET_MS) {
        const { data: claimed, error } = await db.rpc("fn_claim_piperun_mirror_backfill", { p_limit: Math.min(chunk, limit - processed - failed) });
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
          // Apagado de vez no PipeRun: a cópia daqui é a única e fica como está.
          const goneRemote = !callError && r?.status === 404 && have.has(item.deal_id);
          const problem = goneRemote ? null : callError ?? (!r ? "sem_resposta" : !r.ok ? (r.error ?? `piperun ${r.status ?? "?"}`) : !have.has(item.deal_id) ? "negocio_nao_gravado" : (have.get(item.deal_id)?.pipeline_id !== r.pipeline_id || have.get(item.deal_id)?.status !== r.deal_status || (r.stage_id != null && have.get(item.deal_id)?.stage_id !== r.stage_id)) ? "espelho_ainda_divergente" : null);
          if (!problem) {
            processed++;
            if (r?.deleted) await db.from("deals").update({ is_deleted: true }).eq("piperun_deal_id", item.deal_id);
            await db.from("piperun_mirror_backfill_queue").update({ status: "done", processed_at: now, last_error: goneRemote ? "nao_existe_mais_no_piperun" : r?.deleted ? "excluido_no_piperun" : null }).eq("piperun_deal_id", item.deal_id);
          } else {
            failed++;
            await db.from("piperun_mirror_backfill_queue").update({ ...nextQueueState(r?.status, item.attempts), processed_at: now, last_error: String(problem).slice(0, 300) }).eq("piperun_deal_id", item.deal_id);
          }
        }
        // PipeRun recusando consultas: para o lote e volta na próxima fatia.
        if (perDeal.some((p) => p.status === 429)) { rateLimited = true; break; }
        if (callError) break;
      }

      if (rateLimited && !cooling) {
        state.cooldown_until = new Date(Date.now() + COOLDOWN_MS).toISOString();
        await saveState(state);
      }

      // 3) Anexos: não usam a cota de consultas do PipeRun
      let copied = 0;
      while (copied < FILES_PER_TICK && Date.now() - startedAt < TICK_BUDGET_MS) {
        const { data: files, error } = await db.rpc("fn_claim_piperun_file_archive", { p_limit: 6 });
        if (error) throw new Error(error.message);
        if (!files?.length) break;
        await Promise.all(files.map(copyFile));
        copied += files.length;
      }
      summary.files = copied;

      // 4) Fila vazia depois da listagem completa: nova conferência, bloqueio ou fim
      if (state.listing_done) {
        const counts = await queueCounts();
        if (counts.pending + counts.processing === 0) {
          const files = await fileCounts();
          const { count: divergences, error } = await db.rpc("fn_piperun_mirror_backfill_divergences", { p_pass: state.pass }, { count: "exact", head: true }).eq("bloqueia", true);
          if (error || divergences == null) throw new Error(error?.message ?? "conferencia_indisponivel");
          const before = `${state.pass}:${state.blocked ?? ""}`;
          state = afterDrain(state, new Date(), { failures: counts.failed, divergences, files: files.pending + files.processing + files.failed });
          await saveState(state);
          if (`${state.pass}:${state.blocked ?? ""}` !== before || state.finished) {
            await db.from("system_health_logs").insert({
              function_name: "piperun_mirror_backfill", severity: state.blocked ? "warning" : "info",
              error_type: state.finished ? "backfill_finished" : state.blocked ? "backfill_blocked" : "backfill_pass_done",
              details: { state, queue: counts, files, divergences },
            });
          }
          if (state.finished) await db.rpc("fn_piperun_mirror_backfill_stop");
        }
      }
      return json({ ok: true, processed, failed, ...summary, pass: state.pass, pipeline_idx: state.idx, page: state.page, listing_done: state.listing_done, finished: state.finished, blocked: state.blocked ?? null, elapsed_ms: Date.now() - startedAt });
    } finally {
      await db.rpc("fn_piperun_mirror_backfill_lock", { p_take: false });
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
