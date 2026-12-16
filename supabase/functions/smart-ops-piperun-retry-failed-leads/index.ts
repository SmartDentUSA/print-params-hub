import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { evaluateCommercialIntent } from "../_shared/commercial-intent.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Exponential backoff schedule (minutes) per attempt index (0-based).
// 6 attempts max: 15min, 30min, 1h, 2h, 4h, 8h.
const BACKOFF_MINUTES = [15, 30, 60, 120, 240, 480];
const MAX_ATTEMPTS = BACKOFF_MINUTES.length;

function isCandidate(rp: Record<string, unknown> | null | undefined, force: boolean): boolean {
  if (force) return true;
  const attempts = Number(rp?.["piperun_retry_attempts"] ?? 0);
  if (attempts >= MAX_ATTEMPTS) return false; // exhausted, do not retry anymore
  if (attempts === 0) return true; // never tried via cron
  const lastAt = rp?.["piperun_retry_last_attempt_at"] as string | undefined;
  if (!lastAt) return true;
  const waitMs = BACKOFF_MINUTES[Math.min(attempts - 1, MAX_ATTEMPTS - 1)] * 60_000;
  return Date.now() - new Date(lastAt).getTime() >= waitMs;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  let limit = 25;
  let dryRun = false;
  let emailsFilter: string[] | null = null;
  let force = false;
  let lookbackDays = 7;
  try {
    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      if (typeof body.limit === "number") limit = Math.min(100, body.limit);
      if (body.dry_run === true) dryRun = true;
      if (Array.isArray(body.emails) && body.emails.length > 0) {
        emailsFilter = body.emails.map((e: string) => String(e).toLowerCase().trim()).filter(Boolean);
      }
      if (body.force === true) force = true;
      if (typeof body.lookback_days === "number") lookbackDays = body.lookback_days;
    }
  } catch {}

  let query = supabase
    .from("lia_attendances")
    .select("id, email, raw_payload, created_at, source, form_name, piperun_id")
    .is("merged_into", null)
    .is("piperun_id", null)
    .not("email", "is", null);
  if (emailsFilter) {
    query = query.in("email", emailsFilter);
  } else {
    query = query.gte("created_at", new Date(Date.now() - lookbackDays * 24 * 3600 * 1000).toISOString());
  }
  const { data: leads, error } = await query
    .order("created_at", { ascending: false })
    .limit(Math.max(200, limit * 2));

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const allLeads = (leads || []) as any[];
  const skippedNonCommercial: Array<{ id: string; email: string; reason: string }> = [];

  // First pass: drop non-commercial leads (Astron-only, e-commerce-only, raw WA)
  // and burn them to prevent eternal retries. Force=true bypass is intentional —
  // a human operator may force-create a Deal for a known qualified lead.
  const commercialLeads: any[] = [];
  for (const l of allLeads) {
    const intent = evaluateCommercialIntent(
      {
        source: l.source,
        form_name: l.form_name,
        piperun_id: l.piperun_id,
        email: l.email,
      },
      force,
    );
    if (!intent.eligible) {
      skippedNonCommercial.push({ id: l.id, email: l.email, reason: intent.reason });
      continue;
    }
    commercialLeads.push(l);
  }

  // Burn-down skipped leads: mark as terminally non-retryable so the cron
  // never picks them up again, and log to system_health_logs for audit.
  if (skippedNonCommercial.length > 0 && !dryRun) {
    for (const skip of skippedNonCommercial) {
      const lead = allLeads.find((l) => l.id === skip.id);
      const rp = (lead?.raw_payload as Record<string, unknown> | null) || {};
      const newPayload: Record<string, unknown> = {
        ...rp,
        piperun_retry_skipped_at: new Date().toISOString(),
        piperun_retry_skipped_reason: skip.reason,
        piperun_retry_attempts: 999, // sentinel: exhausted
      };
      delete (newPayload as Record<string, unknown>)["piperun_retry_succeeded_at"];
      await supabase
        .from("lia_attendances")
        .update({ raw_payload: newPayload })
        .eq("id", skip.id);
    }
    await supabase.from("system_health_logs").insert({
      function_name: "smart-ops-piperun-retry-failed-leads",
      severity: "info",
      error_type: "retry_skipped_non_commercial",
      details: { count: skippedNonCommercial.length, skipped: skippedNonCommercial.slice(0, 50) },
    });
    console.log(`[retry-failed] Skipped ${skippedNonCommercial.length} non-commercial leads (Astron/eCommerce/raw WA)`);
  }

  const candidates = commercialLeads.filter((l: any) => {
    const email = (l.email || "").toLowerCase();
    if (!email || /test|teste|example/.test(email)) return false;
    return isCandidate(l.raw_payload as Record<string, unknown> | null, force);
  }).slice(0, limit);

  console.log(`[retry-failed] Sweep: ${allLeads.length} stuck, ${skippedNonCommercial.length} non-commercial skipped, ${candidates.length} eligible (force=${force}, lookback=${lookbackDays}d)`);

  // Dry-run: delegate to preflight to avoid any Piperun writes
  if (dryRun) {
    const candEmails = candidates.map((c: any) => String(c.email || "").toLowerCase()).filter(Boolean);
    const pre = await fetch(`${SUPABASE_URL}/functions/v1/smart-ops-piperun-preflight`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ emails: candEmails }),
    });
    const preJson = await pre.json().catch(() => ({}));
    return new Response(
      JSON.stringify({ dry_run: true, checked: candidates.length, candidates: candidates.map((c: any) => ({ id: c.id, email: c.email, attempts: Number(c.raw_payload?.piperun_retry_attempts ?? 0) })), preflight: preJson }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const results: Array<{ lead_id: string; email: string; ok: boolean; attempts: number; piperun_id?: string | null; error?: string }> = [];

  for (const lead of candidates) {
    const rp = (lead.raw_payload as Record<string, unknown> | null) || {};
    const prevAttempts = Number(rp["piperun_retry_attempts"] ?? 0);
    const newAttempts = prevAttempts + 1;
    try {
      console.log(`[retry-failed] → lead=${lead.id} email=${lead.email} attempt=${newAttempts}/${MAX_ATTEMPTS}`);
      const res = await fetch(`${SUPABASE_URL}/functions/v1/smart-ops-lia-assign`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({ lead_id: lead.id, force: true, trigger: "auto_retry_failed_piperun" }),
      });
      const json = await res.json().catch(() => ({}));
      const reportedPiperunId = json.piperun_id ? String(json.piperun_id) : null;

      // ── POST-UPDATE VERIFICATION ──
      // lia-assign may report a piperun_id while the DB UPDATE silently failed
      // (UNIQUE constraint conflict, RLS, etc). Confirm the lead row actually
      // carries that piperun_id before declaring success — otherwise the lead
      // would be marked succeeded_at and never retried again.
      let persistedPiperunId: string | null = null;
      if (reportedPiperunId) {
        const { data: verify } = await supabase
          .from("lia_attendances")
          .select("piperun_id")
          .eq("id", lead.id)
          .maybeSingle();
        persistedPiperunId = verify?.piperun_id ? String(verify.piperun_id) : null;
      }

      const ok = !!reportedPiperunId && persistedPiperunId === reportedPiperunId;
      let errMsg: string | null;
      if (ok) {
        errMsg = null;
      } else if (reportedPiperunId && persistedPiperunId !== reportedPiperunId) {
        errMsg = `piperun_id_persistence_mismatch: lia-assign reported ${reportedPiperunId} but DB has ${persistedPiperunId || "null"}`;
      } else {
        errMsg = json.error || json.reason || `lia-assign returned no piperun_id (status ${res.status})`;
      }

      // Update retry state with backoff-aware fields. Never set the legacy
      // `piperun_retry_attempted_at` flag (would burn the lead forever).
      const newPayload: Record<string, unknown> = {
        ...rp,
        piperun_retry_last_attempt_at: new Date().toISOString(),
      };
      // Drop legacy field if present (migration handles bulk; this catches stragglers).
      delete (newPayload as Record<string, unknown>)["piperun_retry_attempted_at"];
      if (ok) {
        newPayload.piperun_retry_succeeded_at = new Date().toISOString();
        newPayload.piperun_retry_attempts = 0;
        delete (newPayload as Record<string, unknown>)["piperun_retry_last_error"];
      } else {
        // Lead já vinculado ao CRM e sem nova conversão: repetir não muda nada; encerra as tentativas.
        const terminal = json.skipped === true && json.reason === "existing_lead_no_new_conversion_cdp_only";
        newPayload.piperun_retry_attempts = terminal ? 999 : newAttempts;
        newPayload.piperun_retry_last_error = String(errMsg).slice(0, 500);
      }
      const { error: saveErr } = await supabase.from("lia_attendances").update({ raw_payload: newPayload }).eq("id", lead.id);
      if (saveErr) console.error("[retry-failed] tentativa não registrada; o lead voltará no próximo ciclo", lead.id, saveErr.message);

      // On success, fire seller summary note (fire-and-forget)
      if (ok) {
        fetch(`${SUPABASE_URL}/functions/v1/smart-ops-deal-form-note`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({
            lead_id: lead.id,
            form_name: "Recuperação automática (retry Piperun)",
            responses: [],
          }),
        }).catch((e) => console.warn("[retry-failed] deal-form-note error:", e));
      } else {
        // Per-lead failure log so the cause is auditable.
        const isMismatch = !!reportedPiperunId && persistedPiperunId !== reportedPiperunId;
        try {
          await supabase.from("system_health_logs").insert({
            function_name: "smart-ops-piperun-retry-failed-leads",
            severity: isMismatch || newAttempts >= MAX_ATTEMPTS ? "error" : "warning",
            error_type: isMismatch
              ? "piperun_id_persistence_mismatch"
              : (newAttempts >= MAX_ATTEMPTS ? "piperun_assign_exhausted" : "piperun_retry_failed"),
            lead_email: lead.email,
            details: { lead_id: lead.id, attempts: newAttempts, max_attempts: MAX_ATTEMPTS, error: errMsg, reported_piperun_id: reportedPiperunId, persisted_piperun_id: persistedPiperunId, lia_assign_response: json },
          });
        } catch (logErr) {
          console.warn("[retry-failed] health log insert failed:", logErr);
        }
      }

      console.log(`[retry-failed] ← lead=${lead.id} ok=${ok} reported=${reportedPiperunId || "-"} persisted=${persistedPiperunId || "-"} attempts=${ok ? 0 : newAttempts}`);
      results.push({ lead_id: lead.id, email: lead.email, ok, attempts: ok ? 0 : newAttempts, piperun_id: persistedPiperunId, error: errMsg || undefined });
    } catch (e) {
      const errMsg = String(e);
      console.error(`[retry-failed] ✖ lead=${lead.id} threw:`, errMsg);
      // Even on throw, increment attempts so backoff applies.
      try {
        const newPayload: Record<string, unknown> = {
          ...rp,
          piperun_retry_last_attempt_at: new Date().toISOString(),
          piperun_retry_attempts: newAttempts,
          piperun_retry_last_error: errMsg.slice(0, 500),
        };
        delete (newPayload as Record<string, unknown>)["piperun_retry_attempted_at"];
        await supabase.from("lia_attendances").update({ raw_payload: newPayload }).eq("id", lead.id);
        await supabase.from("system_health_logs").insert({
          function_name: "smart-ops-piperun-retry-failed-leads",
          severity: newAttempts >= MAX_ATTEMPTS ? "error" : "warning",
          error_type: newAttempts >= MAX_ATTEMPTS ? "piperun_assign_exhausted" : "piperun_retry_threw",
          lead_email: lead.email,
          details: { lead_id: lead.id, attempts: newAttempts, error: errMsg },
        });
      } catch {}
      results.push({ lead_id: lead.id, email: lead.email, ok: false, attempts: newAttempts, error: errMsg });
    }
  }

  const okCount = results.filter((r) => r.ok).length;
  console.log(`[retry-failed] Sweep done: ${results.length} processed, ${okCount} succeeded, ${results.length - okCount} failed`);

  // ── Safety-net: backfill PipeRun Person contact for leads whose Person was
  // created/reconciled but whose emails[]/phones[] were never re-published.
  // Catches the Gabrielly-class bug: lia-assign exits via error_no_person
  // (no PUT runs), then another path stamps pessoa_piperun_id later, leaving
  // the Person card blank in PipeRun forever.
  let contactBackfill: { invoked: boolean; lead_count: number } = { invoked: false, lead_count: 0 };
  if (!dryRun && !emailsFilter) {
    try {
      const sinceIso = new Date(Date.now() - 7 * 86400_000).toISOString();
      const { data: orphanCandidates } = await supabase
        .from("lia_attendances")
        .select("id, email, telefone_normalized, telefone_raw, pessoa_piperun_id, created_at")
        .is("merged_into", null)
        .not("pessoa_piperun_id", "is", null)
        .gte("created_at", sinceIso)
        .order("created_at", { ascending: false })
        .limit(200);

      const ids = (orphanCandidates || []).map((l: any) => l.id);
      if (ids.length > 0) {
        // Filter out leads already handled. BUGFIX 2026-07-29: this used to read
        // `details.lead_id`, which these log rows never carry (the id lives in the
        // `lead_id` COLUMN). The set was always empty, so the same ~148 leads were
        // re-sent to the backfill every 15 min forever (~4.7k log rows/day).
        // BUGFIX #2 (2026-07-29): `.limit(5000)` is silently capped at PostgREST's
        // max-rows (1000), so the dedup set was truncated and ~50 already-handled
        // leads leaked back into the batch every tick. Scope the query to the
        // candidate ids instead — exact, bounded, and immune to the row cap.
        const { data: publishedLogs } = await supabase
          .from("system_health_logs")
          .select("lead_id")
          .in("lead_id", ids)
          .in("error_type", [
            "piperun_person_contact_published",
            "piperun_person_contact_backfilled",
            // Quarantine: PipeRun keeps silently rejecting these; retrying is a no-op.
            "piperun_email_silently_rejected",
            "piperun_contact_still_missing_after_resync",
            "piperun_person_contact_backfill_failed",
          ])
          .gte("created_at", sinceIso)
          .not("lead_id", "is", null);
        const publishedIds = new Set(
          (publishedLogs || [])
            .map((l: any) => l?.lead_id)
            .filter(Boolean),
        );
        const targets = (orphanCandidates || []).filter((l: any) => !publishedIds.has(l.id));
        await supabase.from("system_health_logs").insert({
          function_name: "smart-ops-piperun-retry-failed-leads",
          severity: "info",
          error_type: "contact_backfill_target_audit",
          details: {
            candidates: ids.length,
            dedup_log_rows: (publishedLogs || []).length,
            dedup_ids: publishedIds.size,
            targets: targets.length,
            sample_targets: targets.slice(0, 5).map((t: any) => t.id),
          },
        });
        if (targets.length > 0) {
          const batch = targets.slice(0, 50).map((t: any) => t.id);
          contactBackfill = { invoked: true, lead_count: batch.length };
          console.log(`[retry-failed] Safety-net: invoking contact backfill for ${batch.length} leads`);
          await fetch(`${SUPABASE_URL}/functions/v1/piperun-person-contact-backfill`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
            },
            body: JSON.stringify({ lead_ids: batch }),
          }).catch((e) => console.warn("[retry-failed] backfill call failed:", e));
        }
      }
    } catch (e) {
      console.warn("[retry-failed] Safety-net contact backfill error:", e);
    }
  }

  return new Response(
    JSON.stringify({ checked: candidates.length, results, contact_backfill: contactBackfill }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
});