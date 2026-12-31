// sentinela-media-archive — guarda no Drive as mídias dos grupos monitorados pelo Sentinela (com prova por hash),
// transcreve os áudios, registra as interações de leads identificados na timeline e confere as cópias originais.
// Chamado só pela rotina do banco (sentinela_archive.dispatch_media) com a chave do arquivo do Sentinela.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { transcribeAudio } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { driveDownloadFile, driveEnsureFolder, driveFindChild, driveGetFileMeta, driveGetOwnershipMeta, driveCreateEmptyGoogleDoc, driveExportText, driveListPermissions, driveQuery, driveUploadFile, driveUpsertGoogleDoc } from "../_shared/drive.ts";
import {
  brtStamp, decideTimeline, decodeBase64, type Deps, folderIsRestricted, MAX_B64_CHARS, type MediaRow, parseManifest, processMedia,
  retryTranscript, safeGroupLabel, timelineDedupe, type TimelineCandidate, timelineEvent, timelineOutcome, TRANSCRIBE_MODEL, verifyProof,
  sha256Hex,
} from "./logic.ts";
import {
  type AudioDeps, type AudioJob, type DocRow, docWriteBlock, INDEX_DOC_NAME, indexDocHtml, type IndexRow, indexSignature, NEUTRAL_DOC_NAME, type NewDocDeps, phoneDocHtml, phoneDocName, phoneForms,
  recoverFromProvider, type RecoverRow, transcribeFromBackup, writeNewDoc,
} from "./audio.ts";
import { extractMedia, folderIsPrivate, judgeRestore, orderParts, type Part, splitLines, type Verdict } from "./restore.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const ROOT_FOLDER = "1lxEReEHA-mWmHlN8jtKIdbjCY3f4nfvV"; // pasta oficial "# Sentinela"
const EVO_BASE = Deno.env.get("EVOLUTION_API_URL") ?? "http://82.25.75.61:8080";
const EVO_GLOBAL_KEY = Deno.env.get("EVOLUTION_API_KEY") ?? "";
const BUDGET_MS = 105_000;
const BodyIn = z.object({ only: z.enum(["timeline", "proofs", "media", "docs", "restore", "recheck", "precheck", "postcheck", "audio", "recover", "audit"]).optional(), limit: z.number().int().min(1).max(40).optional() }).strict();
const PRIVATE_FOLDER_NAME = "# Sentinela — mídias privadas (desde 29-12-2026)";
const RESTORE_MAX_BYTES = 70_000_000; // maior cópia relida de uma vez
const RESTORE_ROUND_BYTES = 45_000_000; // por chamada: a função tem limite de processamento
const AUDIO_ROUND_BYTES = 30_000_000; // parte desse limite que a transcrição de áudios pode usar na rodada completa (o resto fica com as reconferências)
const AUDIO_CYCLE_MAX = 24; // áudios por rodada, no máximo
const AUDIO_FILE_MAX = 25; // áudios do mesmo arquivo de cópia entregues de uma vez
const AUDIO_DOCS_FOLDER = "Áudios transcritos por telefone";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const folders = new Map<string, string>();
let mediaRootId = ROOT_FOLDER;
async function folder(path: string[]): Promise<string> {
  let id = mediaRootId, key = mediaRootId;
  for (const name of path) {
    key += `/${name}`;
    let next = folders.get(key);
    if (!next) { next = await driveEnsureFolder("gateway", id, name); folders.set(key, next); }
    id = next;
  }
  return id;
}

const setControl = (key: string, value: unknown) => sb.from("sentinela_archive_control").update({ value, updated_at: new Date().toISOString() }).eq("key", key);

