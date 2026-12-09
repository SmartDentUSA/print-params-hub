// wa-media-archive — guarda por 90 dias os áudios (recebidos e enviados) e as imagens recebidas
// no WhatsApp dos vendedores e dos agentes do CRM, transcreve os áudios e registra na timeline do lead.
// Chamado pelo gatilho `trg_dispatch_wa_media_archive` (só com o id da linha de `whatsapp_inbox`) e pela
// rotina diária de limpeza. Age apenas pelo que está no banco e cada mensagem é guardada uma única vez
// (`wa_media_files.inbox_id` único), então chamar de novo nunca duplica nem expõe dado algum.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { transcribeAudio } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { decodeBase64 } from "jsr:@std/encoding@1/base64";
import { expiresAt, extensionFor, MAX_MEDIA_BYTES, shouldArchive } from "./logic.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BUCKET = "crm-wa-media";
const EVO_BASE = Deno.env.get("EVOLUTION_API_URL") ?? "http://82.25.75.61:8080";
const EVO_GLOBAL_KEY = Deno.env.get("EVOLUTION_API_KEY") ?? "";
const TRANSCRIBE_MODEL = "openai/gpt-transcribe";
const MAX_ATTEMPTS = 3;
const BodyIn = z.union([z.object({ inbox_id: z.string().uuid() }), z.object({ cleanup: z.literal(true) })]);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

type Media = { bytes: Uint8Array; mime: string };

async function fromEvolution(teamMemberId: string | null, instanceName: string | null, key: unknown): Promise<Media | null> {
  if (!key) return null;
  // Credencial própria da instância; a chave global é só reserva.
  let q = sb.from("team_members").select("evolution_instance_name, evolution_api_key").limit(1);
  q = teamMemberId ? q.eq("id", teamMemberId) : q.eq("evolution_instance_name", instanceName ?? "");
  const { data: inst } = await q.maybeSingle();
  const name = inst?.evolution_instance_name ?? instanceName;
  if (!name) return null;
  const call = (apikey: string) => fetch(`${EVO_BASE}/chat/getBase64FromMediaMessage/${encodeURIComponent(name)}`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey }, body: JSON.stringify({ message: { key }, convertToMp4: false }), signal: AbortSignal.timeout(60_000),
  });
  let res = await call(inst?.evolution_api_key || EVO_GLOBAL_KEY);
  if ((res.status === 401 || res.status === 403) && inst?.evolution_api_key && EVO_GLOBAL_KEY && inst.evolution_api_key !== EVO_GLOBAL_KEY) {
    await res.text().catch(() => "");
    res = await call(EVO_GLOBAL_KEY);
  }
  if (!res.ok) { console.error("[wa-media-archive] evolution", res.status, (await res.text()).slice(0, 200)); return null; }
  const d = await res.json().catch(() => null);
  if (!d?.base64) return null;
  return { bytes: decodeBase64(String(d.base64)), mime: String(d.mimetype ?? "").split(";")[0].trim() };
}

async function fromUrl(url: string): Promise<Media | null> {
  let r = await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (r && (r.status === 401 || r.status === 403)) {
    await r.text().catch(() => "");
    r = await fetch(url, { headers: { Authorization: `Bearer ${Deno.env.get("ZERNIO_API_KEY") ?? ""}` }, signal: AbortSignal.timeout(60_000) }).catch(() => null);
  }
  if (!r || !r.ok) { console.error("[wa-media-archive] url", r?.status); return null; }
  return { bytes: new Uint8Array(await r.arrayBuffer()), mime: (r.headers.get("content-type") ?? "").split(";")[0].trim() };
}

/** Lead canônico: o que a caixa de entrada vinculou, senão o identificador oculto do WhatsApp quando aponta para um lead só. */
async function resolveLeadId(inboxLeadId: string | null, remoteJid: string): Promise<string | null> {
  let id = inboxLeadId;
  for (let i = 0; i < 5 && id; i++) {
    const { data } = await sb.from("lia_attendances").select("id, merged_into").eq("id", id).maybeSingle();
    if (!data) break;
    if (!data.merged_into) return data.id as string;
    id = data.merged_into as string;
  }
  if (remoteJid.endsWith("@lid")) {
    const { data } = await sb.from("lia_attendances").select("id").is("merged_into", null).eq("whatsapp_lid", digits(remoteJid.split("@")[0])).limit(2);
    if (data?.length === 1) return data[0].id as string;
  }
  return null;
}

// deno-lint-ignore no-explicit-any
async function logTimeline(file: any) {
  if (!file.lead_id || file.timeline_logged || file.status !== "stored") return;
  const audio = file.media_type === "audio";
  const { error } = await sb.from("lead_activity_log").insert({
    lead_id: file.lead_id,
    event_type: audio ? "whatsapp_audio" : "whatsapp_imagem",
    event_timestamp: file.message_at, // data real da mensagem
    source_channel: "whatsapp",
    dedupe_hash: `wamedia:${file.inbox_id}`,
    event_data: {
      fonte: "wa-media-archive", media_file_id: file.id, media_type: file.media_type, direction: file.direction,
      instance: file.instance_name, sender_name: file.sender_name, duration_seconds: file.duration_seconds,
      transcricao: audio ? (file.transcript || null) : null, expires_at: file.expires_at,
    },
  });
  if (error && error.code !== "23505") { console.error("[wa-media-archive] timeline", error.message); return; }
  await sb.from("wa_media_files").update({ timeline_logged: true }).eq("id", file.id);
}

