// Áudios do Sentinela: transcrição a partir das cópias históricas JÁ comprovadas no Drive e Docs pesquisáveis por telefone
// (testado em audio_test.ts). Nada aqui fala com banco, Drive ou serviço de transcrição: tudo entra por `AudioDeps`.
// O áudio só é transcrito quando os bytes extraídos da cópia relida têm exatamente o hash já provado para a mensagem;
// o registro do banco nunca é reidratado e a mídia antiga não é reenviada a lugar nenhum.
import { brtStamp, extensionFor, type Patch, safeGroupLabel, sha256Hex, type Transcript, transcriptFor } from "./logic.ts";
import { extractMedia, judgeRestore, splitLines } from "./restore.ts";

export type AudioTarget = { id: string; message_row_id: string; message_id: string | null; expected_sha256: string | null; seconds: string | number | null; mimetype: string | null; attempts: number };
export type AudioJob = { file: { drive_file_id: string; expected_sha256: string; bytes: number | null; row_ids: string[] }; targets: AudioTarget[] };
export type AudioDeps = {
  download(fileId: string): Promise<Uint8Array>;
  findTranscriptByHash(sha: string, exceptId: string): Promise<Transcript | null>;
  transcribe(bytes: Uint8Array, mime: string, ext: string): Promise<{ text: string; language?: string | null }>;
  save(id: string, patch: Patch): Promise<void>;
  /** Devolve a tentativa (a interrupção não foi culpa do áudio); com motivo, pausa a rotina até alguém liberar. */
  release(ids: string[], pause?: string): Promise<void>;
  now(): Date;
};
export type AudioResult = { counts: Record<string, number>; stop: string | null };

const DRIVE_LIMIT = /Quota exceeded|rateLimit|Drive download (429|5\d\d)/i;
const SERVICE_BILLING = /\b402\b|payment required|insufficient|credits?\b|billing/i;
const SERVICE_BUSY = /\b429\b|rate.?limit|too many requests|\b50[234]\b|timeout|timed out/i;

/** Lê UM arquivo de cópia, confere-o com o manifesto e transcreve os áudios pedidos, um a um. */
export async function transcribeFromBackup(job: AudioJob, d: AudioDeps, deadline: number): Promise<AudioResult> {
  const counts: Record<string, number> = {};
  const bump = (k: string) => { counts[k] = (counts[k] ?? 0) + 1; };
  const ids = job.targets.map((t) => t.id);
  const unavailable = async (t: AudioTarget, reason: string) => {
    // Cópia que não comprova o áudio: preserva tudo, sinaliza e nunca grava transcrição.
    await d.save(t.id, { status: "backup_unavailable", transcript_status: "failed", transcript: null, transcript_error: reason, last_error: reason, timeline_dirty: true });
    bump("copia_indisponivel");
  };
  let bytes: Uint8Array;
  try { bytes = await d.download(job.file.drive_file_id); } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (DRIVE_LIMIT.test(msg)) { await d.release(ids); return { counts, stop: "limite do Drive" }; }
    for (const t of job.targets) { await d.save(t.id, { last_error: `leitura da cópia: ${msg}`.slice(0, 300) }); bump("leitura_falhou"); }
    return { counts, stop: null };
  }
  let problem: string | null = null;
  if ((await sha256Hex(bytes)) !== job.file.expected_sha256) problem = "arquivo relido difere do manifesto";
  const lines = problem ? [] : splitLines(bytes);
  if (!problem && lines.length !== job.file.row_ids.length) problem = "linhas do arquivo diferem do manifesto";
  for (let n = 0; n < job.targets.length; n++) {
    const t = job.targets[n];
    if (d.now().getTime() > deadline) { await d.release(job.targets.slice(n).map((x) => x.id)); return { counts, stop: "tempo da rodada" }; }
    if (problem) { await unavailable(t, problem); continue; }
    const i = job.file.row_ids.indexOf(t.message_row_id);
    const v = await (async () => {
      const ex = i >= 0 ? extractMedia(lines[i], "audio") : { ok: false as const, reason: "mensagem ausente no arquivo" };
      return { ex, verdict: await judgeRestore(ex, t.message_row_id, t.message_id, t.expected_sha256) };
    })();
    if (!v.verdict.ok || !v.ex.ok) { await unavailable(t, v.verdict.reason ?? "cópia não comprova o áudio"); continue; }
    const audio = v.ex.media.slice(); // cópia exata e independente do arquivo grande
    const sha = v.verdict.media_sha256!;
    const mime = String(t.mimetype ?? "").split(";")[0].trim().toLowerCase() || "audio/ogg";
    const ext = extensionFor(mime, "audio");
    const sec = Number(t.seconds);
    const duration = Number.isFinite(sec) && sec > 0 ? Math.round(sec) : null;
    const base: Patch = {
      status: "backup_verified", bytes_source: "copia_historica_drive", backup_file_id: job.file.drive_file_id, sha256_original: sha, sha256_restored: sha,
      restored_verified_at: d.now().toISOString(), size_bytes: audio.length, mime_type: mime, extension: ext, duration_seconds: duration, last_error: null,
    };
    const tr = await transcriptFor({ id: t.id }, sha, audio, mime, ext, duration, d);
    if (tr.transcript_status === "failed") {
      const err = String(tr.transcript_error ?? "");
      const pause = SERVICE_BILLING.test(err) ? "serviço de transcrição recusou por saldo ou cobrança" : undefined;
      if (pause || SERVICE_BUSY.test(err)) {
        // O áudio está íntegro; quem falhou foi o serviço. Guarda a validação e devolve a tentativa deste e dos seguintes.
        await d.save(t.id, base);
        await d.release(job.targets.slice(n).map((x) => x.id), pause);
        return { counts, stop: pause ?? "serviço de transcrição ocupado" };
      }
    }
    await d.save(t.id, { ...base, ...tr, ...(tr.transcript_status === "failed" ? {} : { transcript_next_at: null }), phone_doc_dirty: true, timeline_dirty: true });
    bump(`transcricao_${tr.transcript_status}`);
  }
  return { counts, stop: null };
}