/** Pede a mídia ao provedor pelo identificador da mensagem (só leitura; nada é enviado a ninguém). Devolve também o motivo quando não vem. */
async function evolutionMedia(row: Pick<MediaRow, "instance_name">, key: unknown): Promise<{ bytes: Uint8Array | null; mime: string; note: string }> {
  if (!key) return { bytes: null, mime: "", note: "sem identificador" };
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
  if (!res.ok) { await res.body?.cancel(); return { bytes: null, mime: "", note: `resposta ${res.status}` }; }
  const d = await res.json().catch(() => null);
  const bytes = d?.base64 ? decodeBase64(String(d.base64)) : null;
  return bytes ? { bytes, mime: String(d.mimetype ?? ""), note: "ok" } : { bytes: null, mime: "", note: "resposta sem conteúdo" };
}
async function fromEvolution(row: MediaRow, key: unknown): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const r = await evolutionMedia(row, key);
  return r.bytes ? { bytes: r.bytes, mime: r.mime } : null;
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
    const out = await transcribeAudio({ model: TRANSCRIBE_MODEL, file: new File([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], `audio.${ext}`, { type: mime }), language: "pt" });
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
    // O histórico descarta repetições em silêncio (nenhuma linha volta) e 23505 também é repetição: só vale como registrado
    // se o evento desta mensagem existir de fato; evento de outra captura da mesma mensagem fica como captura duplicada.
    const ins = await sb.from("lead_activity_log").insert(timelineEvent(c, d.leadId)).select("id");
    if (ins.error && ins.error.code !== "23505") { await log("error", ins.error.message.slice(0, 200), d.leadId); failed++; continue; }
    let outcome = timelineOutcome(ins.data?.length ?? 0, c.id, [], []);
    if (!ins.data?.length) {
      const { data: ex, error: xe } = await sb.from("lead_activity_log").select("entity_id").eq("lead_id", d.leadId).eq("event_type", "sentinela_interacao_monitorada").eq("dedupe_hash", timelineDedupe(c, d.leadId)).limit(2);
      if (xe) { await log("error", xe.message.slice(0, 200), d.leadId); failed++; continue; }
      const other = (ex ?? []).map((e) => e.entity_id).filter((v): v is string => !!v && v !== c.id && /^[0-9a-f-]{36}$/i.test(v));
      let same: string[] = [];
      if (other.length) {
        let q = sb.from("sentinela_group_messages").select("id").in("id", other).eq("message_id", c.message_id).eq("media_type", c.media_type);
        q = c.group_jid ? q.eq("group_jid", c.group_jid) : q.is("group_jid", null);
        same = ((await q).data ?? []).map((r) => r.id as string);
      }
      outcome = timelineOutcome(0, c.id, ex ?? [], same);
    }
    if (outcome.status === "error") { await log("error", outcome.reason, d.leadId); failed++; continue; }
    await log(outcome.status, outcome.reason, d.leadId);
    if (outcome.status === "logged") logged++; else skipped++;
    // O Doc do telefone passa a mostrar o lead vinculado; a ficha recebe a transcrição que já existir.
    if (c.media_type === "audio") await sb.from("sentinela_media_archive").update({ phone_doc_dirty: true, timeline_dirty: true }).eq("message_row_id", c.id);
  }
  const { data: refreshed, error: re } = await sb.rpc("sentinela_timeline_refresh", { p_limit: 100 });
  if (re) throw new Error(`atualização da ficha: ${re.message}`);
  return { logged, skipped, failed, atualizados: refreshed ?? 0 };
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

/** Pasta NOVA de mídias, que só o dono da conta enxerga (ela e a pasta acima). Nunca altera permissão; sem garantia, devolve null. */
async function privateFolder(): Promise<string | null> {
  const { data: ctl } = await sb.from("sentinela_archive_control").select("value").eq("key", "media_folder").maybeSingle();
  const id: string = ctl?.value?.id || await driveEnsureFolder("gateway", "root", PRIVATE_FOLDER_NAME);
  const [meta, myDrive, perms] = await Promise.all([driveGetOwnershipMeta(id), driveGetFileMeta("gateway", "root"), driveListPermissions(id)]);
  const parentIsMyDrive = meta.parents.length === 1 && meta.parents[0] === myDrive?.id;
  const priv = parentIsMyDrive && !meta.trashed && meta.mimeType === "application/vnd.google-apps.folder" && meta.ownedByMe && meta.owners === 1
    && folderIsPrivate(perms) && folderIsPrivate(await driveListPermissions(myDrive.id));
  await setControl("media_folder", { id, private: priv, checked_at: new Date().toISOString() });
  return priv ? id : null;
}

/** Onde as mídias novas são guardadas: a pasta oficial se estiver restrita; senão a pasta nova privada.
 *  Sem garantia de privacidade, devolve null e a mídia continua só no banco. */
async function mediaRoot(): Promise<{ id: string | null; note: string }> {
  if (folderIsRestricted(await driveListPermissions(ROOT_FOLDER))) return { id: ROOT_FOLDER, note: "pasta oficial restrita" };
  const id = await privateFolder();
  return id ? { id, note: "pasta nova privada (só o dono da conta)" } : { id: null, note: "pasta nova sem garantia de privacidade — envio de mídias suspenso" };
}

const audioDeps: AudioDeps = {
  now: () => new Date(),
  download: (fileId) => driveDownloadFile("gateway", fileId),
  findTranscriptByHash: (sha, exceptId) => deps.findTranscriptByHash(sha, exceptId),
  transcribe: (bytes, mime, ext) => deps.transcribe(bytes, mime, ext),
  save: (id, patch) => deps.save(id, patch),
  async release(ids, pause) {
    const { error } = await sb.rpc("sentinela_audio_release", { p_ids: ids, p_pause: pause ?? null });
    if (error) throw new Error(`fila de áudios: ${error.message}`);
  },
};

