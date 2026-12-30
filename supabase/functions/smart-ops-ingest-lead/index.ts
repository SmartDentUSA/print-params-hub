import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { publicMayWrite } from "../_shared/lead-public-fields.ts";
import { signLeadTicket } from "../_shared/lead-ticket.ts";
import { touchpointKey, trackingFromPayload } from "../_shared/event-tracking.ts";
import { sendLeadToSellFlux, sendCampaignViaSellFlux } from "../_shared/sellflux-field-map.ts";
import { mergeSmartLead } from "../_shared/lead-enrichment.ts";
import { validateLeadIdentity, logRejectedLead, sanitizeDisplayName } from "../_shared/lead-identity-guard.ts";
import { normalizeBrazilianPhone } from "../_shared/phone-normalize.ts";
import { resolveFormProduct } from "../_shared/form-product.ts";
import { pickPhoneMatch, escapeLike } from "./phone-match.ts";
import { finishAssignmentRun, recordAssignmentRun, startAssignmentRun } from "../_shared/assignment-run.ts";
import {
  canonicalizeArea,
  canonicalizeSpecialty,
  canonicalizeScanner,
  canonicalizePrinter,
} from "../_shared/dental-taxonomy.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const normalizePhone = normalizeBrazilianPhone;

// ── Column allowlist cache ──
// Prevents "column X not found in schema cache" errors when unknown slugged
// keys (e.g. `area_de_atuacao`, `qual_a_sua_area_de_atuacao`) sneak into the
// auto-forward block below and land on an INSERT/UPDATE against lia_attendances.
let _liaColumnsCache: Set<string> | null = null;
async function getLiaColumns(
  supabase: ReturnType<typeof createClient>,
): Promise<Set<string> | null> {
  if (_liaColumnsCache) return _liaColumnsCache;
  try {
    const { data, error } = await supabase.rpc("list_table_columns", { p_table: "lia_attendances" });
    if (!error && Array.isArray(data) && data.length > 0) {
      _liaColumnsCache = new Set((data as Array<{ column_name: string }>).map((r) => r.column_name));
      return _liaColumnsCache;
    }
    console.warn("[ingest-lead] list_table_columns returned no rows:", error);
  } catch (e) {
    console.warn("[ingest-lead] list_table_columns RPC failed:", e);
  }
  // Fail open — we prefer occasional PGRST204 (already logged) over silently
  // dropping every enrichment field.
  return null;
}

// Fontes comerciais que devem forçar criação de novo Deal no Funil de Vendas
// quando o lead já existe em outro funil (ex.: Estagnados, Reativação).
const NEW_DEAL_SOURCES = new Set([
  "meta_lead_ads",
  "meta_lead_ad",
  "formulario",
  "form",
  "vendedor_direto",
]);

function normalizeAscii(s: string): string {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}
function extractField(payload: Record<string, unknown>, ...keys: string[]): string | null {
  const needles = keys.map((k) => normalizeAscii(k));
  for (const needle of needles) {
    for (const [k, v] of Object.entries(payload)) {
      if (!v) continue;
      const nk = normalizeAscii(k);
      if (nk.includes(needle)) {
        const raw = String(v).trim();
        // NUNCA desfazer slug em identificadores: e-mails legítimos usam "_"
        // (`vini_valiatti@hotmail.com`) e telefones não têm slug.
        if (raw.includes("@") || /^[+\d][\d\s().-]{6,}$/.test(raw)) {
          return raw.replace(/\s+/g, " ").trim();
        }
        // Unslug values that arrived slugged from Meta (`clínica_ou_consultório`)
        return String(v).replace(/_/g, " ").replace(/\s+/g, " ").trim();
      }
    }
  }
  return null;
}

function detectProductFromFormName(formName: string | null): string | null {
  if (!formName) return null;
  const upper = formName.toUpperCase();
  // Forms específicos Meta Ads — checados ANTES das regras genéricas para
  // evitar que "IMPRESSORA"/"SCANNER" capturem incorretamente.
  // Obs.: form_name no Piperun usa "INO110" por nomenclatura legada,
  // mas o produto vendido é "BLZ INO100 PLUS + NOTEBOOK".
  if (upper.includes("INO110") || upper.includes("INO100")) return "BLZ INO100 PLUS + NOTEBOOK";
  if (upper.includes("INO200") || upper.includes("INO 200")) return "BLZ INO200";
  if (upper.includes("GLAZEON")) return "GlazeON";
  if (upper.includes("POSCURA") || upper.includes("PÓSCURA") || upper.includes("PÓS-CURA")) return "ShapeCure V";
  // BLZ- Smart Dent (form histórico genérico) → BLZ INO200 (decisão comercial)
  if (/(^|[^A-Z])BLZ([\s-]|$)/i.test(formName) && !upper.includes("INO110") && !upper.includes("INO100")) return "BLZ INO200";
  if (upper.includes("VITALITY")) return "Vitality";
  if (upper.includes("EDGEMINI") || upper.includes("EDGE MINI")) return "EdgeMini";
  if (upper.includes("IOCONNECT") || upper.includes("IO CONNECT")) return "IoConnect";
  if (upper.includes("EBOOK") || upper.includes("PLACA")) return "Ebook/Placa";
  // exocad: usar o nome canônico do catálogo (system_a_catalog) em vez do rótulo
  // genérico "exocad", que chegava errado no card do Deal no PipeRun.
  if (upper.includes("EXOPLAN")) return "Exoplan";
  if (upper.includes("EXOCAD") || upper.includes("DENTALCAD")) return "DentalCAD - Software CAD da exocad";
  if (upper.includes("MEDIT")) return "Medit";
  if (upper.includes("MIICRAFT") || upper.includes("MII CRAFT")) return "MiiCraft";
  // "Impresoras - Smart Dent" (form Meta Ads em espanhol) → RayShape Edge mini
  if (upper.includes("IMPRESORAS")) return "RayShape Edge mini";
  if (upper.includes("SCANNER")) return "Scanner Intraoral";
  if (upper.includes("IMPRESSORA") || upper.includes("PRINTER")) return "Impressora 3D";
  if (upper.includes("RESINA") || upper.includes("RESIN")) return "Resinas";
  return null;
}

function normalizeIdentityForKey(email: string | null | undefined, phone: string | null | undefined): string {
  const cleanEmail = String(email || "").toLowerCase().trim();
  if (cleanEmail) return cleanEmail;
  const cleanPhone = String(phone || "").replace(/\D/g, "");
  return cleanPhone || "unknown";
}

function buildConversionKey(params: {
  source: string;
  formName: string | null;
  formId?: unknown;
  leadgenId?: unknown;
  email?: string | null;
  phone?: string | null;
  submissionId?: unknown;
}): string | null {
  const source = String(params.source || "").toLowerCase();
  const formName = String(params.formName || "").trim();
  const formId = params.formId ? String(params.formId).trim() : "";
  const leadgenId = params.leadgenId ? String(params.leadgenId).trim() : "";
  const submissionId = params.submissionId ? String(params.submissionId).trim() : "";
  if (source === "meta_lead_ads") {
    if (formId && leadgenId) return `meta:${formId}:${leadgenId}`;
    if (formId) return `meta:${formId}:${normalizeIdentityForKey(params.email, params.phone)}`;
    if (leadgenId) return `meta:lead:${leadgenId}`;
  }
  if (submissionId && formName) return `form:${formName}:${submissionId}`;
  // Formulários do sistema sem submission_id (sorteio, eventos, etc.): cada
  // envio conta como conversão nova; janela de 10 min absorve duplo clique/retry.
  if (formName && source !== "meta_lead_ads" && (params.email || params.phone)) {
    const bucket = Math.floor(Date.now() / 600000);
    return `form:${formName}:${normalizeIdentityForKey(params.email, params.phone)}:${bucket}`;
  }
  return null;
}

function conversionKeyExistsInFormData(formData: unknown, key: string): boolean {
  if (!formData || typeof formData !== "object") return false;
  try {
    return JSON.stringify(formData).includes(key);
  } catch {
    return false;
  }
}

