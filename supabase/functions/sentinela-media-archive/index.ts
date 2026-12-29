// sentinela-media-archive — guarda no Drive as mídias dos grupos monitorados pelo Sentinela (com prova por hash),
// transcreve os áudios, registra as interações de leads identificados na timeline e confere as cópias originais.
// Chamado só pela rotina do banco (sentinela_archive.dispatch_media) com a chave do arquivo do Sentinela.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { transcribeAudio } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { driveDownloadFile, driveEnsureFolder, driveListPermissions, driveQuery, driveUploadFile, driveUpsertGoogleDoc } from "../_shared/drive.ts";
import {
  brtStamp, decideTimeline, decodeBase64, type Deps, folderIsRestricted, MAX_B64_CHARS, type MediaRow, parseManifest, processMedia,
  retryTranscript, safeGroupLabel, timelineDedupe, type TimelineCandidate, timelineEvent, TRANSCRIBE_MODEL, verifyProof,
} from "./logic.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const ROOT_FOLDER = "1lxEReEHA-mWmHlN8jtKIdbjCY3f4nfvV"; // pasta oficial "# Sentinela"
const EVO_BASE = Deno.env.get("EVOLUTION_API_URL") ?? "http://82.25.75.61:8080";
const EVO_GLOBAL_KEY = Deno.env.get("EVOLUTION_API_KEY") ?? "";
const BUDGET_MS = 105_000;
const BodyIn = z.object({ only: z.enum(["timeline", "proofs", "media", "docs"]).optional() }).strict();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const folders = new Map<string, string>();
async function folder(path: string[]): Promise<string> {
  let id = ROOT_FOLDER, key = "";
  for (const name of path) {
    key += `/${name}`;
    let next = folders.get(key);
    if (!next) { next = await driveEnsureFolder("gateway", id, name); folders.set(key, next); }
    id = next;
  }
  return id;
}

const setControl = (key: string, value: unknown) => sb.from("sentinela_archive_control").update({ value, updated_at: new Date().toISOString() }).eq("key", key);

async function fromEvolution(row: MediaRow, key: unknown): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (!key) return null;
  // Credencial própria da instância; a chave global é só reserva.
  const { data: inst } = await sb.from("team_members").select("evolution_api_key").eq("evolution_instance_name", row.instance_name).limit(1).maybeSingle();
  const call = (apikey: string) => fetch(`${EVO_BASE}/chat/getBase64FromMediaMessage/${encodeURIComponent(row.instance_name)}`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey }, body: JSON.stringify({ message: { key }, convertToMp4: false }), signal: AbortSignal.timeout(45_000),
  });
  let res = await call(inst?.evolution_api_key || EVO_GLOBAL_KEY);
  if ((res.status === 401 || res.status === 403) && inst?.evolution_api_key && EVO_GLOBAL_KEY && inst.evolution_api_key !== EVO_GLOBAL_KEY) {
    await res.body?.cancel();
    res = await call(EVO_GLOBAL_KEY);
  }
  if (!res.ok) { await res.body?.cancel(); return null; }
  const d = await res.json().catch(() => null);
  const bytes = d?.base64 ? decodeBase64(String(d.base64)) : null;
  return bytes ? { bytes, mime: String(d.mimetype ?? "") } : null;
}