/** Transcreve áudios antigos a partir das cópias comprovadas: poucos por rodada, um arquivo de cada vez. Só contadores no retorno. */
async function runAudio(deadline: number, limitIn: number | undefined, budget: { bytes: number }, maxBytes: number) {
  const t0 = Date.now();
  const prep = await sb.rpc("sentinela_audio_prepare", { p_limit: 300 });
  if (prep.error) throw new Error(`preparo: ${prep.error.message}`);
  const { data: ctl } = await sb.from("sentinela_archive_control").select("value").eq("key", "audio_transcribe").maybeSingle();
  const out: Record<string, unknown> = { preparo: prep.data };
  if (ctl?.value?.enabled !== true) return { ...out, situacao: "desligada" };
  if (ctl.value.paused_reason) return { ...out, situacao: `pausada: ${ctl.value.paused_reason}` };
  const limit = Math.min(Math.max(Number(limitIn ?? ctl.value.per_cycle ?? 4), 1), AUDIO_CYCLE_MAX);
  const totals: Record<string, number> = {};
  let taken = 0, files = 0, used = 0;
  while (taken < limit && Date.now() < deadline - 15_000 && used < maxBytes && budget.bytes < RESTORE_ROUND_BYTES) {
    // A primeira cópia pode ter qualquer tamanho já aceito; as seguintes só entram se couberem no que resta do limite de leitura desta chamada.
    const room = files ? Math.min(maxBytes - used, RESTORE_ROUND_BYTES - budget.bytes) : RESTORE_MAX_BYTES;
    const { data: job, error } = await sb.rpc("sentinela_audio_next", { p_max_bytes: room, p_limit: Math.min(limit - taken, AUDIO_FILE_MAX) });
    if (error) throw new Error(`fila de áudios: ${error.message}`);
    if (!job) { out.fim = true; break; }
    const j = job as AudioJob;
    taken += j.targets.length; files++;
    const size = Number(j.file.bytes ?? 0);
    used += size; budget.bytes += size;
    const r = await transcribeFromBackup(j, audioDeps, deadline);
    for (const [k, v] of Object.entries(r.counts)) totals[k] = (totals[k] ?? 0) + v;
    if (r.stop) { out.parada = r.stop; break; }
  }
  const run = { at: new Date().toISOString(), arquivos: files, audios: taken, bytes_lidos: used, ms: Date.now() - t0, ...totals, parada: out.parada ?? null };
  const { data: cur } = await sb.from("sentinela_archive_control").select("value").eq("key", "audio_transcribe").maybeSingle();
  await setControl("audio_transcribe", { ...(cur?.value ?? {}), last_run: run });
  return { ...out, arquivos: files, audios: taken, bytes_lidos: used, ms: Date.now() - t0, ...totals };
}

/** Subpasta privada das transcrições, com a conferência de dono e acessos de cada Doc. Sem garantia de privacidade devolve o bloqueio. */
async function audioDocsFolder(): Promise<{ folderId: string; blockOf: (docId: string) => Promise<string | null>; newDoc: NewDocDeps } | { bloqueio: string }> {
  const root = await privateFolder();
  if (!root) return { bloqueio: "pasta privada sem garantia de privacidade — nenhum documento gravado" };
  const folderId = await driveEnsureFolder("gateway", root, AUDIO_DOCS_FOLDER);
  const folderPrivate = async () => {
    try {
      const [meta, perms] = await Promise.all([driveGetOwnershipMeta(folderId), driveListPermissions(folderId)]);
      return !meta.trashed && meta.mimeType === "application/vnd.google-apps.folder" && meta.ownedByMe && meta.owners === 1
        && meta.parents.length === 1 && meta.parents[0] === root && folderIsPrivate(perms);
    } catch { return false; }
  };
  if (!(await folderPrivate())) return { bloqueio: "subpasta de transcrições sem garantia de privacidade — nenhum documento gravado" };
  /** Lê dono, pasta, situação e acessos do Doc; qualquer falha de leitura conta como inacessível (não grava). */
  const blockOf = async (docId: string) => {
    try { return docWriteBlock(await driveGetOwnershipMeta(docId), await driveListPermissions(docId), folderId); } catch { return docWriteBlock(null, null, folderId); }
  };
  const newDoc: NewDocDeps = {
    createEmpty: (name) => driveCreateEmptyGoogleDoc(folderId, name),
    block: blockOf,
    folderPrivate,
    write: async (docId, name, html) => { await driveUpsertGoogleDoc(folderId, name, html, docId); },
    remember: async (docId) => { await setControl("audio_docs_pending", docId ? { id: docId, at: new Date().toISOString() } : {}); },
  };
  return { folderId, blockOf, newDoc };
}
const pendingEmptyDoc = async (): Promise<string | null> => {
  const { data } = await sb.from("sentinela_archive_control").select("value").eq("key", "audio_docs_pending").maybeSingle();
  return typeof data?.value?.id === "string" ? data.value.id : null;
};