async function archive(inboxId: string) {
  const { data: row } = await sb.from("whatsapp_inbox")
    .select("id, created_at, direction, media_type, media_url, lead_id, instance_name, team_member_id, is_group, sender_name, remote_jid, raw_payload")
    .eq("id", inboxId).maybeSingle();
  if (!row || !shouldArchive(row)) return;
  const leadId = await resolveLeadId(row.lead_id, String(row.remote_jid ?? ""));

  let { data: file } = await sb.from("wa_media_files").select("*").eq("inbox_id", inboxId).maybeSingle();
  if (!file) {
    const ins = await sb.from("wa_media_files").insert({
      inbox_id: inboxId, lead_id: leadId, media_type: row.media_type, direction: row.direction, instance_name: row.instance_name,
      team_member_id: row.team_member_id, sender_name: row.sender_name, message_at: row.created_at, expires_at: expiresAt(row.created_at),
    }).select("*").maybeSingle();
    if (!ins.data) return; // outra chamada já está cuidando desta mensagem
    file = ins.data;
  } else {
    if (leadId && !file.lead_id) { await sb.from("wa_media_files").update({ lead_id: leadId }).eq("id", file.id); file.lead_id = leadId; }
    if (file.status === "stored") { await logTimeline(file); return; }
    if (file.status !== "failed" || file.attempts >= MAX_ATTEMPTS) return;
    // Nova tentativa só para quem falhou; a troca de situação garante um único processamento.
    const claim = await sb.from("wa_media_files").update({ status: "processing", attempts: file.attempts + 1 }).eq("id", file.id).eq("status", "failed").select("*").maybeSingle();
    if (!claim.data) return;
    file = claim.data;
  }

  const fail = (error: string) => sb.from("wa_media_files").update({ status: "failed", error }).eq("id", file!.id);
  try {
    // deno-lint-ignore no-explicit-any
    const raw = (row.raw_payload ?? {}) as any;
    const media = row.media_url ? await fromUrl(String(row.media_url)) : await fromEvolution(row.team_member_id, row.instance_name, raw.key);
    if (!media) { await fail("mídia indisponível no WhatsApp"); return; }
    if (media.bytes.length > MAX_MEDIA_BYTES) { await fail("arquivo acima do limite"); return; }
    const audio = row.media_type === "audio";
    const mime = media.mime || (audio ? "audio/ogg" : "image/jpeg");
    const ext = extensionFor(mime, String(row.media_type));
    const path = `${String(row.created_at).slice(0, 7)}/${file.id}.${ext}`;
    const up = await sb.storage.from(BUCKET).upload(path, media.bytes, { contentType: mime, upsert: true });
    if (up.error) { await fail(`armazenamento: ${up.error.message}`.slice(0, 300)); return; }

    let transcript: string | null = null, note: string | null = null;
    if (audio) {
      try {
        const out = await transcribeAudio({ model: TRANSCRIBE_MODEL, file: new File([media.bytes.buffer as ArrayBuffer], `audio.${ext}`, { type: mime }), language: "pt" });
        transcript = String((out as { text?: string }).text ?? "").trim() || null;
      } catch (e) { note = `transcrição: ${String((e as Error).message ?? e)}`.slice(0, 300); console.error("[wa-media-archive]", note); }
    }
    const seconds = Number(raw?.message?.audioMessage?.seconds);
    const { data: done } = await sb.from("wa_media_files").update({
      status: "stored", storage_path: path, mime_type: mime, size_bytes: media.bytes.length,
      duration_seconds: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null, transcript, error: note,
    }).eq("id", file.id).select("*").maybeSingle();
    if (done) await logTimeline(done);
  } catch (e) {
    console.error("[wa-media-archive] falha", e);
    await fail(String((e as Error).message ?? e).slice(0, 300));
  }
}

/** Apaga os arquivos vencidos (90 dias) e marca o registro; a transcrição permanece na timeline. */
async function cleanup() {
  let removed = 0;
  for (let round = 0; round < 10; round++) {
    const { data } = await sb.from("wa_media_files").select("id, storage_path").eq("status", "stored").lt("expires_at", new Date().toISOString()).limit(200);
    if (!data?.length) break;
    const paths = data.map((f) => f.storage_path).filter(Boolean) as string[];
    if (paths.length) {
      const { error } = await sb.storage.from(BUCKET).remove(paths);
      if (error) { console.error("[wa-media-archive] limpeza", error.message); break; }
    }
    await sb.from("wa_media_files").update({ status: "expired", storage_path: null, deleted_at: new Date().toISOString() }).in("id", data.map((f) => f.id));
    removed += data.length;
  }
  console.log("[wa-media-archive] limpeza", removed);
  return removed;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const parsed = BodyIn.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: "invalid_body" }, 400);
  const work = "cleanup" in parsed.data ? cleanup().then(() => undefined) : archive(parsed.data.inbox_id);
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(work); else await work;
  return json({ ok: true });
});
