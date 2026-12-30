// evolution-webhook-fanout — Evolution só aceita UMA URL de webhook por instância.
// Esta função recebe o payload e replica (fan-out) para todos os destinos,
// preservando o handler legado (evolution-webhook-handler) e adicionando o Sentinela.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { evolutionProof } from "../_shared/evolution-webhook-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FN_BASE = `${SUPABASE_URL}/functions/v1`;

// Destinos padrão. Ordem não importa — são disparados em paralelo.
const TARGETS = [
  `${FN_BASE}/evolution-webhook-handler`, // handler legado (CS / inbox)
  `${FN_BASE}/sentinela-webhook-receiver`, // inteligência de mercado
];

const sb = createClient(SUPABASE_URL, SERVICE_KEY);

async function logHealth(severity: "info" | "warning" | "error", message: string, payload?: unknown) {
  try {
    await sb.from("system_health_logs").insert({
      function_name: "evolution-webhook-fanout",
      severity,
      error_type: "evolution_fanout",
      details: { message, payload: payload ?? null },
    });
  } catch (_) { /* noop */ }
}

// Instâncias com agente do CRM ativo: a mensagem precisa chegar à caixa de entrada na hora, não só na captura de 15 min.
let agentInstances: { at: number; names: Set<string> } = { at: 0, names: new Set() };
async function hasActiveAgent(instance: string): Promise<boolean> {
  if (Date.now() - agentInstances.at > 60_000) {
    const { data: agents } = await sb.from("crm_agents").select("instance_ids").eq("is_active", true);
    const ids = [...new Set((agents ?? []).flatMap((a) => (a.instance_ids ?? []) as string[]))];
    const { data: members } = ids.length
      ? await sb.from("team_members").select("evolution_instance_name").in("id", ids).eq("ativo", true)
      : { data: [] };
    agentInstances = { at: Date.now(), names: new Set((members ?? []).map((m) => String(m.evolution_instance_name ?? "")).filter(Boolean)) };
  }
  return agentInstances.names.has(instance);
}
/** Conversa individual numa instância com agente ativo: captura só essa instância agora, pelo mesmo caminho da rotina. */
async function captureNow(rawBody: string) {
  try {
    const body = JSON.parse(rawBody);
    const kind = String(body?.event ?? "").toLowerCase().replace(/_/g, ".");
    if (kind !== "messages.upsert" && kind !== "send.message") return;
    const instance = String(body?.instance ?? body?.instanceName ?? "");
    const data = Array.isArray(body?.data) ? body.data[0] : body?.data;
    const jid = String(data?.key?.remoteJid ?? "");
    if (!instance || !jid || jid.endsWith("@g.us") || jid.includes("broadcast")) return;
    if (!(await hasActiveAgent(instance))) return;
    await new Promise((r) => setTimeout(r, 1500)); // a Evolution grava a mensagem logo depois de avisar
    const r = await fetch(`${FN_BASE}/smart-ops-wa-capture-conversations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY },
      body: JSON.stringify({ instance_name: instance, since_hours: 1, pages: 1, page_size: 20 }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) console.error("[fanout] captura imediata", instance, r.status);
    await r.text().catch(() => "");
    // Contato com identificador oculto (@lid): o aviso ao vivo é o único lugar em que o número real pode vir.
    if (jid.endsWith("@lid")) {
      const real = [data?.key?.senderPn, data?.key?.remoteJidAlt, data?.key?.participantPn, data?.senderPn, data?.remoteJidAlt]
        .map((v) => String(v ?? "")).find((v) => /^\d{10,13}(@s\.whatsapp\.net)?$/.test(v));
      console.log("[fanout] lid", instance, JSON.stringify({ key: data?.key, keys: Object.keys(data ?? {}), sender: body?.sender, real: Boolean(real) }).slice(0, 600));
      const waId = String(data?.key?.id ?? "");
      if (real && waId && data?.key?.fromMe !== true) {
        const phone = real.split("@")[0];
        const { error } = await sb.from("whatsapp_inbox").update({ phone, phone_normalized: phone }).eq("instance_name", instance).eq("wa_message_id", waId);
        if (error) console.error("[fanout] número real", error.message);
      }
    }
  } catch (e) {
    console.error("[fanout] captura imediata", e);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const rawBody = await req.text();
  try { const b = JSON.parse(rawBody); console.log(`[fanout auth-probe] proof=${await evolutionProof(req, b)} haskey=${typeof b?.apikey === 'string' && b.apikey.length > 0} klen=${String(b?.apikey ?? '').length} inst=${String(b?.instance ?? b?.instanceName ?? '').slice(0, 40)} ev=${String(b?.event ?? '').slice(0, 30)} fields=${Object.keys(b).map((k) => k.slice(0, 3) + k.length).join('|')}`); } catch { console.log('[fanout auth-probe] proof=unparsed'); }
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil?.(captureNow(rawBody));

  const results = await Promise.all(
    TARGETS.map(async (url) => {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SERVICE_KEY}`,
            apikey: SERVICE_KEY,
          },
          body: rawBody,
          signal: AbortSignal.timeout(15000),
        });
        return { url, status: r.status, ok: r.ok };
      } catch (e) {
        return { url, status: 0, ok: false, error: String(e) };
      }
    }),
  );

  const failed = results.filter((r) => !r.ok);
  if (failed.length) await logHealth("warning", "fanout target failed", { failed });

  // Sempre 200 para a Evolution não reenfileirar/desabilitar o webhook.
  return new Response(JSON.stringify({ ok: true, results }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