/** Docs nativos por telefone, só na pasta privada. Doc novo nasce vazio e com nome neutro e só recebe nome e texto depois de conferido.
 *  Para e sinaliza se a pasta ou um Doc novo não forem comprovadamente privados. */
async function runPhoneDocs(deadline: number, max: number) {
  const f = await audioDocsFolder();
  if ("bloqueio" in f) return f;
  const { folderId, blockOf, newDoc } = f;
  const { data: staleCtl } = await sb.from("sentinela_archive_control").select("value").eq("key", "audio_docs_stale").maybeSingle();
  const stale: Record<string, string> = { ...(staleCtl?.value ?? {}) };
  const { data: keys, error } = await sb.rpc("sentinela_audio_doc_keys", { p_limit: max });
  if (error) throw new Error(`documentos: ${error.message}`);
  const list = [...new Set([...Object.keys(stale).slice(0, 2), ...((keys ?? []) as string[])])].slice(0, max);
  let docs = 0, criados = 0, itens = 0, recusados = 0;
  const motivos: Record<string, number> = {};
  for (const key of list) {
    if (Date.now() > deadline) break;
    const { data: rowsIn, error: re } = await sb.rpc("sentinela_audio_doc_rows", { p_key: key });
    if (re) throw new Error(`documentos: ${re.message}`);
    const rows = (rowsIn ?? []) as DocRow[];
    const name = phoneDocName(key);
    // Mesmo Doc sempre: o já vinculado, o que saiu de uso ou um de mesmo nome na pasta (retomada depois de interrupção).
    const existing = rows.find((r) => r.phone_doc_file_id)?.phone_doc_file_id ?? stale[key] ?? await driveFindChild("gateway", folderId, name);
    if (!rows.length && !existing) { delete stale[key]; continue; }
    let docId: string;
    if (existing) {
      // Doc já existente: só recebe texto se continuar acessível, do dono da conta, na subpasta privada e sem outro acesso. Nada é alterado nem recriado.
      const block = await blockOf(existing);
      if (block) {
        recusados++; motivos[block] = (motivos[block] ?? 0) + 1;
        if (rows.length) await sb.from("sentinela_media_archive").update({ updated_at: new Date().toISOString() }).in("id", rows.map((r) => r.id)); // vai para o fim da fila; continua pendente
        continue;
      }
      docId = await driveUpsertGoogleDoc(folderId, name, phoneDocHtml(key, rows), existing);
    } else {
      const r = await writeNewDoc(name, phoneDocHtml(key, rows), await pendingEmptyDoc(), newDoc);
      if (r.created) criados++;
      if (r.block) return { docs, criados, itens, recusados, motivos, bloqueio: `documento novo sem garantia de privacidade (${r.block}) — ${r.written ? "gravação interrompida" : "nenhum texto gravado"}` };
      docId = r.docId;
    }
    const after = await blockOf(docId);
    if (after) return { docs, criados, itens, recusados, motivos, bloqueio: `documento após gravação sem garantia de privacidade (${after}) — gravação interrompida` };
    if (rows.length) {
      const { error: ue } = await sb.from("sentinela_media_archive").update({ phone_doc_file_id: docId, phone_doc_synced_at: new Date().toISOString(), phone_doc_dirty: false, timeline_dirty: true }).in("id", rows.map((r) => r.id));
      if (ue) throw new Error(`documentos: ${ue.message}`);
    }
    if (key in stale) { delete stale[key]; await setControl("audio_docs_stale", stale); }
    docs++; itens += rows.length;
  }
  let indice: unknown = null;
  if (Date.now() < deadline) { try { indice = await syncIndex(folderId, blockOf, newDoc); } catch (e) { indice = { erro: String((e as Error).message ?? e).slice(0, 160) }; } }
  return recusados ? { docs, criados, itens, recusados, motivos, indice } : { docs, criados, itens, indice };
}