const deps: Deps = {
  now: () => new Date(),
  async source(id) {
    const { data, error } = await sb.rpc("sentinela_media_source", { p_row: id, p_max_chars: MAX_B64_CHARS });
    if (error) throw new Error(`origem: ${error.message}`);
    return data ?? null;
  },
  evolution: fromEvolution,
  async findStoredByHash(sha, exceptId) {
    const { data } = await sb.from("sentinela_media_archive").select("id, drive_file_id, drive_folder_id, file_name, sha256_restored, restored_verified_at, size_bytes, mime_type, extension")
      .eq("sha256_original", sha).eq("status", "stored").is("dedup_of", null).eq("sha256_restored", sha).neq("id", exceptId).limit(1).maybeSingle();
    return data?.drive_file_id ? data : null;
  },
  async upload(row, name, bytes, mime) {
    const t = brtStamp(row.message_at);
    const folderId = await folder([t.month, "Mídias originais", t.day]);
    const fileId = await driveUploadFile({ token: "gateway", folderId, name, content: bytes, mimeType: mime });
    return { fileId, folderId };
  },
  download: (fileId) => driveDownloadFile("gateway", fileId),
  async findTranscriptByHash(sha, exceptId) {
    const { data } = await sb.from("sentinela_media_archive").select("id, transcript, transcript_status, transcript_language")
      .eq("sha256_original", sha).in("transcript_status", ["done", "no_speech", "low_confidence"]).neq("id", exceptId).limit(1).maybeSingle();
    return data ?? null;
  },
  async transcribe(bytes, mime, ext) {
    const out = await transcribeAudio({ model: TRANSCRIBE_MODEL, file: new File([bytes.buffer as ArrayBuffer], `audio.${ext}`, { type: mime }), language: "pt" });
    return { text: String((out as { text?: string }).text ?? ""), language: "pt" };
  },
  async save(id, patch) {
    const { error } = await sb.from("sentinela_media_archive").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) throw new Error(`gravação: ${error.message}`);
  },
};

async function runTimeline() {
  const { data, error } = await sb.rpc("sentinela_timeline_candidates", { p_limit: 150 });
  if (error) throw new Error(`timeline: ${error.message}`);
  let logged = 0, skipped = 0, failed = 0;
  for (const c of (data ?? []) as TimelineCandidate[]) {
    const d = decideTimeline(c);
    const log = (status: string, reason: string | null, leadId: string | null) => sb.from("sentinela_timeline_log").upsert({
      message_row_id: c.id, lead_id: leadId, status, reason, dedupe_hash: leadId ? timelineDedupe(c, leadId) : null, attempts: (c.attempts ?? 0) + 1, logged_at: new Date().toISOString(),
    });
    if (d.action === "skip") { await log("skipped", d.reason, c.canonical_lead_id); skipped++; continue; }
    // O gatilho de deduplicação do histórico descarta repetições em silêncio; 23505 também é repetição.
    const ins = await sb.from("lead_activity_log").insert(timelineEvent(c, d.leadId));
    if (ins.error && ins.error.code !== "23505") { await log("error", ins.error.message.slice(0, 200), d.leadId); failed++; continue; }
    await log("logged", null, d.leadId); logged++;
  }
  return { logged, skipped, failed };
}

async function indexManifests() {
  const { data: ctl } = await sb.from("sentinela_archive_control").select("value").eq("key", "manifests").maybeSingle();
  const indexed: string[] = Array.isArray(ctl?.value?.indexed) ? ctl!.value.indexed : [];
  // Procura manifestos novos no máximo uma vez por hora, para não gastar a cota do Drive usada por outras rotinas.
  const listedAt = Date.parse(String(ctl?.value?.listed_at ?? "")) || 0;
  if (ctl?.value?.caught_up === true && Date.now() - listedAt < 3_600_000) return 0;
  const months = await driveQuery(`'${ROOT_FOLDER}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`, "id,name");
  let added = 0;
  for (const m of months) {
    if (added >= 3) break;
    const files = await driveQuery(`'${m.id}' in parents and name contains 'Manifesto de restaura' and trashed=false`, "id,name");
    for (const f of files) {
      if (added >= 3) break;
      if (indexed.includes(f.id)) continue;
      const items = parseManifest(JSON.parse(new TextDecoder().decode(await driveDownloadFile("gateway", f.id))));
      for (let i = 0; i < items.length; i += 200) {
        const { error } = await sb.from("sentinela_backup_proof").upsert(
          items.slice(i, i + 200).map((p) => ({ ...p, manifest_file_id: f.id })), { onConflict: "drive_file_id", ignoreDuplicates: true });
        if (error) throw new Error(`manifesto: ${error.message}`);
      }
      indexed.push(f.id); added++;
      await setControl("manifests", { indexed, caught_up: false });
    }
  }
  if (added < 3) await setControl("manifests", { indexed, caught_up: true, listed_at: new Date().toISOString() });
  return added;
}

