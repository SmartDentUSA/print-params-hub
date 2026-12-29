// Transcreve o áudio de explicação do produto (hero da landing page) para o texto entrar na página
// e ser lido pelo Agente SDR. Só aceita áudios do próprio storage (knowledge-images/lp-audio).
// Com landing_page_id, grava o texto em content.hero.audio.transcript (usado no reprocessamento).
import { createClient } from "npm:@supabase/supabase-js@2";
import { transcribeAudio } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { requireStaffOrService } from "../_shared/require-staff.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const AUDIO_PREFIX = `${SUPABASE_URL}/storage/v1/object/public/knowledge-images/lp-audio/`;
const MAX_BYTES = 30 * 1024 * 1024;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

export function allowedAudio(url: unknown): url is string {
  return typeof url === "string" && url.startsWith(AUDIO_PREFIX) && !url.includes("..") && /\.mp3$/i.test(url);
}

Deno.serve(async (req) => {
  { const __denied = await requireStaffOrService(req); if (__denied) return __denied; }
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token || token === ANON_KEY) return json({ error: "Autenticação obrigatória" }, 401);
  if (token !== SERVICE_ROLE) {
    const { data, error } = await createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } }).auth.getUser();
    if (error || !data?.user) return json({ error: "Sessão inválida" }, 401);
  }
  try {
    const body = await req.json().catch(() => ({}));
    const sb = createClient(SUPABASE_URL, SERVICE_ROLE);
    let url: unknown = body?.url;
    let page: { id: string; content: any } | null = null;
    if (body?.landing_page_id) {
      const { data, error } = await sb.from("smartops_form_landing_pages").select("id, content").eq("id", body.landing_page_id).maybeSingle();
      if (error || !data) return json({ error: "Landing page não encontrada" }, 404);
      page = data; url = data.content?.hero?.audio?.url;
    }
    if (!allowedAudio(url)) return json({ error: "Áudio fora do storage das landing pages" }, 400);
    const res = await fetch(url);
    if (!res.ok) return json({ error: `Áudio indisponível (${res.status})` }, 502);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_BYTES) return json({ error: "Áudio muito grande" }, 413);
    const out = await transcribeAudio({ model: "openai/gpt-transcribe", file: new File([bytes.buffer as ArrayBuffer], "audio.mp3", { type: "audio/mpeg" }), language: "pt" });
    const transcript = String((out as { text?: string }).text ?? "").trim();
    if (!transcript) return json({ error: "Não foi possível entender o áudio" }, 422);
    if (page) {
      const content = { ...page.content, hero: { ...page.content.hero, audio: { ...page.content.hero.audio, transcript } } };
      const { error } = await sb.from("smartops_form_landing_pages").update({ content, updated_at: new Date().toISOString() }).eq("id", page.id);
      if (error) return json({ error: error.message }, 500);
    }
    return json({ transcript });
  } catch (e) {
    console.error("[lp-audio-transcribe]", e);
    return json({ error: "Falha na transcrição" }, 500);
  }
});