/** Índice privado (mês → telefone → documento), na mesma subpasta e com a mesma conferência; só é regravado quando algo mudou. */
async function syncIndex(folderId: string, blockOf: (id: string) => Promise<string | null>, newDoc: NewDocDeps) {
  const { data, error } = await sb.rpc("sentinela_audio_index_rows");
  if (error) throw new Error(`índice: ${error.message}`);
  const rows = (data ?? []) as IndexRow[];
  const { data: ctl } = await sb.from("sentinela_archive_control").select("value").eq("key", "audio_docs_index").maybeSingle();
  const signature = indexSignature(rows);
  if (ctl?.value?.id && ctl.value.signature === signature) return "sem mudança";
  const existing: string | null = ctl?.value?.id ?? await driveFindChild("gateway", folderId, INDEX_DOC_NAME);
  let docId: string;
  if (existing) {
    const block = await blockOf(existing);
    if (block) return `não gravado: ${block}`;
    docId = await driveUpsertGoogleDoc(folderId, INDEX_DOC_NAME, indexDocHtml(rows), existing);
  } else {
    const r = await writeNewDoc(INDEX_DOC_NAME, indexDocHtml(rows), await pendingEmptyDoc(), newDoc);
    if (r.block) return `não gravado: ${r.block}`;
    docId = r.docId;
  }
  const after = await blockOf(docId);
  if (after) return `não confirmado após gravação: ${after}`;
  await setControl("audio_docs_index", { id: docId, signature, entradas: rows.length, synced_at: new Date().toISOString() });
  return { entradas: rows.length };
}

/** Conferência de TODOS os Docs de transcrição já gravados (dono, pasta, acessos, nome) e da busca por telefone. Só leitura; só contagens no retorno. */
async function runDocsAudit(deadline: number) {
  const f = await audioDocsFolder();
  if ("bloqueio" in f) return f;
  const { folderId, blockOf } = f;
  const byDoc = new Map<string, { key: string; n: number; ids: string[] }>();
  const keysOfDoc = new Map<string, Set<string>>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("sentinela_media_archive").select("phone_doc_file_id, phone_doc_key, stable_key, phone_doc_synced_at")
      .eq("media_type", "audio").not("phone_doc_file_id", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error(`conferência: ${error.message}`);
    for (const r of data ?? []) {
      const d = byDoc.get(r.phone_doc_file_id) ?? { key: r.phone_doc_key as string, n: 0, ids: [] as string[] };
      d.n++; d.ids.push(r.stable_key); byDoc.set(r.phone_doc_file_id, d);
      (keysOfDoc.get(r.phone_doc_file_id) ?? keysOfDoc.set(r.phone_doc_file_id, new Set()).get(r.phone_doc_file_id)!).add(r.phone_doc_key);
    }
    if ((data ?? []).length < 1000) break;
  }
  const children = await driveQuery(`'${folderId}' in parents and trashed = false`, "id,name,mimeType");
  const nameOf = new Map<string, string>(children.map((c) => [String(c.id), String(c.name)]));
  const names = children.map((c) => String(c.name));
  const { data: idx } = await sb.from("sentinela_archive_control").select("value").eq("key", "audio_docs_index").maybeSingle();
  const pend = await pendingEmptyDoc();
  const out = {
    docs_no_banco: byDoc.size, arquivos_na_pasta: children.length, conferidos: 0, limpos: 0, recusados: 0, motivos: {} as Record<string, number>,
    nome_divergente: 0, fora_da_pasta: 0, doc_com_dois_telefones: [...keysOfDoc.values()].filter((k) => k.size > 1).length,
    telefone_com_dois_docs: 0, nomes_repetidos_na_pasta: names.length - new Set(names).size,
    na_pasta_sem_registro: children.filter((c) => !byDoc.has(String(c.id)) && c.id !== idx?.value?.id && c.id !== pend).length,
    vazio_em_preparo: children.filter((c) => c.name === NEUTRAL_DOC_NAME).length, indice: idx?.value?.id ? (await blockOf(idx.value.id)) ?? "limpo" : "ainda não criado",
    busca: {} as Record<string, unknown>,
  };
  const perKey = new Map<string, number>();
  for (const d of byDoc.values()) perKey.set(d.key, (perKey.get(d.key) ?? 0) + 1);
  out.telefone_com_dois_docs = [...perKey.values()].filter((n) => n > 1).length;
  const ids = [...byDoc.keys()];
  let at = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (at < ids.length && Date.now() < deadline) {
      const id = ids[at++];
      const block = await blockOf(id);
      out.conferidos++;
      if (block) { out.recusados++; out.motivos[block] = (out.motivos[block] ?? 0) + 1; } else out.limpos++;
      if (!nameOf.has(id)) out.fora_da_pasta++;
      else if (nameOf.get(id) !== phoneDocName(byDoc.get(id)!.key)) out.nome_divergente++;
    }
  }));
  // Busca convencional do Drive (texto integral) pelo número, só dentro da subpasta privada: telefones com 2+ áudios e um número que não existe.
  const sample = [...byDoc.entries()].filter(([, d]) => d.n >= 2 && phoneForms(d.key)).sort((a, b) => b[1].n - a[1].n).slice(0, 6);
  let achou = 0, soEle = 0, todosOsAudios = 0, comSinal = 0, testados = 0;
  for (const [id, d] of sample) {
    if (Date.now() > deadline) break;
    const f2 = phoneForms(d.key)!;
    testados++;
    const hits = await driveQuery(`fullText contains '"${f2.plain}"' and '${folderId}' in parents and trashed = false`, "id");
    const others = hits.filter((h) => h.id !== id && h.id !== idx?.value?.id);
    if (hits.some((h) => h.id === id)) achou++;
    if (hits.some((h) => h.id === id) && !others.length) soEle++;
    const plus = await driveQuery(`name contains '${f2.plain}' and '${folderId}' in parents and trashed = false`, "id");
    if (plus.some((h) => h.id === id)) comSinal++;
    const text = await driveExportText(id);
    if (d.ids.every((k) => text.includes(k)) && text.includes(f2.e164) && text.includes(f2.plain)) todosOsAudios++;
  }
  const ausente = await driveQuery(`fullText contains '"5599900011122"' and '${folderId}' in parents and trashed = false`, "id");
  out.busca = { telefones_testados: testados, achou_pelo_texto: achou, so_o_doc_do_telefone: soEle, achou_pelo_titulo: comSinal, doc_traz_todos_os_audios_e_o_numero: todosOsAudios, numero_inexistente_resultados: ausente.length };
  await setControl("audio_docs_audit", { ...out, at: new Date().toISOString(), completo: out.conferidos === ids.length });
  return out;
}