/** Formas do mesmo número para busca: E.164, sem o "+" e, no Brasil, sem o código do país. Nada é inferido. */
export function phoneForms(e164: string | null | undefined): { e164: string; plain: string; national: string | null } | null {
  const d = String(e164 ?? "").replace(/\D/g, "");
  if (!/^[1-9]\d{9,14}$/.test(d)) return null;
  return { e164: `+${d}`, plain: d, national: d.startsWith("55") && d.length >= 12 ? d.slice(2) : null };
}

export type DocRow = {
  id: string; stable_key: string; message_id: string; message_at: string; group_name: string | null; group_jid: string | null; instance_name: string | null;
  sender_name: string | null; sender_e164: string | null; sender_is_team: boolean | null; status: string; transcript: string | null; transcript_status: string;
  duration_seconds: number | null; size_bytes: number | null; sha256: string | null; backup_file_id: string | null; drive_file_id: string | null;
  phone_doc_file_id: string | null; lead_e164: string | null;
};

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const formsText = (f: NonNullable<ReturnType<typeof phoneForms>>) => [f.e164, f.plain, f.national].filter(Boolean).join(" · ");
const SITUATION: Record<string, string> = {
  done: "transcrição completa", low_confidence: "transcrição com baixa confiança — conferir no áudio", no_speech: "sem fala identificada",
};

export function phoneDocName(key: string): string {
  const f = phoneForms(key);
  return f ? `Sentinela | Áudios transcritos | ${f.e164} | ${f.plain}` : `Sentinela | Áudios transcritos | sem telefone confirmado | ${key.replace(/^sem-telefone:/, "")}`;
}

/** Doc pesquisável de um telefone (ou do mês "sem telefone"): texto integral de cada áudio, com identificação e referência do original. */
export function phoneDocHtml(key: string, rows: DocRow[]): string {
  const f = phoneForms(key);
  const head = f
    ? `<h1>Sentinela — áudios transcritos do telefone ${esc(f.e164)}</h1><p><b>Telefone do remetente (confirmado):</b> ${esc(formsText(f))}</p>`
    : `<h1>Sentinela — áudios transcritos sem telefone confirmado (${esc(key.replace(/^sem-telefone:/, ""))})</h1><p>O remetente destes áudios ainda não tem telefone confirmado. Quando for identificado, o áudio passa para o documento do telefone.</p>`;
  const items = rows.map((r) => {
    const t = brtStamp(r.message_at);
    const sender = phoneForms(r.sender_e164);
    const lead = phoneForms(r.lead_e164);
    const original = r.status === "stored" && r.drive_file_id
      ? `<a href="https://drive.google.com/file/d/${esc(r.drive_file_id)}/view">arquivo original no Drive</a>`
      : r.backup_file_id ? `cópia histórica validada no Drive, arquivo <a href="https://drive.google.com/file/d/${esc(r.backup_file_id)}/view">${esc(r.backup_file_id)}</a>` : "não disponível";
    return `<h3>${t.day} ${t.clock} (Brasília) — ${esc(safeGroupLabel(r.group_name, r.group_jid))}</h3>` +
      `<p><b>Telefone do remetente:</b> ${sender ? esc(formsText(sender)) : "não confirmado"}${r.sender_is_team ? " (remetente da equipe)" : ""}</p>` +
      (r.sender_name ? `<p><b>Nome no WhatsApp:</b> ${esc(r.sender_name)}</p>` : "") +
      (lead ? `<p><b>Lead vinculado na ficha:</b> ${lead.plain === sender?.plain ? "mesmo telefone do remetente" : `telefone do cadastro ${esc(formsText(lead))}`}</p>` : "") +
      `<p><b>Origem:</b> grupo de WhatsApp monitorado${r.instance_name ? ` · instância ${esc(r.instance_name)}` : ""}</p>` +
      `<p><b>Situação:</b> ${SITUATION[r.transcript_status] ?? esc(r.transcript_status)}${r.duration_seconds ? ` · ${r.duration_seconds} s` : ""}</p>` +
      `<p><b>Transcrição:</b> ${r.transcript ? esc(r.transcript) : "—"}</p>` +
      `<p><b>Original:</b> ${original}${r.size_bytes ? ` · ${r.size_bytes} bytes` : ""} · SHA-256 ${esc(r.sha256)}</p>` +
      `<p><b>ID:</b> ${esc(r.stable_key)}</p>`;
  }).join("<hr>");
  return `<html><body>${head}<p>Horários de Brasília. Transcrição automática do áudio original, conferido pelo SHA-256. ${rows.length} áudio(s).</p>${items || "<p>Nenhum áudio neste documento no momento.</p>"}</body></html>`;
}