function conversionKeyExistsInLeadHistory(lead: Record<string, any>, key: string): boolean {
  return conversionKeyExistsInFormData(lead.form_data, key) ||
    conversionKeyExistsInFormData(lead.raw_payload?.form_submissions, key) ||
    conversionKeyExistsInFormData(lead.raw_payload?.latest_payload, key);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const payload = await req.json();
    // Só o próprio servidor (chave de serviço) grava campos internos; visitantes passam pelo filtro de campos.
    const trustedCaller = (req.headers.get("authorization") ?? "").replace(/^bearer\s+/i, "").trim() === SERVICE_ROLE_KEY;

    console.log("[ingest-lead] Payload recebido:", JSON.stringify(payload).slice(0, 500));

    // ─── TELEMETRY: prova de recebimento ───
    // Garante registro de TODA invocação no system_health_logs, mesmo
    // antes de qualquer validação / dedupe. Fundamental para detectar
    // gaps onde o Meta deveria estar chamando e não está.
    try {
      const _telSource =
        (payload && typeof payload === "object" && (payload as Record<string, unknown>).source) || null;
      const _telLeadgen =
        (payload as Record<string, unknown>).meta_leadgen_id ||
        (payload as Record<string, unknown>).platform_lead_id ||
        (payload as Record<string, unknown>).leadgen_id ||
        null;
      const _telFormId =
        (payload as Record<string, unknown>).platform_form_id ||
        (payload as Record<string, unknown>).meta_form_id ||
        null;
      const _telFormName =
        (payload as Record<string, unknown>).form_name ||
        (payload as Record<string, unknown>).formName ||
        null;
      const _telEmail =
        (payload as Record<string, unknown>).email ||
        (payload as Record<string, unknown>).user_email ||
        null;
      const _telPhone =
        (payload as Record<string, unknown>).phone ||
        (payload as Record<string, unknown>).telefone ||
        (payload as Record<string, unknown>).phone_number ||
        null;
      supabase.from("system_health_logs").insert({
        function_name: "smart-ops-ingest-lead",
        severity: "info",
        error_type: "ingest_lead_received",
        lead_email: _telEmail ? String(_telEmail) : null,
        details: {
          source: _telSource,
          leadgen_id: _telLeadgen ? String(_telLeadgen) : null,
          form_id: _telFormId ? String(_telFormId) : null,
          form_name: _telFormName ? String(_telFormName) : null,
          phone: _telPhone ? String(_telPhone) : null,
          received_at: new Date().toISOString(),
          headers: {
            user_agent: req.headers.get("user-agent"),
            x_forwarded_for: req.headers.get("x-forwarded-for"),
          },
        },
      }).then(() => {}, () => {});
    } catch {}

    // ─── IDEMPOTENCY GUARD (Meta Lead Ads / SellFlux re-delivery) ───
    // Meta and SellFlux frequently re-deliver the SAME leadgen_id every 2 min,
    // causing the same lead to be re-processed dozens of times → re-triggering
    // lia-assign, SellFlux sync, deal-form-note and seller-summary in a loop.
    // If we already have an event for this exact leadgen_id in the last 6h,
    // short-circuit immediately.
    const dedupeId =
      payload.meta_leadgen_id ||
      payload.platform_lead_id ||
      payload.leadgen_id ||
      null;
    // ── META RE-DELIVERY UNIVERSAL ROUTE ──
    // Quando a dedupe (HARD ou FAMILY) bate em re-entrega Meta com form_name,
    // NÃO abortamos: agendamos enrichment + régua de deal universal para
    // rodar depois que extrairmos os campos do payload (~linha 395).
    const payloadHasMetaForm =
      payload.source === "meta_lead_ads" &&
      Boolean(payload.form_name || payload.formName || payload.form);
    let deferredRedeliveryCanonicalId: string | null = null;
    let deferredRedeliveryVia: string | null = null;
    if (dedupeId) {
      try {
        const supabaseDedupe = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
        // ─── HARD-DEDUPE: by dedicated column platform_lead_id ───
        // If we already persisted this Meta leadgen_id on a lead — either as
        // the current platform_lead_id OR archived in
        // raw_payload.previous_platform_lead_ids — the cron is re-delivering
        // the same lead. Short-circuit immediately. Checking the archive
        // closes the X↔Y alternation loop where two leadgen_ids ping-pong
        // and keep overwriting platform_lead_id forever.
        const { data: priorLead } = await supabaseDedupe
          .from("lia_attendances")
          .select("id, pessoa_piperun_id, piperun_id, merged_into")
          .or(
            `platform_lead_id.eq.${String(dedupeId)},raw_payload->previous_platform_lead_ids.cs.["${String(dedupeId)}"]`,
          )
          .is("merged_into", null)
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();
        if (priorLead) {
          if (payloadHasMetaForm) {
            deferredRedeliveryCanonicalId = priorLead.id;
            deferredRedeliveryVia = "hard_dedupe_universal";
            console.log(
              `[ingest-lead] HARD_DEDUPE_DEFERRED → universal redelivery route for lead ${priorLead.id}`,
            );
          } else {
          console.log(
            `[ingest-lead] HARD_DEDUPE_SKIPPED: platform_lead_id=${dedupeId} already on lead ${priorLead.id} (pessoa=${priorLead.pessoa_piperun_id ?? "n/a"})`,
          );
          return new Response(
            JSON.stringify({
              success: true,
              duplicate_skipped: true,
              dedupe_id: String(dedupeId),
              dedupe_via: "platform_lead_id_or_archive",
              lead_id: priorLead.id,
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
          }
        }
        // ─── FAMILY-KEY DEDUPE (Meta) — LIFETIME ───
        // Business rule: a Meta Lead Ads respondent NEVER answers the same
        // (platform_form_id + identity) combination more than once. Any
        // re-delivery from Meta's pull cron with the same form_id + email/phone
        // is a duplicate forever — no time window. Archive the new leadgen_id
        // on the canonical lead and skip ingestion entirely.
        if (payload.source === "meta_lead_ads") {
          const famEmail = String(payload.email || "").toLowerCase().trim();
          const famPhoneRaw = String(payload.phone_number || payload.phone || payload.telefone || "");
          const famPhone = famPhoneRaw ? normalizePhone(famPhoneRaw) : null;
          const famFormId = payload.platform_form_id || payload.meta_form_id || null;
          if (famFormId && (famEmail || famPhone)) {
            const identityFilter = [
              famEmail ? `email.eq.${famEmail}` : null,
              famPhone ? `telefone_normalized.eq.${famPhone}` : null,
            ].filter(Boolean).join(",");
            const { data: famLead } = await supabaseDedupe
              .from("lia_attendances")
              .select("id, platform_lead_id, raw_payload, created_at")
              .eq("platform_form_id", String(famFormId))
              .or(identityFilter)
              .is("merged_into", null)
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            if (famLead) {
              // Archive the new leadgen_id so future HARD_DEDUPE catches it.
              try {
                const archive = new Set<string>([
                  ...((famLead.raw_payload?.previous_platform_lead_ids as string[] | undefined) || []),
                  String(dedupeId),
                ]);
                if (famLead.platform_lead_id && famLead.platform_lead_id !== String(dedupeId)) {
                  archive.add(String(famLead.platform_lead_id));
                }
                await supabaseDedupe
                  .from("lia_attendances")
                  .update({
                    raw_payload: {
                      ...(famLead.raw_payload || {}),
                      previous_platform_lead_ids: Array.from(archive),
                    },
                  })
                  .eq("id", famLead.id);
              } catch (e) {
                console.warn("[ingest-lead] family-archive write failed:", e);
              }
              try {
                await supabaseDedupe.from("system_health_logs").insert({
                  function_name: "smart-ops-ingest-lead",
                  severity: "info",
                  event_type: "meta_family_dedupe_lifetime",
                  lead_email: famEmail || null,
                  details: {
                    form_id: String(famFormId),
                    phone: famPhone,
                    new_leadgen_id: String(dedupeId),
                    canonical_lead_id: famLead.id,
                  },
                });
              } catch {}
              console.log(
                `[ingest-lead] FAMILY_DEDUPE_LIFETIME_SKIPPED: form_id=${famFormId} email=${famEmail} phone=${famPhone} → lead ${famLead.id} (new leadgen_id ${dedupeId} archived)`,
              );
              if (payloadHasMetaForm) {
                deferredRedeliveryCanonicalId = famLead.id;
                deferredRedeliveryVia = "family_dedupe_universal";
                console.log(
                  `[ingest-lead] FAMILY_DEDUPE_DEFERRED → universal redelivery route for lead ${famLead.id}`,
                );
              } else {
              return new Response(
                JSON.stringify({
                  success: true,
                  duplicate_skipped: true,
                  dedupe_id: String(dedupeId),
                  dedupe_via: "family_key_lifetime",
                  lead_id: famLead.id,
                }),
                { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
              );
              }
            }
          }
        }
        const { data: priorEvent } = await supabaseDedupe
          .from("lead_activity_log")
          .select("id, event_timestamp, lead_id")
          .eq("entity_id", String(dedupeId))
          .in("event_type", ["meta_ads_lead_entry", "sellflux_lead_entry", "form_submission"])
          .gte("event_timestamp", new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString())
          .order("event_timestamp", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (priorEvent?.lead_id) {
          // ── ORPHAN-EVENT GUARD ──
          // Validate that the lead referenced by the prior activity event ACTUALLY
          // represents this payload (same platform_lead_id OR same email OR same
          // normalized phone). Otherwise the activity_log row is a ghost from a
          // previous absorption (phone-match against a different email), and
          // honouring it would lose every retry of the new lead forever.
          const incomingEmail = String(payload.email || payload.user_email || "").toLowerCase().trim();
          const incomingPhoneRaw = String(
            payload.phone_number || payload.phone || payload.telefone || payload.celular || "",
          );
          const incomingPhone = incomingPhoneRaw ? normalizePhone(incomingPhoneRaw) : null;
          const { data: priorLeadRow } = await supabaseDedupe
            .from("lia_attendances")
            .select("id, email, telefone_normalized, platform_lead_id, raw_payload")
            .eq("id", priorEvent.lead_id)
            .maybeSingle();
          const altIds: string[] = Array.isArray(
            (priorLeadRow?.raw_payload as Record<string, unknown> | null)
              ?.previous_platform_lead_ids,
          )
            ? ((priorLeadRow!.raw_payload as Record<string, unknown>).previous_platform_lead_ids as string[])
            : [];
          const identityMatches = !!priorLeadRow && (
            String(priorLeadRow.platform_lead_id || "") === String(dedupeId) ||
            altIds.includes(String(dedupeId)) ||
            (incomingEmail && String(priorLeadRow.email || "").toLowerCase() === incomingEmail) ||
            (incomingPhone && String(priorLeadRow.telefone_normalized || "") === incomingPhone)
          );
          if (identityMatches) {
            console.log(
              `[ingest-lead] DUPLICATE_SKIPPED: leadgen_id=${dedupeId} already processed at ${priorEvent.event_timestamp} (lead ${priorEvent.lead_id})`,
            );
            return new Response(
              JSON.stringify({
                success: true,
                duplicate_skipped: true,
                dedupe_id: String(dedupeId),
                prior_event_at: priorEvent.event_timestamp,
                lead_id: priorEvent.lead_id,
              }),
              { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
            );
          }
          console.warn(
            `[ingest-lead] IDENTITY_COLLISION_ORPHAN: activity_log entity_id=${dedupeId} points to lead ${priorEvent.lead_id} ` +
            `(email=${priorLeadRow?.email ?? "n/a"}, platform_lead_id=${priorLeadRow?.platform_lead_id ?? "n/a"}) ` +
            `but incoming payload (email=${incomingEmail || "n/a"}, phone=${incomingPhone || "n/a"}) does not match. ` +
            `Proceeding with normal ingest.`,
          );
          try {
            await supabaseDedupe.from("system_health_logs").insert({
              function_name: "smart-ops-ingest-lead",
              severity: "warning",
              event_type: "identity_collision_orphan",
              lead_email: incomingEmail || null,
              details: {
                dedupe_id: String(dedupeId),
                prior_lead_id: priorEvent.lead_id,
                prior_lead_email: priorLeadRow?.email ?? null,
                prior_lead_platform_lead_id: priorLeadRow?.platform_lead_id ?? null,
                incoming_phone: incomingPhone,
              },
            });
          } catch {}
        }
      } catch (dedupeErr) {
        console.warn("[ingest-lead] dedupe check failed (non-blocking):", dedupeErr);
      }
    }

    // --- Fix: declare source from payload ---
    const source = payload.source || payload.utm_source || "formulario";
    let formName: string | null = payload.form_name || payload.formName || payload.form || null;
    const formPurpose: string | null = payload.form_purpose || null;

    // ── Loja Integrada: normalizar formulário de orçamento ──
    // Front-end posta form_name="produto_sob_consulta" cru. Renomeamos para o
    // label oficial usado no PipeRun (Origin) e fixamos a campanha orgânica.
    const ECOM_QUOTE_LABEL    = "# - Orçamento e-commerce";
    const ECOM_QUOTE_CAMPAIGN = "# - Orgânico e-commerce";
    const isEcomQuote =
      source === "loja_integrada" &&
      (formName === "produto_sob_consulta" || formName === ECOM_QUOTE_LABEL);
    if (isEcomQuote) {
      formName = ECOM_QUOTE_LABEL;
      payload.form_name       = ECOM_QUOTE_LABEL;
      payload.origem_campanha = ECOM_QUOTE_CAMPAIGN;
      payload.utm_campaign    = ECOM_QUOTE_CAMPAIGN;
    }

    // --- Extract fields with EXPLICIT keys (avoid form_name collision) ---
    const nomeRaw = payload.nome || payload.full_name || payload.name || payload.user_name ||
      [payload.first_name, payload.last_name].filter(Boolean).join(" ").trim() || "Sem nome";
    // Meta Lead Ads pode entregar nomes escritos com fontes decorativas
    // (Mathematical Alphanumeric Symbols, U+1D400–U+1D7FF). Convertemos
    // para ASCII antes de qualquer uso para que:
    //   1. o identity guard não rejeite o lead;
    //   2. o card/CRM salvem o nome legível.
    const nome = sanitizeDisplayName(nomeRaw) || "Sem nome";

    const emailRaw = extractField(payload, "email", "user_email") || "";
    let email = emailRaw.toLowerCase().trim();

    // ── ManyChat / Instagram handoff fallback ──
    // Bridge envia `lia_attendance_id` quando o lead não tem e-mail real
    // (subscriber Instagram). Resolvemos o canônico e usamos o e-mail
    // dele (sintético `@instagram.lead` ou real) como chave de identidade
    // para o resto do pipeline. Sem isso, falha com 400 "Email obrigatório"
    // e o handoff inteiro é abortado.
    if (!email && payload.lia_attendance_id) {
      try {
        let { data: anchor } = await supabase
          .from("lia_attendances")
          .select("id, email, merged_into")
          .eq("id", String(payload.lia_attendance_id))
          .maybeSingle();
        // Follow merge chain to canonical
        let hops = 0;
        while (anchor?.merged_into && hops < 5) {
          const { data: parent } = await supabase
            .from("lia_attendances")
            .select("id, email, merged_into")
            .eq("id", anchor.merged_into)
            .maybeSingle();
          if (!parent) break;
          anchor = parent;
          hops++;
        }
        if (anchor?.email) {
          email = anchor.email.toLowerCase().trim();
          payload.email = email;
          console.log(
            `[ingest-lead] Resolved email via lia_attendance_id=${payload.lia_attendance_id} → ${email} (canonical ${anchor.id})`,
          );
        }
      } catch (e) {
        console.warn("[ingest-lead] lia_attendance_id resolve failed:", e);
      }
    }

    // Identidade: telefone é o identificador primário. E-mail passou a ser
    // opcional (coluna `lia_attendances.email` é nullable desde 2026-07-29).
    // Só rejeitamos quando NÃO há e-mail E NÃO há telefone.
    if (!email) {
      const anyPhone = String(
        payload.phone_number || payload.phone || payload.mobile ||
        payload.telefone || payload.celular || payload.user_phone || "",
      ).replace(/\D/g, "");
      if (!anyPhone) {
        return new Response(JSON.stringify({ error: "Informe e-mail ou telefone" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      console.log("[ingest-lead] Lead sem e-mail aceito (identidade por telefone)");
    }

    // Filter test emails to prevent polluting the database
    const TEST_DOMAINS = ["@test.com", "@example.com", "@test.com.br", "@teste.com"];
    const isTestEmail = TEST_DOMAINS.some(d => email.toLowerCase().endsWith(d)) || /^teste?[\-_@]/i.test(email);
    if (isTestEmail) {
      console.log("[ingest-lead] Test email filtered:", email);
      return new Response(JSON.stringify({ success: true, skipped: true, reason: "test_email" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── Promoção de respostas do formulário (label → chave canônica) ──
    // As perguntas em português vivem em `form_responses[].label` e nunca eram
    // lidas por extractField (que só varre chaves de topo). Sem isso respostas
    // como "Você já teve contato com impressão 3D?" não chegavam ao CRM.
    {
      const LABEL_TO_KEY: Array<{ key: string; re: RegExp }> = [
        { key: "tem_impressora", re: /(impress[aã]o\s*3d|impressora\s*3d|tem\s*impressora|possui\s*impressora)/i },
        { key: "impressora_modelo", re: /(qual\s*(a\s*)?impressora|marca\s*da?\s*impressora|modelo\s*da?\s*impressora)/i },
        { key: "tem_scanner", re: /(digitaliza|scanner\s*intra|tem\s*scanner|possui\s*scanner|moldagens)/i },
        { key: "scanner_marca", re: /(qual\s*(o\s*)?scanner|marca\s*do?\s*scanner|modelo\s*do?\s*scanner)/i },
        { key: "area_atuacao", re: /[aá]rea\s*de\s*atua/i },
        { key: "especialidade", re: /especialidade/i },
        { key: "software_cad", re: /software\s*cad/i },
        { key: "volume_mensal_pecas", re: /(volume|quantas\s*pe[çc]as|pe[çc]as\s*por\s*m[êe]s)/i },
        { key: "principal_aplicacao", re: /(principal\s*aplica|para\s*qual\s*aplica)/i },
      ];
      const responses = Array.isArray((payload as Record<string, unknown>).form_responses)
        ? ((payload as Record<string, unknown>).form_responses as Array<Record<string, unknown>>)
        : [];
      for (const r of responses) {
        const label = String(r?.label ?? "").trim();
        const value = r?.value;
        if (!label || value == null || typeof value === "object") continue;
        const val = String(value).replace(/\s+/g, " ").trim();
        if (!val) continue;
        for (const { key, re } of LABEL_TO_KEY) {
          if (re.test(label) && !payload[key]) {
            payload[key] = val;
            console.log(`[ingest-lead] label→${key} = "${val}" (pergunta: "${label}")`);
            break;
          }
        }
      }
    }

    const telefoneRaw = extractField(payload, "phone_number", "phone", "mobile", "telefone", "celular", "user_phone");

    const telefoneNormalized = normalizePhone(telefoneRaw);

    const areaAtuacaoRaw = extractField(payload, "area de atuacao", "area_atuacao", "area_de_atuacao", "atuacao");
    const especialidadeRaw = extractField(payload, "especialidade", "specialty", "especialidade_odontologica");
    const comoDigitalizaRaw = extractField(payload, "como digitaliza", "como_digitaliza", "moldagens");
    const temImpressoraRaw = payload.tem_impressora
      ? String(payload.tem_impressora).trim()
      : extractField(payload, "tem_impressora", "impressoes 3d", "impressoes_3d", "utiliza impressoes", "possui_impressora", "possui impressora", "impressora");
    const temScannerRaw = payload.tem_scanner
      ? String(payload.tem_scanner).trim()
      : extractField(payload, "tem_scanner", "possui_scanner", "possui scanner", "scanner_intraoral", "tem scanner");
    const impressoraModeloRaw = payload.impressora_modelo
      ? String(payload.impressora_modelo).trim()
      : extractField(payload, "impressora_modelo", "modelo impressora", "printer_model", "modelo_impressora");
    // ── Canonicalização determinística (rule-based) ──
    const areaAtuacao = canonicalizeArea(areaAtuacaoRaw) ?? areaAtuacaoRaw;
    const especialidade = canonicalizeSpecialty(especialidadeRaw) ?? especialidadeRaw;
    const scannerMarcaRaw = payload.scanner_marca ? String(payload.scanner_marca).trim() : null;
    // Marca/modelo informado no formulário SEMPRE vence a resposta genérica ("sim"/"não"),
    // senão a marca real (ex.: ANYCUBIC, 3Shape) era descartada e virava OUTRAS/OUTROS.
    const isGenericAnswer = (v?: string | null) =>
      !v || /^(sim|s|nao|não|n|possuo|tenho|utilizo)\b/i.test(String(v).trim());
    const scannerCanon = canonicalizeScanner(
      (!isGenericAnswer(comoDigitalizaRaw) && comoDigitalizaRaw) ||
      (!isGenericAnswer(scannerMarcaRaw) && scannerMarcaRaw) ||
      comoDigitalizaRaw || temScannerRaw,
    );
    const printerCanon = canonicalizePrinter(
      (!isGenericAnswer(impressoraModeloRaw) && impressoraModeloRaw) ||
      temImpressoraRaw || impressoraModeloRaw,
    );
    const comoDigitaliza = scannerCanon.como_digitaliza ?? comoDigitalizaRaw;
    const scannerMarca = scannerCanon.scanner_marca;
    const temScanner = scannerCanon.tem_scanner ?? temScannerRaw;
    const temImpressora = printerCanon.tem_impressora ?? temImpressoraRaw;
    const impressoraModelo = printerCanon.impressora_marca ?? impressoraModeloRaw;
    const resinaInteresse = extractField(payload, "resina_interesse", "resina", "resin");
    const formProduct = detectProductFromFormName(formName);
    const linkedProduct = await resolveFormProduct(supabase, {
      source, form_id: payload.form_id, product_catalog_id: payload.product_catalog_id,
      product: payload.produto_interesse,
    });
    let produtoInteresse: string | null = payload.produto_interesse
      ? String(payload.produto_interesse).trim()
      : (extractField(payload, "produto_interesse", "product") || formProduct);

    // Loja Integrada: produto selecionado pelo lead na loja → produto_interesse
    if (isEcomQuote) {
      const ecomProduct =
        (typeof payload.produto_nome === "string" && payload.produto_nome.trim()) ||
        (typeof payload.produto_sku  === "string" && payload.produto_sku.trim())  ||
        (typeof payload.page_title   === "string" && payload.page_title.trim())   ||
        null;
      if (ecomProduct) {
        produtoInteresse = ecomProduct;
        payload.produto_interesse = ecomProduct;
      }
    }

    if (linkedProduct) {
      produtoInteresse = linkedProduct.name;
      payload.produto_interesse = linkedProduct.name;
      payload.produto_interesse_auto = linkedProduct.name;
      if (Array.isArray(payload.form_responses)) {
        const responses = payload.form_responses as Array<{ label: string; value: unknown }>;
        const interest = responses.find((r) => r.label === "Produto de interesse");
        if (interest) interest.value = linkedProduct.name;
        else responses.push({ label: "Produto de interesse", value: linkedProduct.name });
      }
    }
    const produtoInteresseAuto = payload.produto_interesse_auto || produtoInteresse || formProduct || null;
    const conversionKey = buildConversionKey({
      source,
      formName,
      formId: payload.platform_form_id || payload.meta_form_id,
      leadgenId: dedupeId,
      email,
      phone: telefoneNormalized || telefoneRaw,
      submissionId: payload.submission_id || payload.form_submission_id || payload.response_id,
    });

    // Feiras e eventos: injeta "Evento" nas respostas ANTES de gravar form_data
    // e de despachar lia-assign, para que a nota "Resumo do Lead" no PipeRun
    // mostre o evento junto do consultor e dos combos escolhidos.
    let eventNameForTimeline: string | null = null;
    if (payload.event_id) {
      try {
        const { data: ev } = await supabase
          .from("smartops_events")
          .select("name, location, company_stand")
          .eq("id", payload.event_id)
          .maybeSingle();
        if (ev?.name) {
          eventNameForTimeline = String(ev.name);
          const stand = [ev.location, ev.company_stand].filter(Boolean).join(" · ");
          const evValue = stand ? `${ev.name} (${stand})` : String(ev.name);
          const existing = Array.isArray(payload.form_responses) ? payload.form_responses : [];
          const hasEvento = existing.some(
            (r: any) => String(r?.label ?? "").trim().toLowerCase() === "evento",
          );
          if (!hasEvento) {
            payload.form_responses = [{ label: "Evento", value: evValue }, ...existing];
          }
        }
      } catch (e) {
        console.warn("[ingest-lead] event name lookup failed:", e);
      }
    }




    // ─── UNIVERSAL META RE-DELIVERY ROUTE ───
    // Se o dedupe early acima detectou re-entrega Meta com form_name e nos
    // pediu para diferir, agora temos todos os campos do payload extraídos.
    // Aplicamos somente enrichment incremental no lead canônico (preservando
    // origin e dados não-vazios). Golden Rule: re-entrega Meta é CDP-only e
    // nunca dispara smart-ops-lia-assign/PipeRun.
    if (deferredRedeliveryCanonicalId) {
      try {
        const { data: canon } = await supabase
          .from("lia_attendances")
          .select("*")
          .eq("id", deferredRedeliveryCanonicalId)
          .maybeSingle();
        if (canon) {
          const isEmpty = (v: unknown) =>
            v == null || String(v).trim() === "" || String(v).trim().toLowerCase() === "não";
          const enrichmentDiff: Record<string, unknown> = {};
          const coalesce = (col: string, incoming: unknown) => {
            if (isEmpty(incoming)) return;
            if (isEmpty((canon as Record<string, unknown>)[col])) {
              enrichmentDiff[col] = incoming;
            }
          };
          const alwaysUpdateEquip = (col: string, incoming: unknown) => {
            if (isEmpty(incoming)) return;
            const current = (canon as Record<string, unknown>)[col];
            if (String(current ?? "").trim() !== String(incoming).trim()) {
              enrichmentDiff[col] = incoming;
            }
          };
          coalesce("area_atuacao", areaAtuacao);
          coalesce("especialidade", especialidade);
          coalesce("como_digitaliza", comoDigitaliza);
          coalesce("scanner_marca", scannerMarca);
          coalesce("produto_interesse", produtoInteresse);
          coalesce("produto_interesse_auto", produtoInteresseAuto);
          coalesce("resina_interesse", resinaInteresse);
          if (telefoneNormalized) coalesce("telefone_normalized", telefoneNormalized);
          if (telefoneRaw) coalesce("telefone_raw", telefoneRaw);
          alwaysUpdateEquip("tem_impressora", temImpressora);
          alwaysUpdateEquip("tem_scanner", temScanner);
          alwaysUpdateEquip("impressora_modelo", impressoraModelo);
          const existingFormData =
            (canon.form_data as Record<string, unknown> | null) || {};
          const enrichmentHistory =
            (existingFormData.enrichment_history as unknown[] | undefined) || [];
          const updates: Record<string, unknown> = {
            ...enrichmentDiff,
            form_data: {
              ...existingFormData,
              enrichment_history: [
                ...enrichmentHistory,
                {
                  at: new Date().toISOString(),
                  via: deferredRedeliveryVia,
                  leadgen_id: dedupeId ? String(dedupeId) : null,
                  form_id: payload.platform_form_id || payload.meta_form_id || null,
                  incoming_email: email,
                  fields_filled: Object.keys(enrichmentDiff),
                  payload_snapshot: payload,
                },
              ].slice(-10),
            },
          };
          if (!canon.platform_lead_id && dedupeId) {
            updates.platform_lead_id = String(dedupeId);
          }
          if (!canon.platform_form_id && (payload.platform_form_id || payload.meta_form_id)) {
            updates.platform_form_id = String(payload.platform_form_id || payload.meta_form_id);
          }
          // Gate 2.2.3 — canonical shadow probe (log only, no control-flow change).
          try {
            const { assertCanonicalLead } = await import("../_shared/assert-canonical-lead.ts");
            await assertCanonicalLead(supabase, canon.id as string, {
              source: "smart-ops-ingest-lead",
              op: "redelivery:update:lia_attendances",
              extra: {
                via: deferredRedeliveryVia,
                leadgen_id: dedupeId ? String(dedupeId) : null,
              },
            });
          } catch (_e) {
            /* shadow probe must never break ingestion */
          }
          try {
            await supabase
              .from("lia_attendances")
              .update(updates)
              .eq("id", canon.id);
          } catch (e) {
            console.warn("[ingest-lead] universal redelivery enrichment failed:", e);
          }
          const enrichedFields = Object.keys(enrichmentDiff);
          // ── NO-OP REDELIVERY SHORT-CIRCUIT ──
          // Meta re-delivers the same leadgen_id every few minutes. When the
          // payload adds nothing new (enrichedFields=[]), invoking lia-assign
          // still PUTs the deal in PipeRun and inserts a `lead_activity_log`
          // row → Smart Ops timeline spam. Short-circuit here: no logs, no
          // downstream invocation. Audit trail is preserved via the
          // `FAMILY_DEDUPE_LIFETIME_SKIPPED` / `HARD_DEDUPE_DEFERRED` console
          // lines printed earlier in this block.
          // Novo cadastro Meta (leadgen_id diferente) = conversão nova, mesmo
          // na mesma campanha. Mesmo leadgen_id (hard dedupe) = reenvio técnico.
          const isNewMetaSubmission =
            deferredRedeliveryVia === "family_dedupe_universal" && !!dedupeId && !!formName;
          if (isNewMetaSubmission) {
            const newConvKey = `meta:leadgen:${String(dedupeId)}`;
            try {
              await supabase.from("lead_activity_log").insert({
                lead_id: canon.id,
                event_type: "meta_new_submission_conversion",
                entity_type: "lead",
                entity_id: canon.id,
                entity_name: `Novo cadastro Meta: ${formName}`,
                event_data: { form_name: formName, leadgen_id: String(dedupeId), conversion_key: newConvKey, enriched_fields: enrichedFields },
                source_channel: "form",
                event_timestamp: String(payload.created_time || payload.meta_created_time || payload.submitted_at || new Date().toISOString()),
              });
            } catch {}
            const { data: convData, error: convErr } = await supabase.functions.invoke("smart-ops-lia-assign", {
              body: {
                lead_id: canon.id,
                source,
                trigger: "ingest-lead",
                new_conversion_confirmed: true,
                conversion_key: newConvKey,
                form_name: formName,
                form_responses: payload.form_responses || [],
              },
            });
            await recordAssignmentRun(supabase, canon.id, convErr ? 500 : 200, convData);
            return new Response(
              JSON.stringify({
                success: true,
                new_meta_submission_conversion: true,
                lead_id: canon.id,
                dedupe_id: String(dedupeId),
                conversion_key: newConvKey,
                deal_route_result: convData ?? null,
                deal_route_error: convErr ? String(convErr.message || convErr) : null,
              }),
              { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
            );
          }
          if (enrichedFields.length === 0) {
            console.log(
              `[ingest-lead] redelivery NO-OP (no new fields) → skipping lia-assign + system_health_logs for lead ${canon.id}`,
            );
            return new Response(
              JSON.stringify({
                success: true,
                duplicate_skipped: true,
                noop: true,
                dedupe_id: dedupeId ? String(dedupeId) : null,
                dedupe_via: deferredRedeliveryVia,
                lead_id: canon.id,
                incremental_enrichment: [],
              }),
              { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
            );
          }
          try {
            await supabase.from("system_health_logs").insert({
              function_name: "smart-ops-ingest-lead",
              severity: "info",
              error_type: deferredRedeliveryVia,
              lead_id: canon.id,
              lead_email: canon.email || email,
              details: {
                form_name: formName,
                new_leadgen_id: dedupeId ? String(dedupeId) : null,
                enriched_fields: enrichedFields,
              },
            });
          } catch {}
          // ── ESTAGNADOS → VENDAS REACTIVATION ESCAPE HATCH ──
          // Regra do usuário: se o lead está em Funil Estagnados (72938) e
          // preenche um NOVO formulário (novo leadgen_id), fechar o deal
          // Estagnados e abrir novo em Vendas. Vendas (18784) e CS
          // (83896/102893/Ganhos) permanecem intocáveis — lia-assign +
          // golden-rule-guard aplicam Golden Rule ao re-checar deals reais
          // no PipeRun antes de qualquer ação.
          const canonPipelineId = Number((canon as Record<string, unknown>).piperun_pipeline_id ?? 0);
          const isEstagnadosCanonical = canonPipelineId === 72938;
          if (isEstagnadosCanonical && formName) {
            const effectiveConversionKey =
              conversionKey ||
              (dedupeId ? `meta:redelivery:${String(dedupeId)}` : `form:${formName}:${new Date().toISOString()}`);
            try {
              await supabase.from("system_health_logs").insert({
                function_name: "smart-ops-ingest-lead",
                severity: "info",
                error_type: "estagnados_reactivation_triggered",
                lead_id: canon.id,
                lead_email: canon.email || email,
                details: {
                  form_name: formName,
                  new_leadgen_id: dedupeId ? String(dedupeId) : null,
                  canonical_pipeline_id: canonPipelineId,
                  conversion_key: effectiveConversionKey,
                  conversion_key_fallback: !conversionKey,
                  dedupe_via: deferredRedeliveryVia,
                },
              });
            } catch {}
            try {
              const { data: reactData, error: reactErr } = await supabase.functions.invoke(
                "smart-ops-lia-assign",
                {
                  body: {
                    lead_id: canon.id,
                    trigger: "sdr_captacao_reativacao",
                    new_conversion_confirmed: true,
                    conversion_key: effectiveConversionKey,
                    form_name: formName,
                    source,
                    force: true,
                  },
                },
              );
              await recordAssignmentRun(supabase, canon.id, reactErr ? 500 : 200, reactData);
              return new Response(
                JSON.stringify({
                  success: true,
                  redelivery_reactivation: true,
                  lead_id: canon.id,
                  dedupe_id: dedupeId ? String(dedupeId) : null,
                  dedupe_via: deferredRedeliveryVia,
                  incremental_enrichment: enrichedFields,
                  deal_route_result: reactData ?? null,
                  deal_route_error: reactErr ? String(reactErr.message || reactErr) : null,
                  reason: "estagnados_new_form_reactivation",
                }),
                { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
              );
            } catch (e) {
              console.warn("[ingest-lead] estagnados reactivation invoke failed (fall-through to CDP-only):", e);
            }
          }
          // GOLDEN RULE: re-entrega Meta em Vendas/CS/qualquer outro funil
          // NUNCA invoca lia-assign nem toca PipeRun. Apenas enriquece CDP.
          try {
            await supabase.from("lead_activity_log").insert({
              lead_id: canon.id,
              event_type: "deal_enriched_via_redelivery",
              entity_type: "lead",
              entity_id: canon.id,
              entity_name: "Re-entrega Meta (CDP-only, sem PipeRun)",
              event_data: {
                flow_type: "ingest_redelivery_cdp_only",
                form_name: formName,
                enriched_fields: enrichedFields,
                dedupe_id: dedupeId ? String(dedupeId) : null,
                dedupe_via: deferredRedeliveryVia,
              },
              source_channel: "form",
              event_timestamp: new Date().toISOString(),
            });
          } catch (e) {
            console.warn("[ingest-lead] redelivery activity log failed:", e);
          }
          return new Response(
            JSON.stringify({
              success: true,
              duplicate_skipped: true,
              dedupe_id: dedupeId ? String(dedupeId) : null,
              dedupe_via: deferredRedeliveryVia,
              lead_id: canon.id,
              incremental_enrichment: enrichedFields,
              deal_route_result: null,
              reason: "golden_rule_redelivery_cdp_only",
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      } catch (e) {
        console.warn("[ingest-lead] deferred redelivery block failed (non-blocking):", e);
      }
    }

    // --- Step 1: Resolve canonical lead via identity cascade (phone → email → merged_into chain) ---
    // Phone is the primary identifier (more stable than email). Email match alone is logged as
    // `matched_by=email_only` for review — email changes shouldn't recreate leads, but a phone-less
    // email hit deserves human eyes to confirm it's the same person.
    let existingLead: Record<string, any> | null = null;
    let matchedVia: "email" | "phone" | null = null;
    let incomingEmailDiffersFromCanonical = false;

    if (telefoneNormalized) {
      const { data: phoneRows } = await supabase
        .from("lia_attendances")
        .select("*")
        .eq("telefone_normalized", telefoneNormalized)
        .order("created_at", { ascending: true })
        .limit(10);
      // Mesmo telefone em mais de um cadastro: prefere o que já tem o e-mail enviado
      // (telefone + e-mail = mesma pessoa). Pegar o mais antigo com e-mail fictício
      // fazia a troca do e-mail colidir com o outro cadastro e o registro falhava.
      const byPhone = pickPhoneMatch(phoneRows ?? [], email);
      if (byPhone) { existingLead = byPhone; matchedVia = "phone"; }
    }
    // Fallback: busca pelos últimos 9 dígitos do telefone (cobre variações de formato)
    if (!existingLead && telefoneNormalized) {
      const last9 = telefoneNormalized.replace(/\D/g, '').slice(-9);
      if (last9.length === 9) {
        const { data: fuzzyRows } = await supabase
          .from('lia_attendances')
          .select('*')
          .like('telefone_normalized', `%${last9}`)
          .is('merged_into', null)
          .order('created_at', { ascending: true })
          .limit(10);
        const byPhoneFuzzy = pickPhoneMatch(fuzzyRows ?? [], email);
        if (byPhoneFuzzy) {
          existingLead = byPhoneFuzzy;
          matchedVia = 'phone';
          console.log(`[ingest-lead] FUZZY_PHONE_MATCH: found ${byPhoneFuzzy.email} via last9=${last9}`);
        }
      }
    }
    // Only after phone lookup fails do we fall back to email — and we flag it for review.
    if (!existingLead && email) {
      const { data: byEmail } = await supabase
        .from("lia_attendances")
        .select("*")
        .ilike("email", escapeLike(email))
        .maybeSingle();
      if (byEmail) {
        existingLead = byEmail;
        matchedVia = "email";
        console.log(`[ingest-lead] EMAIL_ONLY_MATCH: lead=${byEmail.id} email=${email} incoming_phone=${telefoneNormalized || "(none)"} canonical_phone=${byEmail.telefone_normalized || "(none)"}`);
        try {
          await supabase.from("system_health_logs").insert({
            component: "smart-ops-ingest-lead",
            severity: "info",
            event_type: "matched_by_email_only",
            message: `Lead matched via email after phone lookup miss — review recommended`,
            payload: {
              lead_id: byEmail.id,
              incoming_email: email,
              incoming_phone_normalized: telefoneNormalized || null,
              canonical_phone_normalized: byEmail.telefone_normalized || null,
              source: source || null,
              form_name: formName || null,
            },
          });
        } catch (e) {
          console.warn("[ingest-lead] matched_by_email_only log failed:", e);
        }
      }
    }
    // Follow merged_into chain to canonical
    let hops = 0;
    while (existingLead?.merged_into && hops < 5) {
      const { data: parent } = await supabase
        .from("lia_attendances")
        .select("*")
        .eq("id", existingLead.merged_into)
        .maybeSingle();
      if (!parent) break;
      existingLead = parent;
      hops++;
    }
    const isPlaceholderEmailValue = (v: unknown) =>
      !v || /@(.+\.)?placeholder(\.local)?$/i.test(String(v).trim()) || /^import_\d+_\d+@/i.test(String(v).trim());
    // Nomes-lixo de automações (data no início, "Zapier", "Plug & Play") contam como
    // placeholder, para o nome real de uma nova submissão substituí-los.
    const isPlaceholderNameValue = (v: unknown) =>
      !v || /^(nome\s+n[ãa]o\s+informado|sem[\s-]*nome|n\/a|null|desconhecido)$/i.test(String(v).trim()) ||
      /^\d{1,2}\/\d{1,2}\/\d{2,4}/.test(String(v).trim()) || /zapier|plug\s*&\s*play/i.test(String(v));
    if (
      existingLead && existingLead.email && existingLead.email.toLowerCase() !== email &&
      !isPlaceholderEmailValue(existingLead.email)
    ) {
      incomingEmailDiffersFromCanonical = true;
      console.log(`[ingest-lead] Lead matched via ${matchedVia}; incoming email "${email}" differs from canonical "${existingLead.email}". Preserving canonical email.`);
    }

    // ─── 4ª CAMADA DE DEDUPE — META RE-DELIVERY POR HISTÓRICO DE FORM ───
    // Leads canônicos antigos não têm `platform_lead_id`/`platform_form_id`
    // persistidos, então HARD_DEDUPE e FAMILY_KEY (mais acima) não casam, e a
    // checagem por `lead_activity_log.entity_id` também falha porque
    // `form_submission` grava entity_id como string sintética
    // (`lead:UUID|source:...|form:...`), não como leadgen_id. Resultado: Meta
    // re-entrega o mesmo lead a cada ~2 min e dispara lia-assign em loop.
    //
    // Fechamos o buraco com uma checagem direta: se o lead canônico já tem
    // um `form_submission` para o MESMO form_name nas últimas 12h, é
    // re-entrega. Arquivamos o novo leadgen_id, fazemos backfill dos
    // identificadores Meta no lead canônico (para as próximas camadas
    // funcionarem) e abortamos antes de qualquer dispatch downstream.
    if (
      existingLead &&
      source === "meta_lead_ads" &&
      formName &&
      (dedupeId || payload.platform_form_id || payload.meta_form_id)
    ) {
      try {
        const { data: priorForm } = await supabase
          .from("lead_activity_log")
          .select("id, event_timestamp")
          .eq("lead_id", existingLead.id)
          .eq("event_type", "form_submission")
          .eq("entity_name", formName)
          .order("event_timestamp", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (priorForm) {
          const newFormId = payload.platform_form_id || payload.meta_form_id || null;
          const archive = new Set<string>([
            ...(((existingLead.raw_payload as Record<string, unknown> | null)
              ?.previous_platform_lead_ids as string[] | undefined) || []),
          ]);
          if (dedupeId) archive.add(String(dedupeId));
          if (existingLead.platform_lead_id && (!dedupeId || existingLead.platform_lead_id !== String(dedupeId))) {
            archive.add(String(existingLead.platform_lead_id));
          }
          const updates: Record<string, unknown> = {
            raw_payload: {
              ...(existingLead.raw_payload || {}),
              previous_platform_lead_ids: Array.from(archive),
            },
          };
          // Backfill identifiers so future deliveries hit HARD/FAMILY dedupe.
          if (!existingLead.platform_lead_id && dedupeId) {
            updates.platform_lead_id = String(dedupeId);
          }
          if (!existingLead.platform_form_id && newFormId) {
            updates.platform_form_id = String(newFormId);
          }
          // ─── INCREMENTAL NON-DESTRUCTIVE ENRICHMENT ───
          // O dedupe está correto em NÃO criar lead novo nem reabrir
          // PipeRun/lia-assign, mas o payload re-entregue pode trazer
          // campos que o canônico (geralmente legado) não possui. Mesclamos
          // só o que está vazio (COALESCE), com exceção de equipamentos —
          // estes seguem ALWAYS_UPDATE (memory: form-enrichment-v3) quando
          // o incoming traz valor não-vazio e diferente de "não".
          // NUNCA tocar Person Origin Frozen: origin_id, origem_primeiro_contato,
          // form_name, email canônico.
          const enrichmentDiff: Record<string, unknown> = {};
          const isEmpty = (v: unknown) =>
            v == null || String(v).trim() === "" || String(v).trim().toLowerCase() === "não";
          const coalesce = (col: string, incoming: unknown) => {
            if (isEmpty(incoming)) return;
            if (isEmpty((existingLead as Record<string, unknown>)[col])) {
              enrichmentDiff[col] = incoming;
            }
          };
          const alwaysUpdateEquip = (col: string, incoming: unknown) => {
            if (isEmpty(incoming)) return;
            const current = (existingLead as Record<string, unknown>)[col];
            if (String(current ?? "").trim() !== String(incoming).trim()) {
              enrichmentDiff[col] = incoming;
            }
          };
          // Campos qualitativos (COALESCE — preserva o histórico do lead)
          coalesce("area_atuacao", areaAtuacao);
          coalesce("especialidade", especialidade);
          coalesce("como_digitaliza", comoDigitaliza);
          coalesce("scanner_marca", scannerMarca);
          coalesce("produto_interesse", produtoInteresse);
          coalesce("produto_interesse_auto", produtoInteresseAuto);
          coalesce("resina_interesse", resinaInteresse);
          if (telefoneNormalized) coalesce("telefone_normalized", telefoneNormalized);
          // Equipamentos (ALWAYS_UPDATE quando incoming é significativo)
          alwaysUpdateEquip("tem_impressora", temImpressora);
          alwaysUpdateEquip("tem_scanner", temScanner);
          alwaysUpdateEquip("impressora_modelo", impressoraModelo);
          // form_data JSONB catch-all: preserva payload inteiro versionado
          const existingFormData =
            (existingLead.form_data as Record<string, unknown> | null) || {};
          const enrichmentHistory =
            (existingFormData.enrichment_history as unknown[] | undefined) || [];
          enrichmentDiff.form_data = {
            ...existingFormData,
            enrichment_history: [
              ...enrichmentHistory,
              {
                at: new Date().toISOString(),
                via: "meta_form_history_lifetime",
                leadgen_id: dedupeId ? String(dedupeId) : null,
                form_id: newFormId ? String(newFormId) : null,
                incoming_email: email,
                fields_filled: Object.keys(enrichmentDiff),
                payload_snapshot: payload,
              },
            ].slice(-10),
          };
          Object.assign(updates, enrichmentDiff);
          try {
            await supabase
              .from("lia_attendances")
              .update(updates)
              .eq("id", existingLead.id);
          } catch (e) {
            console.warn("[ingest-lead] form-history backfill failed:", e);
          }
          const enrichedFields = Object.keys(enrichmentDiff).filter(
            (k) => k !== "form_data",
          );
          try {
            await supabase.from("system_health_logs").insert({
              function_name: "smart-ops-ingest-lead",
              severity: "info",
              error_type: "meta_form_history_dedupe",
              lead_id: existingLead.id,
              lead_email: existingLead.email || email,
              details: {
                form_name: formName,
                new_leadgen_id: dedupeId ? String(dedupeId) : null,
                new_form_id: newFormId ? String(newFormId) : null,
                prior_event_at: priorForm.event_timestamp,
                incremental_enrichment_applied: enrichedFields.length > 0,
                enriched_fields: enrichedFields,
                incoming_email_differs: existingLead.email
                  ? existingLead.email.toLowerCase() !== email
                  : false,
              },
            });
          } catch {}
          if (enrichedFields.length > 0) {
            try {
              await supabase.from("lead_activity_log").insert({
                lead_id: existingLead.id,
                event_type: "form_enrichment",
                event_timestamp: new Date().toISOString(),
                entity_name: formName,
                entity_id: `lead:${existingLead.id}|enrich:${dedupeId ?? "n/a"}`,
                details: {
                  fields_filled: enrichedFields,
                  via: "meta_form_history_lifetime",
                  source,
                },
              });
            } catch (e) {
              console.warn("[ingest-lead] form_enrichment activity log failed:", e);
            }
          }
          console.log(
            `[ingest-lead] FORM_HISTORY_DEDUPE_SKIPPED: lead=${existingLead.id} form="${formName}" leadgen_id=${dedupeId ?? "n/a"} (prior at ${priorForm.event_timestamp}) enriched=[${enrichedFields.join(",")}]`,
          );
          // ─── Deal-only route DESATIVADA ───
          // Re-entrega Meta sem nova conversão real NÃO pode disparar
          // lia-assign, criar/mover/fechar deal nem postar nota no PipeRun.
          // Só enriquecimento incremental do CDP acima é permitido.
          // Ver regra: sem nova origem de conversão, sem ação comercial.
          const dealRouteResult: Record<string, unknown> | null = null;
          return new Response(
            JSON.stringify({
              success: true,
              duplicate_skipped: true,
              dedupe_id: dedupeId ? String(dedupeId) : null,
              dedupe_via: "meta_form_history_lifetime",
              lead_id: existingLead.id,
              incremental_enrichment: enrichedFields,
              deal_route_result: dealRouteResult,
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      } catch (e) {
        console.warn("[ingest-lead] form-history dedupe check failed (non-blocking):", e);
      }
    }

    // --- Step 2: Detect PQL (existing customer re-entering) ---
    let detectedStage: string | null = null;
    const isSellerDirect = source === "vendedor_direto";

    if (!isSellerDirect && existingLead?.status_oportunidade === "ganha") {
      detectedStage = "PQL_recompra";
      console.log("[ingest-lead] PQL detected: existing customer re-entering via", source);
    }

    // --- Step 3: Build incoming data ---
    const incomingData: Record<string, unknown> = {
      nome, email: email || null, telefone_raw: telefoneRaw, telefone_normalized: telefoneNormalized,
      area_atuacao: areaAtuacao, especialidade, como_digitaliza: comoDigitaliza,
      tem_impressora: temImpressora, impressora_modelo: impressoraModelo,
      scanner_marca: scannerMarca,
      resina_interesse: resinaInteresse, produto_interesse: produtoInteresse,
      source, form_name: formName,
      origem_campanha: payload.campaign || payload.origem_campanha || null,
      // origem_primeiro_contato is set on every payload, but a BEFORE UPDATE trigger
      // on lia_attendances preserves the original value once the lead exists.
      origem_primeiro_contato:
        payload.origem_campanha || payload.campaign || formName || source || null,
      utm_source: payload.utm_source || null, utm_medium: payload.utm_medium || null,
      utm_campaign: payload.utm_campaign || null, utm_term: payload.utm_term || null,
      ip_origem: payload.ip || req.headers.get("x-forwarded-for") || null,
      // Empresa extras
      empresa_nome: payload.empresa_nome || null,
      empresa_cnpj: payload.empresa_cnpj || null,
      empresa_razao_social: payload.empresa_razao_social || null,
      empresa_segmento: payload.empresa_segmento || null,
      empresa_website: payload.empresa_website || null,
      empresa_ie: payload.empresa_ie || null,
      empresa_porte: payload.empresa_porte || null,
      // Pessoa extras
      pessoa_cargo: payload.pessoa_cargo || null,
      pessoa_cpf: payload.pessoa_cpf || null,
      pessoa_genero: payload.pessoa_genero || null,
      pessoa_nascimento: payload.pessoa_nascimento || null,
      pessoa_linkedin: payload.pessoa_linkedin || null,
      pessoa_facebook: payload.pessoa_facebook || null,
      // Equipamentos extras
      software_cad: payload.software_cad || null,
      tem_scanner: temScanner,
      volume_mensal_pecas: payload.volume_mensal_pecas || null,
      principal_aplicacao: payload.principal_aplicacao || null,
      // Comercial
      cidade: payload.cidade || null,
      uf: payload.uf || null,
      pais_origem: payload.pais_origem || null,
      informacao_desejada: payload.informacao_desejada || null,
      codigo_contrato: payload.codigo_contrato || null,
      temperatura_lead: payload.temperatura_lead || null,
      // SDR fields
      sdr_scanner_interesse: payload.sdr_scanner_interesse || null,
      sdr_impressora_interesse: payload.sdr_impressora_interesse || null,
      sdr_software_cad_interesse: payload.sdr_software_cad_interesse || null,
      sdr_cursos_interesse: payload.sdr_cursos_interesse || null,
      sdr_insumos_lab_interesse: payload.sdr_insumos_lab_interesse || null,
      sdr_pos_impressao_interesse: payload.sdr_pos_impressao_interesse || null,
      sdr_solucoes_interesse: payload.sdr_solucoes_interesse || null,
      sdr_dentistica_interesse: payload.sdr_dentistica_interesse || null,
      sdr_caracterizacao_interesse: payload.sdr_caracterizacao_interesse || null,
      sdr_marca_impressora_param: payload.sdr_marca_impressora_param || null,
      sdr_modelo_impressora_param: payload.sdr_modelo_impressora_param || null,
      sdr_resina_param: payload.sdr_resina_param || null,
      sdr_suporte_equipamento: payload.sdr_suporte_equipamento || null,
      sdr_suporte_tipo: payload.sdr_suporte_tipo || null,
      sdr_suporte_descricao: payload.sdr_suporte_descricao || null,
      // CS & Suporte
      cs_treinamento: payload.cs_treinamento || null,
      data_treinamento: payload.data_treinamento || null,
      data_contrato: payload.data_contrato || null,
      reuniao_agendada: payload.reuniao_agendada === "Sim" ? true : payload.reuniao_agendada === "Não" ? false : (payload.reuniao_agendada ?? null),
      data_primeiro_contato: payload.data_primeiro_contato || null,
      // Funil & Status
      status_oportunidade: payload.status_oportunidade || null,
      valor_oportunidade: payload.valor_oportunidade ? Number(payload.valor_oportunidade) : null,
      proprietario_lead_crm: payload.proprietario_lead_crm || null,
      // Feiras e eventos (form_purpose = feira_evento)
      event_id: payload.event_id || null,
      event_consultant_team_member_id: payload.event_consultant_team_member_id || null,
      event_interest_categories: Array.isArray(payload.event_interest_categories)
        ? payload.event_interest_categories
        : null,
      produto_interesse_auto: produtoInteresseAuto || payload.produto_interesse_auto || null,
      // Equipamentos Ativos (seriais)
      equip_scanner: payload.equip_scanner || null,
      equip_scanner_serial: payload.equip_scanner_serial || null,
      equip_impressora: payload.equip_impressora || null,
      equip_impressora_serial: payload.equip_impressora_serial || null,
      equip_cad: payload.equip_cad || null,
      equip_cad_serial: payload.equip_cad_serial || null,
      equip_pos_impressao: payload.equip_pos_impressao || null,
      equip_pos_impressao_serial: payload.equip_pos_impressao_serial || null,
      equip_notebook: payload.equip_notebook || null,
      equip_notebook_serial: payload.equip_notebook_serial || null,
      insumos_adquiridos: payload.insumos_adquiridos || null,
      // Tags
      tags_crm: payload.tags_crm || null,
      motivo_perda: payload.motivo_perda || null,
      comentario_perda: payload.comentario_perda || null,
      id_cliente_smart: payload.id_cliente_smart || null,
      // SellFlux custom fields
      sellflux_custom_fields: payload.sellflux_custom_fields || null,
      // Meta Ads → platform_* dedicated columns
      platform: payload.platform || payload.meta_platform || null,
      platform_lead_id: payload.platform_lead_id || payload.meta_leadgen_id || null,
      platform_form_id: payload.platform_form_id || payload.meta_form_id || null,
      platform_campaign_id: payload.platform_campaign_id || payload.meta_campaign_id || null,
      platform_ad_id: payload.platform_ad_id || payload.meta_ad_id || null,
      platform_adgroup_id: payload.platform_adgroup_id || payload.meta_adset_id || null,
      ...(detectedStage ? { lead_stage_detected: detectedStage } : {}),
    };

    // --- Auto-forward: dynamically include any payload key that matches a lia_attendances column ---
    const META_KEYS = new Set([
      "source", "form_name", "form_purpose", "form_responses", "raw_payload", "form_id", "field_answers",
      "campaign", "formName", "form", "ip", "full_name", "name", "user_name",
      "first_name", "last_name", "phone_number", "phone", "mobile", "celular",
      "user_phone", "user_email", "specialty", "product", "nome", "email",
      "telefone", "utm_source", "utm_medium", "utm_campaign", "utm_term",
      // Loja Integrada / front-end metadata (preserved in raw_payload only) —
      // never let these become inferred columns on lia_attendances.
      "page_url", "page_title", "mensagem", "produto_id", "produto_sku",
      "produto_nome", "referrer", "user_agent", "force_new_deal",
    ]);
    // Visitante: campos internos só entram quando o próprio formulário (configurado pela equipe) os pede.
    let publicFormColumns = new Set<string>();
    if (!trustedCaller && typeof payload.form_id === "string" && payload.form_id) {
      const { data: formCols } = await supabase.from("smartops_form_fields").select("db_column").eq("form_id", payload.form_id).not("db_column", "is", null);
      publicFormColumns = new Set((formCols ?? []).map((r: { db_column: string | null }) => String(r.db_column)));
    }
    const autoForwardedKeys: string[] = [];
    const blockedPublicKeys: string[] = [];
    // Visitante: os campos internos montados acima a partir do corpo passam pela mesma regra.
    if (!trustedCaller) {
      for (const key of Object.keys(incomingData)) {
        if (publicMayWrite(key, publicFormColumns)) continue;
        if (incomingData[key] != null && incomingData[key] !== "") blockedPublicKeys.push(key);
        incomingData[key] = null;
      }
      // Formulário de evento: o responsável vem do consultor escolhido, conferido no cadastro da equipe.
      const consultantId = typeof payload.event_consultant_team_member_id === "string" ? payload.event_consultant_team_member_id : "";
      if (/^[0-9a-f-]{36}$/i.test(consultantId)) {
        const { data: tm } = await supabase.from("team_members").select("nome_completo").eq("id", consultantId).eq("ativo", true).maybeSingle();
        if (tm?.nome_completo) incomingData.proprietario_lead_crm = tm.nome_completo;
        else incomingData.event_consultant_team_member_id = null;
      } else if (consultantId) incomingData.event_consultant_team_member_id = null;
    }
    for (const [key, value] of Object.entries(payload)) {
      if (value == null || value === "") continue;
      if (META_KEYS.has(key)) continue;
      if (key in incomingData) continue;
      if (typeof value === "object") continue;
      if (!trustedCaller && !publicMayWrite(key, publicFormColumns)) { blockedPublicKeys.push(key); continue; }
      incomingData[key] = value;
      autoForwardedKeys.push(key);
    }
    if (blockedPublicKeys.length > 0) {
      supabase.from("system_health_logs").insert({
        function_name: "smart-ops-ingest-lead", severity: "warning", event_type: "public_protected_fields_blocked",
        lead_email: email, details: { source, form_name: formName, blocked: blockedPublicKeys.slice(0, 40) },
      }).then(() => {}, () => {});
    }

    // --- Column allowlist filter ---
    // Strip any key that isn't an actual column on lia_attendances (e.g.
    // `area_de_atuacao`, `qual_a_sua_area_de_atuacao`, `tem_impressora_3d`).
    // Those slugged Meta answers must live in `form_data` JSONB only — never
    // as inferred columns, which caused PGRST204 (`column not found in schema
    // cache`) and dropped the whole lead in the wild.
    try {
      const known = await getLiaColumns(supabase);
      if (!known) throw new Error("column list unavailable — skipping filter");
      const droppedKeys: string[] = [];
      for (const key of Object.keys(incomingData)) {
        if (!known.has(key)) {
          droppedKeys.push(key);
          delete incomingData[key];
        }
      }
      if (droppedKeys.length > 0) {
        supabase.from("system_health_logs").insert({
          function_name: "smart-ops-ingest-lead",
          severity: "info",
          event_type: "unknown_columns_dropped",
          lead_email: email,
          details: { source, form_name: formName, dropped: droppedKeys },
        }).then(() => {}, () => {});
      }
    } catch (e) {
      console.warn("[ingest-lead] column allowlist filter skipped:", e);
      // Sem a lista de colunas, visitante não grava campo extra nenhum (as respostas seguem em form_data).
      if (!trustedCaller) for (const key of autoForwardedKeys) delete incomingData[key];
    }

    // --- form_data JSONB catch-all: preserve ALL form fields (even without dedicated columns) ---
    if (source === "form" || formName) {
      const existingFormData = (existingLead?.form_data as Record<string, unknown>) || {};
      const rawFields = Object.fromEntries(
        Object.entries(payload).filter(([k, v]) => v != null && typeof v !== "object" && !META_KEYS.has(k))
      );
      const bucketKey = formName || "_unnamed";
      const newSnapshot = {
        submitted_at: new Date().toISOString(),
        source,
        responses: payload.form_responses || [],
        raw_fields: rawFields,
      };
      // Coerce existing bucket to array (back-compat with old single-object shape)
      const prev = existingFormData[bucketKey];
      const prevArr: unknown[] = Array.isArray(prev) ? prev : prev ? [prev] : [];
      // Cap history at 20 snapshots per form to avoid row bloat
      const nextArr = [...prevArr, newSnapshot].slice(-20);
      incomingData.form_data = {
        ...existingFormData,
        [bucketKey]: nextArr,
      };
      console.log(`[ingest-lead] form_data appended for "${bucketKey}" (${nextArr.length} snapshot(s), ${Object.keys(rawFields).length} raw fields)`);
      // Fire-and-forget instrumentation
      try {
        supabase.from("system_health_logs").insert({
          function_name: "smart-ops-ingest-lead",
          severity: "info",
          event_type: "form_data_appended",
          lead_email: email,
          details: {
            form_name: bucketKey,
            source,
            responses_count: (payload.form_responses || []).length,
            raw_fields_count: Object.keys(rawFields).length,
            history_size: nextArr.length,
          },
        }).then(() => {}, () => {});
      } catch {}
    }

    let leadId: string;
    let fieldsUpdated: string[] = [];
    let forcedNewDeal = false;
    let allowCommercialReactivation = false;

    if (existingLead) {
      // REGRA DE OURO (final): smart-ops-ingest-lead NUNCA zera piperun_id /
      // piperun_link / proprietario_lead_crm para tentar "forçar" um novo Deal.
      // Esse caminho era a origem comprovada das reaberturas em "Sem contato"
      // mesmo com Deals abertos em VENDAS (ex.: Jennifer Samos 26/06, Marlucio
      // 24/06, Thaís Mendonça 21-23/06). A decisão de criar/preservar Deal é
      // exclusiva do smart-ops-lia-assign + golden-rule-guard, que vê o estado
      // REAL do PipeRun. Ingestão só enriquece CDP.
      if (formName) {
        await supabase.from('lia_attendances').update({
          form_name: formName,
          produto_interesse: produtoInteresse || existingLead.produto_interesse,
          source,
        }).eq('id', existingLead.id);
      }

      if (conversionKey) {
        try {
          const knownIds = new Set<string>([
            String(existingLead.platform_lead_id || ""),
            ...(((existingLead.raw_payload?.previous_platform_lead_ids as string[] | undefined) || []).map(String)),
          ].filter(Boolean));
          const knownInHistory = conversionKeyExistsInLeadHistory(existingLead, conversionKey);
          const { data: priorConversion } = await supabase
            .from("lead_activity_log")
            .select("id")
            .eq("lead_id", existingLead.id)
            .eq("entity_id", conversionKey)
            .limit(1)
            .maybeSingle();
          allowCommercialReactivation = !knownIds.has(String(dedupeId || "")) && !knownInHistory && !priorConversion?.id;
          // Instrumentation: keep a per-decision trace so we can quantify
          // how many `existing_lead_no_new_conversion_cdp_only` blocks are
          // legitimate redeliveries vs. new-form false positives.
          try {
            await supabase.from("system_health_logs").insert({
              function_name: "smart-ops-ingest-lead",
              severity: "info",
              error_type: "reactivation_gate_evaluation",
              lead_id: existingLead.id,
              lead_email: existingLead.email,
              details: {
                allow_commercial_reactivation: allowCommercialReactivation,
                dedupe_id: dedupeId ? String(dedupeId) : null,
                known_via_previous_ids: knownIds.has(String(dedupeId || "")),
                known_in_history: knownInHistory,
                prior_conversion_id: priorConversion?.id ?? null,
                conversion_key: conversionKey,
                form_name: formName,
                source,
                canonical_pipeline_id: (existingLead as Record<string, unknown>).piperun_pipeline_id ?? null,
              },
            });
          } catch {}
        } catch (e) {
          console.warn("[ingest-lead] conversion-key check failed — fail-closed:", e);
          allowCommercialReactivation = false;
        }
      }

      // --- SMART MERGE using shared lead-enrichment module ---
      const { merged, fieldsUpdated: updated, fieldsSkipped } = mergeSmartLead(existingLead, incomingData, source);
      fieldsUpdated = updated;

      // Never overwrite canonical email when matched via phone
      if (incomingEmailDiffersFromCanonical) {
        delete (merged as Record<string, unknown>).email;
      }
      // Placeholder upgrade: canonical lead imported with synthetic e-mail /
      // "Nome não informado" receives the real identity from the new submission.
      {
        const m = merged as Record<string, unknown>;
        const inc = incomingData as Record<string, unknown>;
        if (isPlaceholderEmailValue(existingLead.email) && email && !isPlaceholderEmailValue(email)) {
          // Só troca o e-mail fictício se nenhum outro cadastro usa esse e-mail;
          // senão a gravação viola o e-mail único e o lead inteiro deixa de ser registrado.
          const { data: emailOwner } = await supabase
            .from("lia_attendances")
            .select("id")
            .ilike("email", escapeLike(email))
            .neq("id", existingLead.id)
            .limit(1)
            .maybeSingle();
          if (emailOwner) {
            delete m.email;
            console.warn(`[ingest-lead] EMAIL_UPGRADE_SKIPPED: lead=${existingLead.id} email already used by ${emailOwner.id}`);
          } else {
            m.email = email;
            if (!fieldsUpdated.includes("email")) fieldsUpdated.push("email");
          }
        }
        if (isPlaceholderNameValue(existingLead.nome) && inc.nome && !isPlaceholderNameValue(inc.nome)) {
          m.nome = inc.nome;
          if (!fieldsUpdated.includes("nome")) fieldsUpdated.push("nome");
        }
      }

      // ── PLATFORM_LEAD_ID SYNC (Identity-Collision Fix) ──
      // When a Meta/SellFlux retry brings a NEW leadgen_id that we absorbed into
      // an existing canonical lead (phone-match scenario), we must propagate the
      // newest platform_lead_id to the canonical row. Otherwise:
      //   1. HARD_DEDUPE by platform_lead_id never fires for the new id.
      //   2. Only the lead_activity_log path can catch it, and that path used
      //      to short-circuit even when identity didn't match (ORPHAN bug).
      // Strategy: overwrite platform_lead_id with the newest value, but archive
      // the previous id(s) in raw_payload.previous_platform_lead_ids so we keep
      // the full origin history and the HARD_DEDUPE check above can fall back
      // to that archive.
      const incomingPlatformLeadId = (incomingData as Record<string, unknown>).platform_lead_id;
      if (
        incomingPlatformLeadId &&
        String(incomingPlatformLeadId) !== String(existingLead.platform_lead_id || "")
      ) {
        const previousIds = new Set<string>([
          ...((existingLead.raw_payload?.previous_platform_lead_ids as string[] | undefined) || []),
        ]);
        // If the "new" id is already archived, this is the X↔Y ping-pong:
        // do NOT overwrite the current platform_lead_id (which would just
        // start the cycle over). Only ensure both ids are archived so the
        // HARD_DEDUPE catches every future re-delivery.
        const incomingAlreadyKnown =
          previousIds.has(String(incomingPlatformLeadId)) ||
          String(incomingPlatformLeadId) === String(existingLead.platform_lead_id || "");
        if (existingLead.platform_lead_id) {
          previousIds.add(String(existingLead.platform_lead_id));
        }
        previousIds.add(String(incomingPlatformLeadId));
        if (!incomingAlreadyKnown) {
          (merged as Record<string, unknown>).platform_lead_id = String(incomingPlatformLeadId);
        } else {
          delete (merged as Record<string, unknown>).platform_lead_id;
        }
        merged.raw_payload = {
          ...(existingLead.raw_payload || {}),
          ...(merged.raw_payload || {}),
          previous_platform_lead_ids: Array.from(previousIds),
        };
        if (incomingEmailDiffersFromCanonical) {
          console.warn(
            `[ingest-lead] IDENTITY_COLLISION: canonical lead ${existingLead.id} (email=${existingLead.email}) ` +
            `absorbed payload with different email (${email}) and new platform_lead_id ${incomingPlatformLeadId}. ` +
            `Old platform_lead_id ${existingLead.platform_lead_id || "n/a"} archived.`,
          );
          try {
            await supabase.from("system_health_logs").insert({
              function_name: "smart-ops-ingest-lead",
              severity: "warning",
              event_type: "identity_collision_absorbed",
              lead_email: email,
              details: {
                canonical_lead_id: existingLead.id,
                canonical_email: existingLead.email,
                incoming_email: email,
                matched_via: matchedVia,
                new_platform_lead_id: String(incomingPlatformLeadId),
                previous_platform_lead_id: existingLead.platform_lead_id || null,
                form_name: formName,
                source,
              },
            });
          } catch {}
        }
      }

      if (fieldsSkipped.length > 0) {
        console.log("[ingest-lead] Fields skipped (already filled):", fieldsSkipped.slice(0, 15));
      }

      // Build form submission history entry
      const submissionEntry = {
        form_name: formName,
        source,
        submitted_at: new Date().toISOString(),
        fields_updated: fieldsUpdated,
        conversion_key: conversionKey,
      };

      // Append to raw_payload as submission history
      const existingHistory = Array.isArray(existingLead.raw_payload?.form_submissions)
        ? existingLead.raw_payload.form_submissions
        : [];

      // Preserve custom_fields history (Ajuste B) — each submission appends an
      // entry; the top-level custom_fields keeps the latest for compat.
      const incomingCustomFields = (payload?.raw_payload?.custom_fields ?? null) as
        | Record<string, unknown>
        | null;
      const existingCfHistory = Array.isArray(existingLead.raw_payload?.custom_fields_history)
        ? existingLead.raw_payload.custom_fields_history
        : [];
      const nextCfHistory =
        incomingCustomFields && Object.keys(incomingCustomFields).length > 0
          ? [
              ...existingCfHistory,
              {
                submitted_at: new Date().toISOString(),
                form_name: formName,
                source,
                fields: incomingCustomFields,
              },
            ].slice(-50)
          : existingCfHistory;

      merged.raw_payload = {
        ...(existingLead.raw_payload || {}),
        ...(merged.raw_payload || {}),
        form_submissions: [...existingHistory, submissionEntry],
        custom_fields_history: nextCfHistory,
        latest_payload: payload,
      };

      // Track alternate email used in this submission (kept on canonical without overwriting)
      if (incomingEmailDiffersFromCanonical) {
        const altEmails = new Set<string>([
          ...((existingLead.raw_payload?.alternate_emails as string[] | undefined) || []),
          email,
        ]);
        merged.raw_payload = {
          ...(merged.raw_payload || {}),
          alternate_emails: Array.from(altEmails),
        };
        (submissionEntry as Record<string, unknown>).submitted_via_email = email;
      }

      if (Object.keys(merged).length > 0) {
        // Capture previous values for audit
        const previousValues: Record<string, unknown> = {};
        for (const key of fieldsUpdated) {
          previousValues[key] = existingLead[key];
        }

        let { error: updateError } = await supabase
          .from("lia_attendances")
          .update(merged)
          .eq("id", existingLead.id);

        // Retry: if unknown column, strip it and retry once
        if (updateError?.message?.includes("column") && updateError?.message?.includes("does not exist")) {
          const colMatch = updateError.message.match(/column "([^"]+)"/);
          if (colMatch) {
            console.warn("[ingest-lead] Stripping unknown column from update:", colMatch[1]);
            delete merged[colMatch[1]];
            const retry = await supabase.from("lia_attendances").update(merged).eq("id", existingLead.id);
            updateError = retry.error;
          }
        }

        if (updateError) {
          console.error("[ingest-lead] Update error:", updateError);
          try { await supabase.from("system_health_logs").insert({ function_name: "smart-ops-ingest-lead", severity: "error", error_type: "lead_update_failed", lead_email: email, details: { error: updateError.message } }); } catch {}
          return new Response(JSON.stringify({ error: updateError.message }), {
            status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // Fire-and-forget: audit log
        supabase.from("system_health_logs").insert({
          function_name: "smart-ops-ingest-lead",
          severity: "info",
          error_type: "lead_enrichment_merge",
          lead_id: existingLead.id,
          lead_email: email,
          details: { source, fields_updated: fieldsUpdated, previous_values: previousValues },
        }).then(() => {}, () => {});
      }

      leadId = existingLead.id;
      console.log("[ingest-lead] Lead existente atualizado (merge):", leadId, "campos:", fieldsUpdated);

      // ── ESTAGNADOS → VENDAS REACTIVATION ESCAPE HATCH (rota enrichment_merge) ──
      // Espelha o bloco da rota A (deferredRedeliveryCanonicalId): se o lead
      // canônico está no Funil Estagnados (72938) e chegou uma nova submissão
      // real (formName + conversionKey), aciona lia-assign com
      // sdr_captacao_reativacao. lia-assign aplica Golden Rule antes de tocar
      // qualquer deal — Vendas (18784) e CS (83896/102893/104500) permanecem
      // intocáveis.
      try {
        const canonPipelineId = Number((existingLead as Record<string, unknown>).piperun_pipeline_id ?? 0);
        if (canonPipelineId === 72938 && formName && formPurpose !== "distribuicao" && formPurpose !== "kol_expansao" && formPurpose !== "oportunidade_evento") {
          const effectiveConversionKey =
            conversionKey ||
            (dedupeId ? `meta:redelivery:${String(dedupeId)}` : `form:${formName}:${new Date().toISOString()}`);
          try {
            await supabase.from("system_health_logs").insert({
              function_name: "smart-ops-ingest-lead",
              severity: "info",
              error_type: "estagnados_reactivation_triggered",
              lead_id: existingLead.id,
              lead_email: existingLead.email || email,
              details: {
                form_name: formName,
                new_leadgen_id: dedupeId ? String(dedupeId) : null,
                canonical_pipeline_id: canonPipelineId,
                conversion_key: effectiveConversionKey,
                conversion_key_fallback: !conversionKey,
                via: "enrichment_merge",
              },
            });
          } catch {}
          try {
            const { data: reactData, error: reactErr } = await supabase.functions.invoke(
              "smart-ops-lia-assign",
              {
                body: {
                  lead_id: existingLead.id,
                  trigger: "sdr_captacao_reativacao",
                  new_conversion_confirmed: true,
                  conversion_key: effectiveConversionKey,
                  form_name: formName,
                  source,
                  force: true,
                },
              },
            );
            await recordAssignmentRun(supabase, existingLead.id, reactErr ? 500 : 200, reactData);
            if (reactErr) {
              console.warn("[ingest-lead] estagnados reactivation (enrichment_merge) invoke error:", reactErr);
            } else {
              console.log("[ingest-lead] estagnados reactivation (enrichment_merge) invoked:", reactData);
            }
          } catch (e) {
            console.warn("[ingest-lead] estagnados reactivation (enrichment_merge) failed:", e);
          }
        }
      } catch (e) {
        console.warn("[ingest-lead] estagnados escape hatch (enrichment_merge) crashed:", e);
      }

      // Existing leads are CDP-only by default. Event submissions are the one
      // note-only exception: refresh the seller summary without creating,
      // reopening or moving any Deal.
      const isEventSubmission = formPurpose === "feira_evento" && Boolean(payload.event_id);
      if ((allowCommercialReactivation || isEventSubmission) && existingLead.piperun_id && (formName || source === "form")) {
        const responses: Array<{ label: string; value: string }> = Array.isArray(payload.form_responses)
          ? payload.form_responses.map((r: any) => ({
              label: String(r.label ?? r.name ?? r.field ?? ""),
              value: String(r.value ?? r.answer ?? ""),
            })).filter((r: any) => r.label && r.value)
          : [];
        if (incomingEmailDiffersFromCanonical) {
          responses.unshift({ label: "Email usado neste envio", value: email });
        }
        if (responses.length === 0) {
          // Fallback: serialize updated fields
          for (const k of fieldsUpdated.slice(0, 20)) {
            const v = (incomingData as Record<string, unknown>)[k];
            if (v != null && typeof v !== "object") responses.push({ label: k, value: String(v) });
          }
        }
        if (responses.length > 0) {
          const noteFetch = fetch(`${SUPABASE_URL}/functions/v1/smart-ops-deal-form-note`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
            },
            body: JSON.stringify({
              lead_id: leadId,
              form_name: formName || `Reentrada via ${source}`,
              responses,
            }),
          }).catch(e => console.warn("[ingest-lead] deal-form-note fire-and-forget error:", e));
          // @ts-ignore EdgeRuntime is provided by Supabase edge runtime
          if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(noteFetch);
        }
      }

      // Recalculate intelligence score after merge
      supabase.rpc("calculate_lead_intelligence_score", { p_lead_id: leadId })
        .then(({ error }: { error: unknown }) => { if (error) console.warn("[ingest-lead] Intelligence score RPC failed:", error); });
    } else {
      // --- NEW LEAD: insert ---
      // ── Identity guard: nunca cria lead sem nome+email+telefone reais ──
      const identity = validateLeadIdentity({
        nome,
        email,
        phoneNormalized: telefoneNormalized,
        rawPhone: telefoneRaw,
      });
      // E-mail é opcional quando o telefone é válido (telefone é o identificador
      // primário). Só bloqueamos se faltar nome ou telefone.
      const blocking = identity.missing.filter((m) => m !== "email");
      if (blocking.length > 0) {
        await logRejectedLead(supabase, {
          functionName: "smart-ops-ingest-lead",
          source,
          check: identity,
          email,
          raw: { nome, telefoneRaw, telefoneNormalized, formName },
        });
        console.log(
          `[ingest-lead] Lead criação BLOQUEADA — identity incompleta: ${identity.missing.join(",")}`,
        );
        return new Response(
          JSON.stringify({
            success: true,
            skipped: true,
            reason: "missing_identity",
            missing: identity.missing,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const newLeadData = {
        ...incomingData,
        lead_status: "novo",
        raw_payload: {
          form_submissions: [{
            form_name: formName,
            source,
            submitted_at: new Date().toISOString(),
            fields_updated: Object.keys(incomingData).filter(k => incomingData[k] !== null),
          }],
          latest_payload: payload,
        },
      };

      let { data: newLead, error: insertError } = await supabase
        .from("lia_attendances")
        .insert(newLeadData)
        .select("id")
        .single();

      // Retry: if unknown column, strip it and retry once
      if (insertError?.message?.includes("column") && insertError?.message?.includes("does not exist")) {
        const colMatch = insertError.message.match(/column "([^"]+)"/);
        if (colMatch) {
          console.warn("[ingest-lead] Stripping unknown column from insert:", colMatch[1]);
          delete newLeadData[colMatch[1]];
          const retry = await supabase.from("lia_attendances").insert(newLeadData).select("id").single();
          newLead = retry.data;
          insertError = retry.error;
        }
      }

      if (insertError) {
        // ── UPSERT de segurança em corrida/duplicidade ──
        // 23505 = unique_violation. Pode vir de `email` (lead criado por outra
        // execução concorrente) ou de `piperun_id` (reenvio de webhook).
        // Nesses casos, o lead já existe: atualizamos em vez de perder o lead.
        if ((insertError as { code?: string }).code === "23505") {
          const conflictPiperunId = (newLeadData as Record<string, unknown>).piperun_id as string | undefined;
          let q = supabase.from("lia_attendances").select("id");
          q = /piperun_id/.test(insertError.message) && conflictPiperunId
            ? q.eq("piperun_id", conflictPiperunId)
            : q.ilike("email", escapeLike(email));
          const { data: conflictRow } = await q.limit(1).maybeSingle();
          if (conflictRow?.id) {
            const upd: Record<string, unknown> = { ...incomingData };
            // nunca sobrescreve identificadores canônicos com vazio
            for (const k of Object.keys(upd)) {
              if (upd[k] === null || upd[k] === "") delete upd[k];
            }
            const { error: updErr } = await supabase
              .from("lia_attendances")
              .update(upd)
              .eq("id", conflictRow.id);
            if (!updErr) {
              console.log(`[ingest-lead] UPSERT_ON_CONFLICT: lead existente ${conflictRow.id} atualizado (${insertError.message})`);
              newLead = { id: conflictRow.id };
              insertError = null;
            }
          }
        }
      }
      if (insertError) {
        console.error("[ingest-lead] Insert error:", insertError);
        try { await supabase.from("system_health_logs").insert({ function_name: "smart-ops-ingest-lead", severity: "error", error_type: "lead_insert_failed", lead_email: email, details: { error: insertError.message } }); } catch {}
        return new Response(JSON.stringify({ error: insertError.message }), {
          status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      leadId = newLead.id;
      fieldsUpdated = Object.keys(incomingData).filter(k => incomingData[k] !== null);
      console.log("[ingest-lead] Novo lead criado:", leadId);

      // Recalculate intelligence score for new lead
      supabase.rpc("calculate_lead_intelligence_score", { p_lead_id: leadId })
        .then(({ error }: { error: unknown }) => { if (error) console.warn("[ingest-lead] Intelligence score RPC failed:", error); });
    }

    // --- Step 4: Fire-and-forget orchestration (non-blocking but kept alive) ---
    // CRITICAL: use EdgeRuntime.waitUntil so the request survives the handler
    // returning. Without it the runtime may kill the in-flight fetch before it
    // reaches the target function (root cause of stuck-without-piperun_id leads).
    const dispatchAsync = async (
      fnName: string,
      body: Record<string, unknown>,
    ): Promise<{ status: number; json: unknown }> => {
      try {
        const r = await fetch(`${SUPABASE_URL}/functions/v1/${fnName}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify(body),
        });
        const text = await r.text().catch(() => "");
        if (!r.ok) {
          console.warn(`[ingest-lead] ${fnName} returned ${r.status}: ${text.slice(0, 200)}`);
          try {
            await supabase.from("system_health_logs").insert({
              function_name: "smart-ops-ingest-lead",
              severity: "warning",
              error_type: "downstream_dispatch_non_ok",
              lead_email: email,
              details: { lead_id: leadId, target: fnName, status: r.status, body: text.slice(0, 500) },
            });
          } catch {}
        }
        let parsed: unknown = null;
        try { parsed = JSON.parse(text); } catch { /* resposta sem JSON */ }
        return { status: r.status, json: parsed };
      } catch (e) {
        console.error(`[ingest-lead] ${fnName} dispatch error:`, e);
        try {
          await supabase.from("system_health_logs").insert({
            function_name: "smart-ops-ingest-lead",
            severity: "error",
            error_type: "downstream_dispatch_failed",
            lead_email: email,
            details: { lead_id: leadId, target: fnName, error: String(e) },
          });
        } catch {}
        return { status: 0, json: null };
      }
    };

    const explicitEcomQuote = source === "loja_integrada" && (
      formName === ECOM_QUOTE_LABEL ||
      formName === "produto_sob_consulta"
    );
    const existingLeadHasCrmLink = Boolean(
      existingLead?.piperun_id ||
      existingLead?.pessoa_piperun_id ||
      existingLead?.piperun_pipeline_id,
    );
    const shouldDispatchLiaAssign =
      !existingLead || !existingLeadHasCrmLink || allowCommercialReactivation || explicitEcomQuote ||
      (payload.new_conversion_confirmed === true && !!payload.conversion_key);
    // Formulário de Distribuição: nunca passa pelo funil de Vendas/Golden Rule.
    // Vai direto para o funil Exportação (39047) com o proprietário de distribuição.
    const isDistribuicaoForm = formPurpose === "distribuicao";
    // Interessados em ser KOL (evento): funil KOL Expansão 109840, fora da Golden Rule.
    // Oportunidade do evento (captura WhatsApp) usa a mesma rota, no funil 109841.
    const isKolExpansaoForm = formPurpose === "kol_expansao" || formPurpose === "oportunidade_evento";
    // Marca a distribuição em curso ANTES de responder: o atendimento só mostra o
    // vendedor confirmado nesta conversão, nunca o dono antigo do cadastro.
    const assignRunId = (!isKolExpansaoForm && !isDistribuicaoForm && shouldDispatchLiaAssign)
      ? await startAssignmentRun(supabase, leadId)
      : null;
    const liaAssignPromise: Promise<unknown> = isKolExpansaoForm
      ? dispatchAsync("kol-expansao-crm-sync", {
          lead_id: leadId,
          form_id: payload.form_id || null,
          form_responses: payload.form_responses || [],
          produto_interesse: formPurpose === "oportunidade_evento" ? (payload.produto_interesse || null) : null,
          custom_fields: (payload.raw_payload && typeof payload.raw_payload === "object")
            ? (payload.raw_payload as Record<string, unknown>).custom_fields ?? null
            : null,
        })
      : isDistribuicaoForm
      ? dispatchAsync("distribuicao-crm-sync", {
          lead_id: leadId,
          form_id: payload.form_id || null,
          form_name: formName,
          event_id: payload.distribuicao_event_id || null,
          form_responses: payload.form_responses || [],
        })
      : shouldDispatchLiaAssign
      ? dispatchAsync("smart-ops-lia-assign", {
          lead_id: leadId,
          source,
          trigger: (formPurpose === "sdr_captacao" && !!existingLead && allowCommercialReactivation)
            ? "sdr_captacao_reativacao"
            : "ingest-lead",
          form_responses: payload.form_responses || [],
          new_conversion_confirmed: (!!existingLead && allowCommercialReactivation) ||
            (payload.new_conversion_confirmed === true && !!payload.conversion_key),
          conversion_key: allowCommercialReactivation
            ? conversionKey
            : (payload.new_conversion_confirmed === true && payload.conversion_key
              ? String(payload.conversion_key)
              : null),
          // Apenas orçamento explícito de e-commerce pode forçar novo Deal.
          // Re-entrega Meta/form de lead existente fica CDP-only e não chama lia-assign.
          force_new_deal: explicitEcomQuote,
        }).then((res) => finishAssignmentRun(supabase, assignRunId, res.status, res.json))
      : Promise.resolve(
          console.log(
            `[ingest-lead] CDP_ONLY_EXISTING_LEAD: lead=${leadId} source=${source} form="${formName ?? "n/a"}" sem nova conversion_key confirmada — sem lia-assign/PipeRun`,
          ),
        );
    const cognitivePromise = (shouldDispatchLiaAssign && !isDistribuicaoForm)
      ? dispatchAsync("cognitive-lead-analysis", {
          lead_id: leadId,
          trigger: "ingest-lead",
        })
      : Promise.resolve(
          console.log(
            `[ingest-lead] CDP_ONLY_EXISTING_LEAD: lead=${leadId} sem cognitive PipeRun note`,
          ),
        );
    // @ts-ignore EdgeRuntime is provided by Supabase edge runtime
    if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) {
      // @ts-ignore
      EdgeRuntime.waitUntil(liaAssignPromise);
      // @ts-ignore
      EdgeRuntime.waitUntil(cognitivePromise);
    }

    // ─── Sync lead to SellFlux ───
    const SELLFLUX_WEBHOOK_LEADS = Deno.env.get("SELLFLUX_WEBHOOK_LEADS");
    const SELLFLUX_WEBHOOK_CAMPANHAS = Deno.env.get("SELLFLUX_WEBHOOK_CAMPANHAS");
    const sellfluxData: Record<string, unknown> = {
      ...incomingData,
      ...(existingLead || {}),
      nome: incomingData.nome || existingLead?.nome,
      email: incomingData.email || existingLead?.email,
      telefone_normalized: incomingData.telefone_normalized || existingLead?.telefone_normalized,
    };

    // V2 webhook (Campanhas) — creates/updates contact + triggers automation
    if (SELLFLUX_WEBHOOK_CAMPANHAS) {
      try {
        const sfResult = await sendCampaignViaSellFlux(SELLFLUX_WEBHOOK_CAMPANHAS, sellfluxData, "ingest_lead");
        console.log("[ingest-lead] SellFlux campaign sync:", sfResult.success ? "OK" : "FAIL", sfResult.status);
      } catch (e) {
        console.warn("[ingest-lead] SellFlux campaign sync error:", e);
      }
    }

    // V1 webhook (Leads) — updates existing contact data
    if (SELLFLUX_WEBHOOK_LEADS) {
      try {
        const sfResult = await sendLeadToSellFlux(SELLFLUX_WEBHOOK_LEADS, sellfluxData);
        console.log("[ingest-lead] SellFlux lead update:", sfResult.success ? "OK" : "FAIL", sfResult.status);
      } catch (e) {
        console.warn("[ingest-lead] SellFlux lead update error:", e);
      }
    }

    // Respostas normalizadas do formulário (todos os campos respondidos)
    const normalizedFormResponses: Array<{ label: string; value: string }> =
      Array.isArray(payload.form_responses)
        ? payload.form_responses
            .map((r: any) => ({
              label: String(r?.label ?? r?.name ?? r?.field ?? "").trim(),
              value: String(r?.value ?? r?.answer ?? "").trim(),
            }))
            .filter((r: { label: string; value: string }) => r.label && r.value)
            .slice(0, 200)
        : [];

    // Feiras e eventos — "Evento" já foi injetado em payload.form_responses acima

    if (payload.proprietario_lead_crm && !normalizedFormResponses.some((r) => r.label.toLowerCase() === "consultor")) {
      normalizedFormResponses.unshift({ label: "Consultor", value: String(payload.proprietario_lead_crm) });
    }
    if (Array.isArray(payload.event_interest_categories) && payload.event_interest_categories.length > 0
      && !normalizedFormResponses.some((r) => /combos?|categorias/i.test(r.label))) {
      normalizedFormResponses.push({
        label: "Combos de interesse",
        value: payload.event_interest_categories.join(", "),
      });
    }


    // ─── Timeline: log lead ingestion event ───
    const sourceLabel = source === "meta_lead_ads" ? "Entrada via Meta Ads"
      : source === "sellflux_webhook" || (payload.utm_source || "").includes("sellflux") ? "Entrada via SellFlux"
      : source === "formulario" || formName ? `Formulário: ${formName || source}`
      : source === "loja_integrada" ? "Entrada via E-commerce"
      : `Entrada: ${source}`;

    const timelineEventType = source === "meta_lead_ads" ? "meta_ads_lead_entry"
      : (payload.utm_source || "").includes("sellflux") ? "sellflux_lead_entry"
      : formName ? "form_submission"
      : "lead_ingested";

    // ─── REDELIVERY GUARD ───
    // For Meta re-pulls, do NOT spam lead_activity_log with the same
    // (lead_id, entity_id) pair. One canonical event per leadgen_id per lead.
    const entityIdForLog = payload.meta_leadgen_id || formName || source;
    let skipActivityInsert = false;
    if (source === "meta_lead_ads" && entityIdForLog) {
      const { data: priorActivity } = await supabase
        .from("lead_activity_log")
        .select("id")
        .eq("lead_id", leadId)
        .eq("entity_id", String(entityIdForLog))
        .in("event_type", ["meta_ads_lead_entry", "form_submission"])
        .limit(1)
        .maybeSingle();
      if (priorActivity) {
        skipActivityInsert = true;
        console.log(
          `[ingest-lead] REDELIVERY_GUARD: skipping activity log for leadgen_id=${entityIdForLog} on lead ${leadId}`,
        );
      }
    }

    // ─── Rastreabilidade: versão respondida, link/QR, canal e UTMs deste envio ───
    // Só registra; nunca bloqueia o cadastro nem altera a origem original do lead.
    const tracking = trackingFromPayload(payload as Record<string, unknown>);
    let trackingInfo: Record<string, any> = {};
    if (!skipActivityInsert && (payload.form_id || formName || tracking.link_code)) {
      try {
        const { data: tp, error: tpError } = await supabase.rpc("fn_event_record_touchpoint_internal", {
          p: {
            lead_id: leadId, form_id: payload.form_id || null, form_name: formName || null,
            event_id: payload.event_id || payload.distribuicao_event_id || null,
            link_code: tracking.link_code, source,
            utm_source: tracking.utm_source, utm_medium: tracking.utm_medium, utm_campaign: tracking.utm_campaign,
            utm_content: tracking.utm_content, utm_term: tracking.utm_term,
            submission_key: touchpointKey({
              submissionId: payload.submission_id || payload.form_submission_id || payload.response_id || payload.meta_leadgen_id,
              conversionKey, leadId, formName,
            }),
          },
        });
        if (tpError) console.warn("[ingest-lead] touchpoint error:", tpError.message);
        else trackingInfo = (tp as Record<string, any>) || {};
      } catch (e) {
        console.warn("[ingest-lead] touchpoint crashed:", e);
      }
    }

    if (!skipActivityInsert) await supabase.from("lead_activity_log").insert({
      lead_id: leadId,
      event_type: timelineEventType,
      entity_type: source === "meta_lead_ads" ? "meta_ads" : source === "loja_integrada" ? "ecommerce" : "form",
      entity_id: entityIdForLog,
      entity_name: sourceLabel,
      event_data: {
        label: sourceLabel,
        form_name: formName,
        source,
        utm_source: payload.utm_source || null,
        utm_campaign: payload.utm_campaign || null,
        utm_medium: payload.utm_medium || null,
        utm_content: tracking.utm_content,
        utm_term: tracking.utm_term,
        form_id: trackingInfo.form_id ?? null,
        form_version: trackingInfo.form_version ?? null,
        tracked_link_id: trackingInfo.link_id ?? null,
        tracked_link_code: trackingInfo.link_code ?? null,
        tracked_link_kind: trackingInfo.link_kind ?? null,
        tracked_channel: trackingInfo.channel ?? null,
        event_touchpoint_id: trackingInfo.touchpoint_id ?? null,
        is_existing: !!existingLead,
        fields_updated: fieldsUpdated.slice(0, 20),
        produto_interesse: produtoInteresse || null,
        pql_detected: detectedStage === "PQL_recompra",
        evento: eventNameForTimeline,
        event_id: payload.event_id || trackingInfo.event_id || null,
        consultor: payload.proprietario_lead_crm || null,
        combos_interesse: Array.isArray(payload.event_interest_categories) ? payload.event_interest_categories : null,
        responses: normalizedFormResponses,

      },
      source_channel: source,
      event_timestamp: new Date().toISOString(),
    });

    // ─── Timeline: uma entrada por resposta do formulário ───
    // Garante que TODOS os campos respondidos apareçam na timeline do lead,
    // não só o evento agregado de submissão.
    let answersStored = false;
    if (payload.form_id && Array.isArray(payload.field_answers)) {
      const { error: answersError } = await supabase.rpc("fn_store_form_answers", {
        p_lead_id: leadId, p_form_id: payload.form_id, p_answers: payload.field_answers,
      });
      if (answersError) throw answersError;
      answersStored = true;
    }
    if (!answersStored && normalizedFormResponses.length > 0) {
      try {
        const { data: priorAnswers } = await supabase
          .from("lead_activity_log")
          .select("id")
          .eq("lead_id", leadId)
          .eq("event_type", "form_response")
          .eq("entity_id", String(entityIdForLog))
          .gte("event_timestamp", new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString())
          .limit(1)
          .maybeSingle();

        if (!priorAnswers) {
          const nowIso = new Date().toISOString();
          await supabase.from("lead_activity_log").insert(
            normalizedFormResponses.map((r) => ({
              lead_id: leadId,
              event_type: "form_response",
              entity_type: "form_field",
              entity_id: String(entityIdForLog),
              entity_name: r.label,
              source_channel: source,
              event_timestamp: nowIso,
              event_data: {
                form_name: formName,
                label: r.label,
                value: r.value,
                description: `${r.label}: ${r.value}`,
              },
            })),
          );
        }
      } catch (e) {
        console.warn("[ingest-lead] form_response timeline error:", e);
      }
    }


    return new Response(JSON.stringify({
      success: true,
      lead_id: leadId,
      lead_ticket: leadId ? await signLeadTicket(String(leadId)) : null,
      answers_stored: answersStored,
      is_existing: !!existingLead,
      fields_updated: fieldsUpdated,
      pql_detected: detectedStage === "PQL_recompra",
      forced_new_deal: forcedNewDeal,
    }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[ingest-lead] Error:", err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