async function verifyProofs(deadline: number) {
  let ok = 0, bad = 0, done = 0;
  while (Date.now() < deadline && done < 20) {
    if (done++) await new Promise((r) => setTimeout(r, 1500)); // ritmo baixo: a cota do Drive é dividida com outras rotinas
    const { data } = await sb.from("sentinela_backup_proof").select("drive_file_id, expected_sha256, kind, row_ids, attempts").is("ok", null).lt("attempts", 3).order("attempts").limit(1);
    const p = data?.[0];
    if (!p) break;
    try {
      const r = await verifyProof(p, await driveDownloadFile("gateway", p.drive_file_id));
      await sb.from("sentinela_backup_proof").update({ ok: r.ok, actual_sha256: r.actual, error: r.error, attempts: p.attempts + 1, verified_at: new Date().toISOString() }).eq("drive_file_id", p.drive_file_id);
      r.ok ? ok++ : bad++;
    } catch (e) {
      const msg = String((e as Error).message);
      // Limite de uso do Drive ou instabilidade: para por agora, sem gastar tentativa.
      if (/Quota exceeded|rateLimit|Drive download (429|5\d\d)/i.test(msg)) return { ok, bad, pausado: "limite do Drive" };
      // Outra falha de leitura não é prova nem reprovação: fica pendente até 3 tentativas.
      await sb.from("sentinela_backup_proof").update({ attempts: p.attempts + 1, error: String((e as Error).message).slice(0, 200) }).eq("drive_file_id", p.drive_file_id);
      bad++;
    }
  }
  return { ok, bad };
}

async function runMedia(deadline: number) {
  const out: Record<string, number> = {};
  while (Date.now() < deadline) {
    const { data, error } = await sb.rpc("sentinela_media_claim", { p_limit: 1 });
    if (error) throw new Error(`fila: ${error.message}`);
    const row = (data ?? [])[0] as MediaRow | undefined;
    if (!row) break;
    const patch = await processMedia(row, deps);
    out[String(patch.status)] = (out[String(patch.status)] ?? 0) + 1;
  }
  while (Date.now() < deadline) {
    const { data } = await sb.rpc("sentinela_transcript_claim", { p_limit: 1 });
    const row = (data ?? [])[0] as MediaRow | undefined;
    if (!row) break;
    const patch = await retryTranscript(row, deps);
    out[`transcricao_${patch.transcript_status}`] = (out[`transcricao_${patch.transcript_status}`] ?? 0) + 1;
  }
  return out;
}

const TR_LABEL: Record<string, string> = { done: "", low_confidence: " (baixa confiança — conferir no áudio)", no_speech: "Sem fala identificada.", failed: "Transcrição ainda não concluída.", pending: "Transcrição pendente." };

