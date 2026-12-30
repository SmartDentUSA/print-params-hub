// Áudios do Sentinela: transcrição a partir das cópias históricas JÁ comprovadas no Drive e Docs pesquisáveis por telefone
// (testado em audio_test.ts). Nada aqui fala com banco, Drive ou serviço de transcrição: tudo entra por `AudioDeps`.
// O áudio só é transcrito quando os bytes extraídos da cópia relida têm exatamente o hash já provado para a mensagem;
// o registro do banco nunca é reidratado e a mídia antiga não é reenviada a lugar nenhum.
import { brtStamp, declaredShaHex, extensionFor, fileName, type MediaRow, type Patch, safeGroupLabel, sha256Hex, type Source, type Transcript, transcriptFor } from "./logic.ts";
import { extractMedia, folderIsPrivate, judgeRestore, splitLines } from "./restore.ts";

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
const SERVICE_ERROR = /\b500\b|internal server error/i;
/** Pedidos simultâneos ao serviço de transcrição dentro de uma rodada (um único executor). */
export const TRANSCRIBE_POOL = 3;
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
  // 1) Confere cada áudio contra o hash provado, um a um (sem chamar o serviço).
  type Ready = { t: AudioTarget; audio: Uint8Array; sha: string; mime: string; ext: string; duration: number | null; base: Patch };
  const ready: Ready[] = [];
  for (const t of job.targets) {
    if (problem) { await unavailable(t, problem); continue; }
    const i = job.file.row_ids.indexOf(t.message_row_id);
    const ex = i >= 0 ? extractMedia(lines[i], "audio") : { ok: false as const, reason: "mensagem ausente no arquivo" };
    const verdict = await judgeRestore(ex, t.message_row_id, t.message_id, t.expected_sha256);
    if (!verdict.ok || !ex.ok) { await unavailable(t, verdict.reason ?? "cópia não comprova o áudio"); continue; }
    const audio = ex.media.slice(); // cópia exata e independente do arquivo grande
    const sha = verdict.media_sha256!;
    const mime = String(t.mimetype ?? "").split(";")[0].trim().toLowerCase() || "audio/ogg";
    const ext = extensionFor(mime, "audio");
    const sec = Number(t.seconds);
    const duration = Number.isFinite(sec) && sec > 0 ? Math.round(sec) : null;
    ready.push({ t, audio, sha, mime, ext, duration, base: {
      status: "backup_verified", bytes_source: "copia_historica_drive", backup_file_id: job.file.drive_file_id, sha256_original: sha, sha256_restored: sha,
      restored_verified_at: d.now().toISOString(), size_bytes: audio.length, mime_type: mime, extension: ext, duration_seconds: duration, last_error: null,
    } });
  }
  // 2) Transcreve em grupos pequenos (no máximo TRANSCRIBE_POOL pedidos ao mesmo tempo). Áudio repetido no mesmo arquivo espera o primeiro
  //    e reaproveita a transcrição pelo hash, sem novo pedido ao serviço.
  const seen = new Set<string>();
  const firsts: Ready[] = [], repeats: Ready[] = [];
  for (const r of ready) (seen.has(r.sha) ? repeats : firsts).push(r), seen.add(r.sha);
  const groups: Ready[][] = [];
  for (let n = 0; n < firsts.length; n += TRANSCRIBE_POOL) groups.push(firsts.slice(n, n + TRANSCRIBE_POOL));
  for (const r of repeats) groups.push([r]);
  for (let g = 0; g < groups.length; g++) {
    const rest = () => groups.slice(g + 1).flat().map((x) => x.t.id);
    if (d.now().getTime() > deadline) { await d.release([...groups[g].map((x) => x.t.id), ...rest()]); return { counts, stop: "tempo da rodada" }; }
    const results = await Promise.all(groups[g].map((r) => transcriptFor({ id: r.t.id }, r.sha, r.audio, r.mime, r.ext, r.duration, d)));
    const back: string[] = [];
    let pause: string | undefined;
    for (let k = 0; k < groups[g].length; k++) {
      const r = groups[g][k], tr = results[k];
      if (tr.transcript_status === "failed") {
        const err = String(tr.transcript_error ?? "");
        const billing = SERVICE_BILLING.test(err);
        if (billing || SERVICE_BUSY.test(err)) {
          // O áudio está íntegro; quem falhou foi o serviço. Guarda a validação e devolve a tentativa.
          await d.save(r.t.id, r.base);
          back.push(r.t.id);
          if (billing) pause = "serviço de transcrição recusou por saldo ou cobrança";
          continue;
        }
      }
      await d.save(r.t.id, { ...r.base, ...tr, ...(tr.transcript_status === "failed" ? {} : { transcript_next_at: null }), phone_doc_dirty: true, timeline_dirty: true });
      bump(`transcricao_${tr.transcript_status}`);
    }
    if (back.length) { await d.release([...back, ...rest()], pause); return { counts, stop: pause ?? "serviço de transcrição ocupado" }; }
    // Erro interno do serviço (500): a tentativa deste áudio fica contada (espera crescente, no máximo 5), mas a rodada para aqui
    // para não insistir durante uma instabilidade; os que ainda não foram pedidos voltam para a fila sem gastar tentativa.
    if (results.some((tr) => tr.transcript_status === "failed" && SERVICE_ERROR.test(String(tr.transcript_error ?? "")))) {
      const left = rest();
      if (left.length) await d.release(left);
      return { counts, stop: "serviço de transcrição com erro interno" };
    }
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

// ---------- Gravação em Doc que já existe ----------
export type DocMeta = { mimeType: string | null; parents: string[]; trashed: boolean; ownedByMe: boolean; owners: number };

/** Motivo para NÃO gravar num Doc (novo ou já existente): precisa estar acessível, ser Google Docs, fora da lixeira, do dono da conta
 *  (e só dele), dentro da subpasta privada e sem nenhum outro acesso. Devolve null quando é seguro gravar. Nunca altera permissão. */
export function docWriteBlock(meta: DocMeta | null, perms: Array<{ type?: string; role?: string }> | null, folderId: string): string | null {
  if (!meta || !perms) return "documento inacessível";
  if (meta.trashed) return "documento na lixeira";
  if (meta.mimeType !== "application/vnd.google-apps.document") return "arquivo não é um Google Docs";
  if (!meta.ownedByMe || meta.owners !== 1) return "dono do documento diverge";
  if (meta.parents.length !== 1 || meta.parents[0] !== folderId) return "documento fora da pasta privada";
  if (!folderIsPrivate(perms)) return "documento com acesso além do dono";
  return null;
}

// ---------- Doc novo: nasce vazio e com nome neutro; só recebe nome e texto depois de conferido ----------
export const NEUTRAL_DOC_NAME = "Sentinela | documento em preparo";
export type NewDocDeps = {
  /** Cria o Doc vazio, com nome neutro, na subpasta privada. */
  createEmpty(name: string): Promise<string>;
  /** Motivo para não gravar no Doc (docWriteBlock) ou null. */
  block(docId: string): Promise<string | null>;
  /** A subpasta continua só do dono? */
  folderPrivate(): Promise<boolean>;
  write(docId: string, name: string, html: string): Promise<void>;
  /** Guarda (ou esquece, com null) o Doc vazio ainda sem texto, para ser reaproveitado na rodada seguinte. */
  remember(docId: string | null): Promise<void>;
};

/** Nenhum nome com telefone e nenhum texto chegam ao Drive antes de o Doc vazio provar dono, pasta e acessos. Depois de escrito, é conferido de novo.
 *  Nunca altera permissão, move ou apaga: se algo divergir, devolve o motivo e nada mais é gravado. */
export async function writeNewDoc(name: string, html: string, pending: string | null, d: NewDocDeps): Promise<{ docId: string; block: string | null; created: boolean; written: boolean }> {
  let docId = pending, created = false;
  if (!docId) { docId = await d.createEmpty(NEUTRAL_DOC_NAME); created = true; await d.remember(docId); }
  if (!(await d.folderPrivate())) return { docId, block: "subpasta sem garantia de privacidade", created, written: false };
  const before = await d.block(docId);
  if (before) {
    // Doc vazio reaproveitado que sumiu ou foi para a lixeira: é esquecido (continua vazio e sem dados); a próxima rodada cria outro.
    if (!created && (before === "documento inacessível" || before === "documento na lixeira")) await d.remember(null);
    return { docId, block: before, created, written: false };
  }
  await d.write(docId, name, html);
  await d.remember(null);
  return { docId, block: await d.block(docId), created, written: true };
}

// ---------- Índice privado: mês → telefone → documento ----------
export const INDEX_DOC_NAME = "Sentinela | Índice das transcrições de áudio por mês e telefone";
export type IndexRow = { month: string; key: string; doc: string; n: number; first_at: string; last_at: string; synced_at: string | null };
export const indexSignature = (rows: IndexRow[]) => `${rows.length}:${rows.reduce((s, r) => s + Number(r.n), 0)}:${rows.reduce((m, r) => (r.synced_at && r.synced_at > m ? r.synced_at : m), "")}`;

export function indexDocHtml(rows: IndexRow[]): string {
  const months = [...new Set(rows.map((r) => r.month))].sort().reverse();
  const body = months.map((mo) => {
    const items = rows.filter((r) => r.month === mo).sort((a, b) => a.key.localeCompare(b.key)).map((r) => {
      const f = phoneForms(r.key);
      const label = f ? `${esc(f.e164)} · ${esc(f.plain)}${f.national ? ` · ${esc(f.national)}` : ""}` : "sem telefone confirmado";
      const a = brtStamp(r.first_at), b = brtStamp(r.last_at);
      return `<p>${label} — ${r.n} áudio(s), ${a.day}${b.day !== a.day ? ` a ${b.day}` : ""} — <a href="https://docs.google.com/document/d/${esc(r.doc)}/edit">${esc(phoneDocName(r.key))}</a></p>`;
    }).join("");
    return `<h2>${esc(mo)}</h2>${items}`;
  }).join("");
  return `<html><body><h1>Sentinela — índice das transcrições de áudio</h1>` +
    `<p>Um documento por telefone do remetente. Para achar um contato, pesquise no Drive o número completo, só com dígitos (país + DDD + número), ou com o sinal de mais na frente. Cada documento traz data e hora de Brasília, grupo, captura, referência do áudio original e o texto integral.</p>` +
    `<p>${rows.length} entrada(s) em ${months.length} mês(es).</p>${body || "<p>Nenhuma transcrição gravada ainda.</p>"}</body></html>`;
}

// ---------- Áudio sem bytes em nenhuma cópia: consulta ao provedor pelo identificador da mensagem ----------
export type RecoverRow = Pick<MediaRow, "id" | "message_row_id" | "instance_name" | "group_jid" | "group_name" | "message_id" | "media_type" | "message_at"> & { recovery_attempts?: number | null };
export type RecoverDeps = {
  source(messageRowId: string): Promise<Source | null>;
  /** Pede a mídia ao provedor já usado pelo projeto, só pelo identificador da mensagem. Não envia mensagem nem abre endereço da mensagem. */
  provider(row: RecoverRow, key: unknown): Promise<{ bytes: Uint8Array | null; mime: string; note: string }>;
  upload(row: RecoverRow, name: string, bytes: Uint8Array, mime: string): Promise<{ fileId: string; folderId: string }>;
  download(fileId: string): Promise<Uint8Array>;
  findTranscriptByHash(sha: string, exceptId: string): Promise<Transcript | null>;
  transcribe(bytes: Uint8Array, mime: string, ext: string): Promise<{ text: string; language?: string | null }>;
  save(id: string, patch: Patch): Promise<void>;
  now(): Date;
};

/** Só aceita bytes cujo SHA-256 seja idêntico ao declarado pelo WhatsApp na mensagem; qualquer outra resposta é descartada e a causa fica registrada. */
export async function recoverFromProvider(row: RecoverRow, d: RecoverDeps): Promise<{ recovered: boolean; cause: string }> {
  const stamp = { recovery_checked_at: d.now().toISOString(), recovery_attempts: Number(row.recovery_attempts ?? 0) + 1 };
  const keep = async (cause: string) => { await d.save(row.id, { ...stamp, recovery_note: cause.slice(0, 300) }); return { recovered: false, cause }; };
  let src: Source | null;
  try { src = await d.source(row.message_row_id); } catch (e) { return keep(`origem ilegível: ${String((e as Error)?.message ?? e)}`); }
  const declared = declaredShaHex(src?.declared_sha256);
  if (!src || !declared) return keep("mensagem sem hash declarado: bytes recuperados não poderiam ser conferidos");
  if (!src.key) return keep("mensagem sem identificador para consultar o provedor");
  let got: { bytes: Uint8Array | null; mime: string; note: string };
  try { got = await d.provider(row, src.key); } catch (e) { return keep(`provedor inacessível: ${String((e as Error)?.message ?? e)}`); }
  if (!got.bytes) return keep(`provedor não devolveu a mídia pelo identificador da mensagem (${got.note})`);
  if ((await sha256Hex(got.bytes)) !== declared) return keep("provedor devolveu bytes com hash diferente do declarado; descartados");
  const mime = String(src.mimetype ?? got.mime ?? "").split(";")[0].trim().toLowerCase() || "audio/ogg";
  const ext = extensionFor(mime, row.media_type);
  const name = fileName(row, ext);
  try {
    const up = await d.upload(row, name, got.bytes, mime);
    const restored = await sha256Hex(await d.download(up.fileId));
    if (restored !== declared) return keep("bytes idênticos recebidos, mas o arquivo guardado difere ao ser relido; nada dado como guardado");
    const sec = Number(src.seconds);
    const duration = Number.isFinite(sec) && sec > 0 ? Math.round(sec) : null;
    const tr = row.media_type === "audio" ? await transcriptFor({ id: row.id }, declared, got.bytes, mime, ext, duration, d) : { transcript_status: "not_applicable" };
    await d.save(row.id, {
      ...stamp, recovery_note: "recuperado do provedor com hash idêntico ao declarado", status: "stored", bytes_source: "whatsapp_conferido", mime_type: mime, extension: ext,
      size_bytes: got.bytes.length, sha256_declared: declared, sha256_original: declared, sha256_restored: restored, restored_verified_at: d.now().toISOString(),
      drive_file_id: up.fileId, drive_folder_id: up.folderId, file_name: name, duration_seconds: duration, last_error: null, ...tr, doc_dirty: true, phone_doc_dirty: true, timeline_dirty: true,
    });
    return { recovered: true, cause: "recuperado do provedor com hash idêntico ao declarado" };
  } catch (e) { return keep(`bytes idênticos recebidos, mas a guarda falhou: ${String((e as Error)?.message ?? e)}`); }
}
