// Traduz os textos de uma landing page (pt-BR → en/es) e grava em content_i18n.
// Apresentação apenas: não altera content, formulário, origem ou CRM. Só administradores (ou serviço interno).
import { corsHeaders } from "npm:@supabase/supabase-js@2.120.0/cors";
import { createClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@3";
import { GatewayError, streamResponse } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { extractLandingStrings, planLandingTranslation, protectLandingValues, type LandingI18nEntry, type LandingString } from "../_shared/landing-i18n.ts";

const Body = z.object({ landing_page_id: z.string().uuid(), force: z.boolean().optional() });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const BATCH = 80;

async function translateBatch(items: LandingString[]): Promise<Map<number, { en: string; es: string }>> {
  const protectedItems = items.map((s) => protectLandingValues(s.text));
  const prompt = `You translate the copy of a landing page from Brazilian Portuguese into English (US) and Spanish (neutral Latin American).
The company is Smart Dent | Fluxo Digital (digital dentistry: 3D printing, resins, intraoral scanners, CAD software) and the readers are dentists and dental labs.

Rules:
- Translate faithfully. Do not add, remove or soften information. Keep a similar length (these are headlines, buttons, bullets and short paragraphs).
- Keep every __VALUE_N__ placeholder exactly once and unchanged. It is restored after translation. Never invent prices or commercial values. Keep measurement units, URLs, e-mails, emojis, line breaks and HTML tags unchanged.
- Keep brand, company and product names exactly as written (Smart Dent, exocad, DentalCAD, exoplan, RayShape, BLZ, Vitality and any model name or code).
- "path" only tells you where the text is used. Items whose path contains "headlineParts" are consecutive pieces of one headline: translate them so the pieces still read as one sentence in the same order.
- Return every item, using the same "i".

Items (JSON):
${JSON.stringify(items.map((s, i) => ({ i, path: s.path, pt: protectedItems[i].text })))}`;

  const stream = await streamResponse({
    model: "openai/gpt-6-astra",
    reasoning: { effort: "low" },
    input: [{ role: "user", content: [{ type: "input_text", text: prompt }] }],
    text: {
      format: {
        type: "json_schema", name: "translations", strict: true,
        schema: {
          type: "object", additionalProperties: false, required: ["items"],
          properties: {
            items: {
              type: "array",
              items: {
                type: "object", additionalProperties: false, required: ["i", "en", "es"],
                properties: { i: { type: "integer" }, en: { type: "string" }, es: { type: "string" } },
              },
            },
          },
        },
      },
    },
  });

  let text = "";
  for await (const event of stream) {
    if (event.type === "response.output_text.delta") text += event.delta;
    else if (event.type === "response.refusal.delta") throw new Error("A IA recusou a tradução deste conteúdo.");
  }
  const parsed = JSON.parse(text) as { items: { i: number; en: string; es: string }[] };
  const map = new Map<number, { en: string; es: string }>();
  for (const it of parsed.items ?? []) {
    const original = protectedItems[it.i];
    if (!Number.isInteger(it.i) || !original || typeof it.en !== "string" || typeof it.es !== "string") continue;
    const en = original.restore(it.en);
    const es = original.restore(it.es);
    if (en !== null && es !== null) map.set(it.i, { en, es });
  }
  return map;
}

/** O gateway (verify_jwt = true) já validou a assinatura; aqui só lemos o papel do token do agendador interno. */
function isServiceToken(token: string): boolean {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4)));
    return payload?.role === "service_role";
  } catch { return false; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Serviço indisponível" }, 500);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return json({ error: "Acesso não autorizado" }, 401);
  let authorized = token === serviceKey || isServiceToken(token);
  let signedIn = false;
  if (!authorized) {
    const { data: u } = await admin.auth.getUser(token);
    if (u?.user) {
      signedIn = true;
      const { data: isAdmin } = await admin.rpc("is_admin", { user_id: u.user.id });
      authorized = isAdmin === true;
    }
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
  const { landing_page_id, force } = parsed.data;

  const { data: row, error } = await admin
    .from("smartops_form_landing_pages")
    .select("id, content, content_i18n")
    .eq("id", landing_page_id)
    .maybeSingle();
  if (error) return json({ error: "Não foi possível ler a landing page" }, 500);
  if (!authorized) {
    // Tradução inicial em lote: a marca `_pending` recente só pode ser gravada pelo banco (visitantes não escrevem
    // nesta tabela) e vale como autorização única para traduzir exatamente esta página, sem refazer o que já existe.
    const pendingAt = Date.parse(String((row?.content_i18n as Record<string, unknown> | null)?._pending ?? ""));
    const fresh = Number.isFinite(pendingAt) && Date.now() - pendingAt < 15 * 60_000;
    if (!fresh || force) return json({ error: signedIn ? "Apenas administradores podem traduzir landing pages" : "Acesso não autorizado" }, signedIn ? 403 : 401);
  }
  if (!row) return json({ error: "Landing page não encontrada" }, 404);
  if (!row.content || !(row.content as Record<string, unknown>).hero) {
    return json({ error: "Esta landing não tem textos estruturados para traduzir" }, 422);
  }

  const strings = extractLandingStrings(row.content);
  // `_pending` é só a marca da tradução inicial em lote; nunca é gravado de volta.
  const { _pending: _ignored, ...prev } = (row.content_i18n ?? {}) as Record<string, { strings?: Record<string, LandingI18nEntry> }>;
  const plans = {
    en: planLandingTranslation(strings, prev.en?.strings, force),
    es: planLandingTranslation(strings, prev.es?.strings, force),
  };
  const pendingPaths = new Set([...plans.en.pending, ...plans.es.pending].map((s) => s.path));
  const pending = strings.filter((s) => pendingPaths.has(s.path));
  const result = { en: { ...plans.en.kept }, es: { ...plans.es.kept } };
  const needs = { en: new Set(plans.en.pending.map((s) => s.path)), es: new Set(plans.es.pending.map((s) => s.path)) };

  let translated = 0;
  try {
    for (let start = 0; start < pending.length; start += BATCH) {
      const batch = pending.slice(start, start + BATCH);
      const map = await translateBatch(batch);
      batch.forEach((s, i) => {
        const t = map.get(i);
        if (!t) return;
        for (const lang of ["en", "es"] as const) {
          if (needs[lang].has(s.path) && typeof t[lang] === "string" && t[lang].trim()) {
            result[lang][s.path] = { src: s.text, text: t[lang] };
          }
        }
        translated++;
      });
    }
  } catch (e) {
    const status = e instanceof GatewayError ? (e.httpStatus ?? 502) : 502;
    console.error("[landing-page-translate]", e instanceof GatewayError ? `${e.code} ${e.message}` : String(e));
    if (translated === 0) {
      const msg = status === 402 ? "Créditos de IA esgotados." : status === 429 ? "Limite de uso da IA atingido; tente novamente em instantes." : "Falha ao traduzir a landing page.";
      return json({ error: msg }, status === 402 || status === 429 ? status : 502);
    }
  }

  const now = new Date().toISOString();
  const content_i18n = {
    ...prev,
    en: { strings: result.en, updated_at: now },
    es: { strings: result.es, updated_at: now },
  };
  const { error: upErr } = await admin.from("smartops_form_landing_pages").update({ content_i18n }).eq("id", landing_page_id);
  if (upErr) return json({ error: "Não foi possível salvar as traduções" }, 500);

  return json({
    total: strings.length,
    translated,
    kept: strings.length - pending.length,
    missing: { en: strings.length - Object.keys(result.en).length, es: strings.length - Object.keys(result.es).length },
    content_i18n,
  });
});