async function runDocs(deadline: number) {
  const { data: groups } = await sb.rpc("sentinela_media_doc_groups", { p_limit: 4 });
  let docs = 0;
  const days = new Set<string>();
  for (const g of (groups ?? []) as Array<{ local_day: string; group_jid: string | null }>) {
    if (Date.now() > deadline) break;
    let q = sb.from("sentinela_media_archive").select("*").eq("local_day", g.local_day).eq("status", "stored").order("message_at");
    q = g.group_jid ? q.eq("group_jid", g.group_jid) : q.is("group_jid", null);
    const { data: rows } = await q;
    if (!rows?.length) continue;
    const label = safeGroupLabel(rows[0].group_name, g.group_jid);
    const items = rows.map((r) => {
      const tr = r.media_type === "audio" ? `<p><b>Transcrição:</b> ${esc(r.transcript)}${TR_LABEL[r.transcript_status] ?? ""}</p>` : "";
      return `<h3>${brtStamp(r.message_at).clock} — ${esc(r.media_type)} — ${esc(r.sender_name || "remetente não identificado")}</h3>` +
        (r.caption ? `<p><b>Legenda:</b> ${esc(r.caption)}</p>` : "") + tr +
        `<p><a href="https://drive.google.com/file/d/${r.drive_file_id}/view">Abrir o original no Drive</a> · ${esc(r.file_name)} · ${esc(r.mime_type)} · ${r.size_bytes} bytes</p>` +
        `<p>ID: ${esc(r.stable_key)} · SHA-256: ${esc(r.sha256_original)}${r.dedup_of ? " · arquivo idêntico a outro já guardado" : ""}</p>`;
    }).join("<hr>");
    const html = `<html><body><h1>Sentinela ${g.local_day} — mídias e transcrições</h1><h2>${esc(label)}</h2>` +
      `<p>Horários de Brasília. Originais guardados na pasta restrita do Sentinela; cada item foi conferido pelo SHA-256 depois de restaurado.</p>${items}</body></html>`;
    const folderId = await folder([g.local_day.slice(0, 7), "Mídias e transcrições"]);
    const name = `Sentinela ${g.local_day} | Mídias e transcrições | ${label} | ${String(g.group_jid ?? "direto").replace(/@.*$/, "").slice(-6)}`;
    const docId = await driveUpsertGoogleDoc(folderId, name, html, rows.find((r) => r.doc_file_id)?.doc_file_id ?? null);
    await sb.from("sentinela_media_archive").update({ doc_file_id: docId, doc_synced_at: new Date().toISOString(), doc_dirty: false }).in("id", rows.map((r) => r.id));
    days.add(g.local_day); docs++;
  }
  for (const day of days) {
    const { data: rows } = await sb.from("sentinela_media_archive")
      .select("stable_key, group_jid, message_id, media_type, message_at, status, mime_type, extension, size_bytes, sha256_original, sha256_restored, drive_file_id, file_name, dedup_of, transcript_status, doc_file_id, last_error")
      .eq("local_day", day).order("message_at");
    const manifest = { day_brasilia: day, generated_at: new Date().toISOString(), complete: !(rows ?? []).some((r) => r.status !== "stored"), files: rows ?? [] };
    await driveUploadFile({ token: "gateway", folderId: await folder([day.slice(0, 7), "Mídias originais"]), name: `Sentinela ${day} | Manifesto de mídias.json`, content: JSON.stringify(manifest, null, 1), mimeType: "application/json", overwriteByName: true });
  }
  return docs;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const { data: allowed } = await sb.rpc("sentinela_archive_check_key", { p_key: req.headers.get("x-sentinela-archive-key") ?? "" });
  if (allowed !== true) return json({ error: "unauthorized" }, 401);
  const parsed = BodyIn.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
  const only = parsed.data.only;
  const { data: locked } = await sb.rpc("sentinela_worker_lock", { p_seconds: 170 });
  if (locked !== true) return json({ ok: true, skipped: "em_andamento" });

  const start = Date.now();
  const report: Record<string, unknown> = {};
  const step = async (name: string, wanted: boolean, fn: () => Promise<unknown>) => {
    if (!wanted || Date.now() - start > BUDGET_MS) return;
    try { report[name] = await fn(); } catch (e) { report[name] = { error: String((e as Error).message ?? e).slice(0, 300) }; console.error(`[sentinela-media-archive] ${name}`, e); }
  };
  try {
    await step("timeline", !only || only === "timeline", runTimeline);
    await step("manifestos", !only || only === "proofs", indexManifests);
    await step("conferencia", !only || only === "proofs", () => verifyProofs(start + 40_000));
    let restricted = false;
    await step("pasta", !only || only === "media" || only === "docs", async () => {
      restricted = folderIsRestricted(await driveListPermissions(ROOT_FOLDER));
      await setControl("folder_guard", { restricted, checked_at: new Date().toISOString() });
      return restricted ? "restrita" : "compartilhada por link — envio de mídias suspenso";
    });
    if (restricted) {
      await step("midias", !only || only === "media", () => runMedia(start + 85_000));
      await step("documentos", !only || only === "docs", () => runDocs(start + BUDGET_MS));
    }
  } finally {
    await setControl("worker_lock", {});
  }
  return json({ ok: true, ...report, ms: Date.now() - start });
});
