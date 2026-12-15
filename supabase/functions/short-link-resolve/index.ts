import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { pagePath, whatsappSimulatorPath } from "./paths.ts";
import { normalizeClickOrigin } from "../_shared/click-origin.ts";
import { resolveOfficialSdr } from "./sdr.ts";
import { normalizeTrackedCode, trackedLinkPath } from "../_shared/event-tracking.ts";

const BOT_RE = /facebookexternalhit|facebot|instagram|whatsapp|twitterbot|linkedinbot|slackbot|telegrambot|discordbot|googlebot|bingbot|skypeuripreview|applebot|pinterest|embedly|redditbot/i;

const FALLBACK_HOME = "https://www.smartdent.com.br/";
const APP_BASE = "https://www.smartdent.com.br";

function detectDevice(ua: string): string {
  const s = ua.toLowerCase();
  if (/ipad|tablet/.test(s)) return "tablet";
  if (/mobile|iphone|android/.test(s)) return "mobile";
  return "desktop";
}

function detectBrowser(ua: string): string {
  const s = ua.toLowerCase();
  if (s.includes("edg/")) return "edge";
  if (s.includes("chrome/") && !s.includes("edg/")) return "chrome";
  if (s.includes("firefox/")) return "firefox";
  if (s.includes("safari/") && !s.includes("chrome/")) return "safari";
  return "other";
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    // supports /short-link-resolve?c=CODE, /short-link-resolve/CODE, or a raw code as pathname
    let code =
      url.searchParams.get("c") ||
      url.pathname.split("/").filter(Boolean).pop() ||
      "";
    code = code.trim().toLowerCase();
    // Origem do clique (e-mail, SMS, WhatsApp, grupos, Bio): ?o=<origem> no link curto.
    const origin = normalizeClickOrigin(url.searchParams.get("o"));

    if (!code || code === "short-link-resolve" || !/^[a-z0-9]{4,8}$/.test(code)) {
      return Response.redirect(FALLBACK_HOME, 302);
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: link } = await supabase
      .from("smartops_short_links")
      .select("id, form_slug, default_target, click_count")
      .eq("short_code", code)
      .maybeSingle();

    if (!link) {
      // Link ou QR Code rastreável de evento (código próprio de 8 caracteres).
      const tracked = normalizeTrackedCode(code);
      if (tracked) {
        const ua = req.headers.get("user-agent") || "";
        const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("cf-connecting-ip") || "unknown";
        const sessionHash = (await sha256Hex(`${ip}|${ua}|${new Date().toISOString().slice(0, 10)}`)).slice(0, 32);
        // Robôs de prévia (WhatsApp, Instagram...) abrem o destino, mas não contam como clique.
        const { data: hit, error: hitErr } = await supabase.rpc("fn_event_tracked_link_click_internal", {
          p_code: tracked, p_session_hash: sessionHash, p_device: detectDevice(ua), p_browser: detectBrowser(ua),
          p_referrer: req.headers.get("referer") || null, p_count: !BOT_RE.test(ua),
        });
        if (hitErr) console.error("[short-link-resolve] tracked link error", hitErr.message);
        if (hit?.form_slug) {
          return new Response(null, { status: 302, headers: { Location: `${APP_BASE}${trackedLinkPath(hit)}`, "Cache-Control": "no-store" } });
        }
      }
      return Response.redirect(FALLBACK_HOME, 302);
    }

    // Simulador de WhatsApp: abre a conversa da LIA pelo ID do formulário (resolvido pelo slug).
    const isWhatsapp = link.default_target === "whatsapp";
    const isSdr = link.default_target === "sdr";
    const sdrUrl = isSdr ? await resolveOfficialSdr(supabase, link.form_slug, origin, url.searchParams.get("sim")) : null;
    if (isSdr && !sdrUrl) return Response.redirect(FALLBACK_HOME, 302);
    let path: string;
    if (isSdr) {
      path = "";
    } else if (isWhatsapp) {
      const { data: form } = await supabase
        .from("smartops_forms")
        .select("id")
        .eq("slug", link.form_slug)
        .maybeSingle();
      if (!form?.id) return Response.redirect(FALLBACK_HOME, 302);
      path = whatsappSimulatorPath(form.id, code, origin);
    } else {
      path = pagePath(link.default_target === "landing_page" ? "landing_page" : "form", link.form_slug, code, origin, url.searchParams.get("sim"));
    }

    // Fire-and-forget: increment counter + register visitor in the same pipeline
    // used by usePageTracking (so the form's "Visitantes" metric picks it up).
    (async () => {
      try {
        const now = new Date().toISOString();
        await supabase
          .from("smartops_short_links")
          .update({
            click_count: (link.click_count || 0) + 1,
            last_clicked_at: now,
          })
          .eq("id", link.id);

        const ua = req.headers.get("user-agent") || "";
        const ip =
          req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
          req.headers.get("cf-connecting-ip") ||
          "unknown";
        const sessionSeed = `${ip}|${ua}|${new Date().toISOString().slice(0, 10)}`;
        const sessionId = (await sha256Hex(sessionSeed)).slice(0, 32);

        // O simulador registra a própria visita (com o ID do formulário); aqui só o clique.
        if (isWhatsapp || isSdr) return;
        await supabase.from("lead_page_views").insert({
          session_id: sessionId,
          page_path: path.split("?")[0],
          page_title: null,
          page_type: link.default_target === "landing_page" ? "landing_page" : "form",
          referrer: req.headers.get("referer") || null,
          utm_source: "short_link",
          utm_medium: "shortlink",
          utm_campaign: code,
          device_type: detectDevice(ua),
          browser: detectBrowser(ua),
          extra_data: {
            source: "short_link",
            short_code: code,
            form_slug: link.form_slug,
            action: "view",
            origin,
          },
        });
      } catch (err) {
        console.error("[short-link-resolve] tracking error", err);
      }
    })();

    return new Response(null, {
      status: 302,
      headers: {
        Location: sdrUrl || `${APP_BASE}${path}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[short-link-resolve]", err);
    return Response.redirect(FALLBACK_HOME, 302);
  }
});