/** Áudio sem bytes em nenhuma cópia: uma consulta ao provedor pelo identificador da mensagem; só vale com hash idêntico ao declarado.
 *  No máximo um por chamada, duas tentativas por áudio com 7 dias de intervalo; o registro e as cópias existentes não são tocados. */
async function runRecover() {
  const { data: rows, error } = await sb.from("sentinela_media_archive")
    .select("id, message_row_id, instance_name, group_jid, group_name, message_id, media_type, message_at, recovery_attempts, recovery_checked_at")
    .eq("media_type", "audio").eq("status", "backup_unavailable").lt("recovery_attempts", 2).order("message_at").limit(20);
  if (error) throw new Error(`recuperação: ${error.message}`);
  const weekAgo = Date.now() - 7 * 86_400_000;
  const row = (rows ?? []).find((r) => !r.recovery_checked_at || Date.parse(r.recovery_checked_at) < weekAgo) as (RecoverRow & { recovery_checked_at: string | null }) | undefined;
  if (!row) return { candidatos: 0 };
  const root = await privateFolder();
  if (!root) return { candidatos: 1, bloqueio: "pasta privada sem garantia de privacidade — consulta não feita" };
  const prev = mediaRootId;
  mediaRootId = root; // mídia recuperada só entra na pasta privada
  let r: { recovered: boolean; cause: string };
  try {
    r = await recoverFromProvider(row, {
      now: () => new Date(), source: deps.source, provider: evolutionMedia, download: deps.download, findTranscriptByHash: deps.findTranscriptByHash, transcribe: deps.transcribe, save: deps.save,
      upload: (rw, name, bytes, mime) => deps.upload(rw as MediaRow, name, bytes, mime),
    });
  } finally { mediaRootId = prev; }
  return { candidatos: 1, recuperados: r.recovered ? 1 : 0, causa: r.cause };
}

/** Prova de restauração das mídias antigas: relê do Drive a cópia histórica, extrai os bytes de cada mídia e compara com o registro atual.
 *  Com `recheck`, relê de novo a cópia de mídias já reduzidas e confere com o hash provado. Com `pre`, faz a mesma releitura ANTES da
 *  redução, para as mídias candidatas: só `precheck_ok` verdadeiro libera a redução; qualquer falha preserva a mídia.
 *  Nada é enviado nem alterado no Drive. */
