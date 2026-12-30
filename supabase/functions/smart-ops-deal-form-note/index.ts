import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { addDealNote, mapAttendanceToDealCustomFields, customFieldsToDealPayload, piperunPut } from "../_shared/piperun-field-map.ts";
import { buildSellerDealSummaryHTML } from "../_shared/seller-summary.ts";
import { claimSellerNoteSlot, releaseSellerNoteSlot } from "../_shared/seller-note-lock.ts";
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version", "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS" };
import { syncFormNote } from "../_shared/form-note-sync.ts";
import { requireStaffOrService } from "../_shared/require-staff.ts";
import { verifyLeadTicket } from "../_shared/lead-ticket.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };


const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function getPiperunDealId(
  supabase: ReturnType<typeof createClient>,
  leadId: string,
  retries = 4,
  delayMs = 4000,
): Promise<number | null> {
  for (let i = 0; i < retries; i++) {
    const { data } = await supabase
      .from("lia_attendances")
      .select("piperun_id")
      .eq("id", leadId)
      .is("merged_into", null)
      .maybeSingle();

    if (data?.piperun_id) return Number(data.piperun_id);

    if (i < retries - 1) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { lead_id, form_name, responses, lead_ticket } = await req.json();

    if (!lead_id || !Array.isArray(responses) || !responses.length) {
      return json({ error: "lead_id and responses are required" }, 400);
    }
    // Visitante só registra a nota do cadastro que acabou de enviar (comprovante da entrada pública);
    // sem comprovante, apenas a equipe logada ou o próprio servidor.
    if (!(await verifyLeadTicket(lead_id, lead_ticket))) {
      const denied = await requireStaffOrService(req);
      if (denied) return denied;
    }

    const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY") || Deno.env.get("PIPERUN_API_TOKEN");
    if (!PIPERUN_API_KEY) {
      return json({ error: "PIPERUN_API_KEY not configured" }, 500);
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Wait for lia-assign to populate piperun_id (runs in parallel)
    const dealId = await getPiperunDealId(supabase, lead_id);

    if (!dealId) {
      EdgeRuntime.waitUntil(syncFormNote(supabase, lead_id).catch(async (error) => {
        console.error("[deal-form-note] deferred note failed", error);
        await supabase.from("system_health_logs").insert({ function_name: "smart-ops-deal-form-note", severity: "error", error_type: "crm_note_sync_failed", details: { lead_id } });
      }));
      console.warn(`[deal-form-note] No piperun_id found for lead ${lead_id} after retries`);
      return json({ ok: true, queued: true, reason: "awaiting_deal_id" });
    }

    // Build full seller summary with the just-submitted form highlighted
    const { data: fullLead } = await supabase
      .from("lia_attendances")
      .select("*")
      .eq("id", lead_id)
      .is("merged_into", null)
      .single();

    // Sync form answers into the Deal custom fields (only custom_fields —
    // never owner, stage, pipeline or origin, preserving the Golden Rule).
    // Without this, answers arriving after deal creation only reached the note.
    if (fullLead) {
      try {
        const cfs = mapAttendanceToDealCustomFields(fullLead as Record<string, unknown>);
        const cfPayload = customFieldsToDealPayload(cfs);
        if (cfPayload.length > 0) {
          const r = await piperunPut(PIPERUN_API_KEY, `deals/${dealId}`, { custom_fields: cfPayload });
          console.log(`[deal-form-note] Deal ${dealId} custom fields update: ${r.success} (${r.status})`);
          if (r.success) {
            await supabase.from("lia_attendances").update({ piperun_custom_fields: cfs }).eq("id", lead_id);
          }
        }
      } catch (e) {
        console.warn("[deal-form-note] custom fields update failed:", e);
      }
    }

    let noteText: string;
    let hash: string | null = null;
    if (fullLead) {
      const built = await buildSellerDealSummaryHTML(
        supabase,
        fullLead as Record<string, unknown>,
        { highlightFormName: form_name, highlightFormResponses: responses, dealId: dealId },
      );
      noteText = built.html;
      hash = built.hash;

      // ── Per-deal claim: 1 note per (deal_id, content_hash), 60s burst floor per lead ──
      const claim = await claimSellerNoteSlot(supabase, { dealId, leadId: lead_id, contentHash: hash });
      if (!claim.ok) {
        if (claim.reason !== "duplicate_same_hash") {
          EdgeRuntime.waitUntil(syncFormNote(supabase, lead_id).catch(async (error) => {
            console.error("[deal-form-note] retry failed", error);
            await supabase.from("system_health_logs").insert({ function_name: "smart-ops-deal-form-note", severity: "error", error_type: "crm_note_sync_failed", details: { lead_id } });
          }));
          return json({ ok: true, deal_id: dealId, queued: true });
        }
        console.log(`[deal-form-note] Skipping (${claim.reason}) — deal=${dealId} lead=${lead_id}`);
        return json({ ok: true, deal_id: dealId, duplicate_skipped: true, reason: claim.reason });
      }
    } else {
      const lines = responses.map(
        (r: { label: string; value: string }) => `• <b>${esc(r.label)}:</b> ${esc(r.value)}<br>`,
      );
      noteText = `<b>📝 Respostas do Formulário: ${esc(form_name || "Formulário")}</b><br><br>${lines.join("")}`;
    }

    const result = await addDealNote(PIPERUN_API_KEY, dealId, noteText);
    // Release the per-deal slot if the actual POST failed so retries can succeed.
    if (!result.success && hash) {
      await releaseSellerNoteSlot(supabase, { dealId, contentHash: hash });
    }

    console.log(`[deal-form-note] Note added to deal ${dealId} for lead ${lead_id}:`, result.success);

    return json({ ok: result.success, deal_id: dealId }, result.success ? 200 : 502);
  } catch (err) {
    console.error("[deal-form-note] Error:", err);
    return json({ error: String(err) }, 500);
  }
});