async function runRestore(deadline: number, recheck: boolean, maxJobs: number, budget: { bytes: number }, pre = false, post = false) {
  const out: Record<string, unknown> = { arquivos: 0, aprovadas: 0, reprovadas: 0 };
  const bump = (k: string) => { out[k] = Number(out[k] ?? 0) + 1; };
  const attempts = async (ids: string[], delta: number) => {
    const { data: cur } = await sb.from("sentinela_backup_proof").select("drive_file_id, media_attempts").in("drive_file_id", ids);
    for (const c of cur ?? []) await sb.from("sentinela_backup_proof").update({ media_attempts: Math.max(0, c.media_attempts + delta) }).eq("drive_file_id", c.drive_file_id);
  };
  for (let n = 0; n < maxJobs && Date.now() < deadline && budget.bytes < RESTORE_ROUND_BYTES; n++) {
    const { data: job, error } = pre
      ? await sb.rpc("sentinela_precheck_next", { p_max_bytes: RESTORE_MAX_BYTES })
      : post ? await sb.rpc("sentinela_postcheck_next", { p_max_bytes: RESTORE_MAX_BYTES })
      : await sb.rpc("sentinela_restore_next", { p_max_bytes: RESTORE_MAX_BYTES, p_recheck: recheck });
    if (error) throw new Error(`prova: ${error.message}`);
    if (!job) { out.fim = true; break; }
    const files = job.files as Array<Part & { bytes: number | null; row_ids?: string[] | null }>;
    const targets = job.targets as Array<{ id: string; media_type: string; message_id: string | null; expected_sha256?: string | null }>;
    const fileIds = files.map((f) => f.drive_file_id);
    budget.bytes += files.reduce((a, f) => a + Number(f.bytes ?? 0), 0);
    // A tentativa é contada antes: se a função for interrompida no meio, o mesmo arquivo não se repete para sempre.
    if (!recheck) await attempts(fileIds, 1);
    try {
      const fileShas: string[] = [];
      const lines = new Map<string, Uint8Array>();
      let problem: string | null = null;
      if (job.kind === "jsonl") {
        const f = files[0];
        const bytes = await driveDownloadFile("gateway", f.drive_file_id);
        fileShas.push(await sha256Hex(bytes));
        if (fileShas[0] !== f.expected_sha256) problem = "arquivo relido difere do manifesto";
        else {
          const ls = splitLines(bytes);
          const ids = f.row_ids ?? [];
          if (ls.length !== ids.length) problem = "linhas do arquivo diferem do manifesto";
          else for (const t of targets) { const i = ids.indexOf(t.id); if (i >= 0) lines.set(t.id, ls[i]); }
        }
      } else {
        const o = orderParts(files);
        if (!o.ok) problem = o.reason;
        else {
          const sized = o.parts.every((p) => Number((p as { bytes?: number | null }).bytes) > 0);
          const total = sized ? o.parts.reduce((a, p) => a + Number((p as { bytes?: number }).bytes), 0) : 0;
          let buf = sized ? new Uint8Array(total) : new Uint8Array(0);
          const loose: Uint8Array[] = [];
          let at = 0;
          for (const p of o.parts) {
            const b = await driveDownloadFile("gateway", p.drive_file_id);
            const sha = await sha256Hex(b);
            fileShas.push(sha);
            if (sha !== p.expected_sha256) { problem = "fragmento relido difere do manifesto"; break; }
            if (sized) { if (at + b.length > total) { problem = "tamanho do fragmento difere do manifesto"; break; } buf.set(b, at); } else loose.push(b);
            at += b.length;
          }
          if (!problem && sized && at !== total) problem = "tamanho do fragmento difere do manifesto";
          if (!problem && !sized) { buf = new Uint8Array(at); let w = 0; for (const b of loose) { buf.set(b, w); w += b.length; } }
          if (!problem) lines.set(targets[0].id, buf);
        }
      }
      const rows: Array<{ id: string; media_type: string; v: Verdict }> = [];
      for (const t of targets) {
        let v: Verdict;
        if (problem) v = { ok: false, reason: problem, media_sha256: null, media_bytes: null, declared_match: false, opened_as: null };
        else {
          let expected = t.expected_sha256 ?? null;
          if (!recheck) {
            const { data: cur, error: ce } = await sb.rpc("sentinela_restore_current", { p_ids: [t.id] });
            if (ce) throw new Error(`registro atual: ${ce.message}`);
            expected = cur?.[0]?.db_sha256 ?? null;
          }
          const line = lines.get(t.id);
          v = await judgeRestore(line ? extractMedia(line, t.media_type) : { ok: false, reason: "mensagem ausente no arquivo" }, t.id, t.message_id, expected);
        }
        rows.push({ id: t.id, media_type: t.media_type, v });
        bump(v.ok ? "aprovadas" : "reprovadas");
      }
      const now = new Date().toISOString();
      if (pre) {
        for (const r of rows) {
          const { error: ue } = await sb.from("sentinela_media_restore_proof").update({ prechecked_at: now, precheck_ok: r.v.ok }).eq("message_row_id", r.id);
          if (ue) throw new Error(`gravação: ${ue.message}`);
        }
      } else if (recheck) {
        for (const r of rows) {
          const { error: ue } = await sb.from("sentinela_media_restore_proof").update({ rechecked_at: now, recheck_ok: r.v.ok, ...(r.v.ok ? {} : { reason: `reconferência: ${r.v.reason}` }) }).eq("message_row_id", r.id);
          if (ue) throw new Error(`gravação: ${ue.message}`);
        }
      } else {
        const { error: ue } = await sb.from("sentinela_media_restore_proof").upsert(rows.map((r) => ({
          message_row_id: r.id, media_type: r.media_type, ok: r.v.ok, reason: r.v.reason, source_kind: job.kind, drive_file_ids: fileIds, file_sha256s: fileShas,
          media_sha256: r.v.media_sha256, media_bytes: r.v.media_bytes, declared_match: r.v.declared_match, opened_as: r.v.opened_as, verified_at: now,
        })), { onConflict: "message_row_id", ignoreDuplicates: true });
        if (ue) throw new Error(`gravação: ${ue.message}`);
        await sb.from("sentinela_backup_proof").update({ media_checked_at: now }).in("drive_file_id", fileIds);
      }
      out.arquivos = Number(out.arquivos) + fileIds.length;
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      // Limite de uso do Drive ou instabilidade: para por agora, sem gastar tentativa. Outra falha não é prova nem reprovação.
      if (/Quota exceeded|rateLimit|Drive download (429|5\d\d)/i.test(msg)) { if (!recheck) await attempts(fileIds, -1); out.pausado = "limite do Drive"; break; }
      out.falha = msg.slice(0, 200);
      if (pre) {
        // Reconferência prévia: cópia que não pôde ser relida não libera nada; as mídias dela ficam preservadas e a fila segue.
        const { error: ue } = await sb.from("sentinela_media_restore_proof").update({ prechecked_at: new Date().toISOString(), precheck_ok: false }).in("message_row_id", targets.map((t) => t.id));
        if (ue) break;
        out.reprovadas = Number(out.reprovadas) + targets.length;
        out.falhas_de_leitura = Number(out.falhas_de_leitura ?? 0) + 1;
        continue;
      }
      break;
    }
  }
  return out;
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
  const budget = { bytes: 0 }; // bytes de cópias relidos nesta chamada, somando áudios, provas e reconferências
  const step = async (name: string, wanted: boolean, fn: () => Promise<unknown>) => {
    if (!wanted || Date.now() - start > BUDGET_MS) return;
    try { report[name] = await fn(); } catch (e) { report[name] = { error: String((e as Error).message ?? e).slice(0, 300) }; console.error(`[sentinela-media-archive] ${name}`, e); }
  };
  try {
    await step("timeline", !only || only === "timeline", runTimeline);
    await step("manifestos", !only || only === "proofs", indexManifests);
    await step("conferencia", !only || only === "proofs", () => verifyProofs(start + (only ? 40_000 : 20_000)));
    let restricted = false;
    await step("pasta", !only || only === "media" || only === "docs", async () => {
      const root = await mediaRoot();
      restricted = !!root.id;
      if (root.id) mediaRootId = root.id;
      await setControl("folder_guard", { restricted, official: root.id === ROOT_FOLDER, checked_at: new Date().toISOString() });
      return root.note;
    });
    if (restricted) {
      await step("midias", !only || only === "media", () => runMedia(start + (only ? 85_000 : 45_000)));
    }
    // Áudios primeiro: a transcrição usa parte do limite de leitura; as reconferências ficam com o restante.
    await step("audios", !only || only === "audio", () => runAudio(start + (only ? 85_000 : 60_000), parsed.data.limit, budget, only ? RESTORE_ROUND_BYTES : AUDIO_ROUND_BYTES));
    await step("docs_por_telefone", !only || only === "audio", () => runPhoneDocs(start + (only ? 100_000 : 78_000), 12));
    await step("recuperacao", !only || only === "recover", runRecover);
    await step("conferencia_docs", only === "audit", () => runDocsAudit(start + 110_000));
    await step("ficha", only === "audio", async () => {
      const { data, error } = await sb.rpc("sentinela_timeline_refresh", { p_limit: 100 });
      if (error) throw new Error(error.message);
      return { atualizados: data ?? 0 };
    });
    await step("restauracao", !only || only === "restore", () => runRestore(start + 90_000, false, parsed.data.limit ?? 12, budget));
    await step("reconferencia", !only || only === "recheck", () => runRestore(start + 98_000, true, parsed.data.limit ?? 4, budget));
    // Só a pedido, nunca na rodada automática: relê as cópias das mídias candidatas antes de qualquer redução.
    await step("reconferencia_previa", only === "precheck", () => runRestore(start + 100_000, true, parsed.data.limit ?? 40, budget, true));
    await step("reconferencia_novas_reduzidas", only === "postcheck", () => runRestore(start + 100_000, true, parsed.data.limit ?? 40, budget, false, true));
    if (restricted) {
      await step("documentos", !only || only === "docs", () => runDocs(start + BUDGET_MS));
    }
  } finally {
    await setControl("worker_lock", {});
  }
  return json({ ok: true, ...report, ms: Date.now() - start });
});
