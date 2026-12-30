// Regras puras da guarda de mídias do Sentinela (testadas em logic_test.ts).
// Nada aqui fala com banco, Drive ou WhatsApp: as dependências entram por `Deps`.
export const MEDIA_TYPES = ["image", "video", "audio", "document", "sticker"];
export const MAX_B64_CHARS = 24_000_000; // ~18 MB de arquivo
export const MAX_ATTEMPTS = 5;
export const TRANSCRIBE_MODEL = "openai/gpt-transcribe";
const BACKOFF_MIN = [5, 30, 120, 720];

export type MediaRow = {
  id: string; message_row_id: string; stable_key: string; instance_name: string; group_jid: string | null; group_name: string | null;
  message_id: string; media_type: string; message_at: string; attempts: number;
  drive_file_id?: string | null; sha256_original?: string | null; mime_type?: string | null; extension?: string | null; duration_seconds?: number | null;
};
export type Source = {
  base64: string | null; b64_chars: number | null; declared_sha256: unknown; mimetype: string | null;
  seconds: string | number | null; caption: string | null; file_name: string | null; key: unknown;
};
export type Stored = { id: string; drive_file_id: string; drive_folder_id: string | null; file_name: string | null; sha256_restored: string; restored_verified_at: string | null; size_bytes?: number | null; mime_type?: string | null; extension?: string | null };
export type Transcript = { id?: string; transcript: string | null; transcript_status: string; transcript_language: string | null };
export type Patch = Record<string, unknown>;
export type Deps = {
  source(messageRowId: string): Promise<Source | null>;
  evolution(row: MediaRow, key: unknown): Promise<{ bytes: Uint8Array; mime: string } | null>;
  findStoredByHash(sha: string, exceptId: string): Promise<Stored | null>;
  upload(row: MediaRow, name: string, bytes: Uint8Array, mime: string): Promise<{ fileId: string; folderId: string }>;
  download(fileId: string): Promise<Uint8Array>;
  findTranscriptByHash(sha: string, exceptId: string): Promise<Transcript | null>;
  transcribe(bytes: Uint8Array, mime: string, ext: string): Promise<{ text: string; language?: string | null }>;
  save(id: string, patch: Patch): Promise<void>;
  now(): Date;
};

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function decodeBase64(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64.replace(/\s+/g, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}

/** Hash que o próprio WhatsApp declara para o arquivo (base64 ou lista de bytes) → hexadecimal. */
export function declaredShaHex(v: unknown): string | null {
  let bytes: number[] | null = null;
  if (typeof v === "string" && v.trim()) { const d = decodeBase64(v.trim()); bytes = d ? Array.from(d) : null; }
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const arr = Array.isArray(o.data) ? o.data : Array.isArray(v) ? v : Object.keys(o).sort((a, b) => Number(a) - Number(b)).map((k) => o[k]);
    if (arr.every((n) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 256)) bytes = arr as number[];
  }
  if (!bytes || bytes.length !== 32) return null;
  return bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
}

const cleanMime = (m: string | null | undefined) => String(m ?? "").split(";")[0].trim().toLowerCase();

export function extensionFor(mime: string, kind: string, fileName?: string | null): string {
  const fromName = /\.([a-z0-9]{1,8})$/i.exec(String(fileName ?? ""))?.[1]?.toLowerCase();
  if (kind === "document" && fromName) return fromName;
  const m = mime.toLowerCase();
  const map: [string, string][] = [["ogg", "ogg"], ["mpeg", "mp3"], ["mp4", "mp4"], ["m4a", "m4a"], ["aac", "aac"], ["wav", "wav"], ["webm", "webm"], ["png", "png"], ["webp", "webp"], ["jpeg", "jpg"], ["jpg", "jpg"], ["gif", "gif"], ["pdf", "pdf"], ["quicktime", "mov"], ["3gpp", "3gp"]];
  for (const [k, e] of map) if (m.includes(k)) return m.startsWith("audio/") && e === "mp4" ? "m4a" : e;
  return ({ image: "jpg", video: "mp4", audio: "ogg", sticker: "webp" } as Record<string, string>)[kind] ?? "bin";
}

/** Nome do grupo sem sequências longas de dígitos (telefones) nem caracteres ruins para arquivo. */
export function safeGroupLabel(name: string | null, jid: string | null): string {
  const clean = String(name ?? "").replace(/\d[\d\s().+-]{6,}\d/g, " ").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return clean || `Grupo ${String(jid ?? "").replace(/@.*$/, "").slice(-6) || "direto"}`;
}

/** Data e hora de Brasília (UTC-3, sem horário de verão). */
export function brtStamp(iso: string): { day: string; time: string; month: string; clock: string } {
  const d = new Date(new Date(iso).getTime() - 3 * 3_600_000).toISOString();
  return { day: d.slice(0, 10), month: d.slice(0, 7), time: `${d.slice(11, 13)}h${d.slice(14, 16)}m${d.slice(17, 19)}`, clock: d.slice(11, 19) };
}

const KIND_LABEL: Record<string, string> = { image: "imagem", video: "video", audio: "audio", document: "arquivo", sticker: "figurinha" };

/** Nome legível: data/hora de Brasília, grupo, tipo e final do ID da mensagem. Nunca telefone. */
export function fileName(row: Pick<MediaRow, "message_at" | "group_name" | "group_jid" | "media_type" | "message_id">, ext: string): string {
  const t = brtStamp(row.message_at);
  return `${t.day} ${t.time} BRT | ${safeGroupLabel(row.group_name, row.group_jid)} | ${KIND_LABEL[row.media_type] ?? row.media_type} | ${row.message_id.slice(-10)}.${ext}`;
}

/** A pasta só é restrita se ninguém "com o link" nem um domínio inteiro puder abrir. */
export function folderIsRestricted(perms: Array<{ type?: string }>): boolean {
  return perms.length > 0 && !perms.some((p) => p.type === "anyone" || p.type === "domain");
}

export function classifyTranscript(textIn: string, seconds: number | null): { transcript_status: string; transcript: string | null } {
  const text = String(textIn ?? "").trim();
  if (!text) return { transcript_status: "no_speech", transcript: null };
  const words = text.split(/\s+/).length;
  if (seconds && seconds >= 8 && words / seconds < 0.25) return { transcript_status: "low_confidence", transcript: text };
  return { transcript_status: "done", transcript: text };
}

export async function transcriptFor(row: Pick<MediaRow, "id">, sha: string, bytes: Uint8Array, mime: string, ext: string, seconds: number | null, d: Pick<Deps, "findTranscriptByHash" | "transcribe">): Promise<Patch> {
  const reuse = await d.findTranscriptByHash(sha, row.id);
  if (reuse && ["done", "no_speech", "low_confidence"].includes(reuse.transcript_status)) {
    return { transcript: reuse.transcript, transcript_status: reuse.transcript_status, transcript_language: reuse.transcript_language, transcript_reused_from: reuse.id ?? null, transcript_error: null };
  }
  if (bytes.length < 1024) return { transcript_status: "no_speech", transcript: null, transcript_error: "áudio vazio ou curto demais", transcript_model: null };
  try {
    const out = await d.transcribe(bytes, mime, ext);
    return { ...classifyTranscript(out.text, seconds), transcript_language: out.language ?? "pt", transcript_model: TRANSCRIBE_MODEL, transcript_error: null };
  } catch (e) {
    // Falha nunca vira transcrição vazia "bem-sucedida".
    return { transcript_status: "failed", transcript: null, transcript_error: String((e as Error)?.message ?? e).slice(0, 300) };
  }
}

/** Guarda uma mídia: confere os bytes com o hash do WhatsApp, envia ao Drive, baixa de volta e só então marca como guardada. */
export async function processMedia(row: MediaRow, d: Deps): Promise<Patch> {
  const fail = async (error: string, status: "failed" | "unrecoverable" | "too_large" = "failed", terminal = false): Promise<Patch> => {
    const exhausted = terminal || row.attempts >= MAX_ATTEMPTS;
    const patch: Patch = {
      status, last_error: error.slice(0, 300), locked_at: null,
      next_attempt_at: exhausted ? null : new Date(d.now().getTime() + BACKOFF_MIN[Math.min(Math.max(row.attempts - 1, 0), 3)] * 60_000).toISOString(),
    };
    await d.save(row.id, patch);
    return patch;
  };
  try {
    const src = await d.source(row.message_row_id);
    if (!src) return fail("mensagem de origem não encontrada", "unrecoverable", true);
    const declared = declaredShaHex(src.declared_sha256);
    let mime = cleanMime(src.mimetype);
    let bytes: Uint8Array | null = null;
    let origin = "";
    if (src.base64) {
      const b = decodeBase64(src.base64);
      if (b && declared && (await sha256Hex(b)) === declared) { bytes = b; origin = "conteudo_recebido_conferido"; }
    } else if ((src.b64_chars ?? 0) > MAX_B64_CHARS) {
      return fail("arquivo acima do limite desta rotina", "too_large", true);
    }
    if (!bytes && declared) {
      const evo = await d.evolution(row, src.key).catch(() => null);
      if (evo && (await sha256Hex(evo.bytes)) === declared) { bytes = evo.bytes; origin = "whatsapp_conferido"; mime = mime || cleanMime(evo.mime); }
    }
    if (!bytes && declared) {
      // Sem bytes nesta mensagem, mas o mesmo arquivo (mesmo hash declarado pelo WhatsApp) já foi guardado e restaurado por outra.
      const copy = await d.findStoredByHash(declared, row.id);
      if (copy) {
        const patch: Patch = {
          mime_type: mime || copy.mime_type || null, extension: copy.extension ?? null, size_bytes: copy.size_bytes ?? null, sha256_declared: declared, sha256_original: declared,
          bytes_source: "copia_identica_conferida", caption: src.caption ? String(src.caption).slice(0, 2000) : null,
          drive_file_id: copy.drive_file_id, drive_folder_id: copy.drive_folder_id, file_name: copy.file_name, dedup_of: copy.id,
          sha256_restored: copy.sha256_restored, restored_verified_at: copy.restored_verified_at,
          status: "stored", last_error: null, locked_at: null, next_attempt_at: null, doc_dirty: true,
        };
        if (row.media_type === "audio") {
          const reuse = await d.findTranscriptByHash(declared, row.id);
          Object.assign(patch, reuse && ["done", "no_speech", "low_confidence"].includes(reuse.transcript_status)
            ? { transcript: reuse.transcript, transcript_status: reuse.transcript_status, transcript_language: reuse.transcript_language, transcript_reused_from: reuse.id ?? null }
            : { transcript_status: "pending" }); // a nova tentativa transcreve a partir da cópia do Drive
        }
        await d.save(row.id, patch);
        return patch;
      }
      await d.save(row.id, { sha256_declared: declared });
    }
    if (!bytes) {
      if (!declared) return fail("sem hash de origem para conferir os bytes", "unrecoverable", true);
      if (src.base64) return fail("hash divergente do conteúdo recebido");
      return row.attempts >= 3 ? fail("mídia sem bytes disponíveis", "unrecoverable", true) : fail("mídia sem bytes disponíveis");
    }
    const sha = declared!;
    const seconds = Number(src.seconds);
    const duration = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null;
    const ext = extensionFor(mime, row.media_type, src.file_name);
    const base: Patch = {
      mime_type: mime || null, extension: ext, size_bytes: bytes.length, sha256_declared: declared, sha256_original: sha, bytes_source: origin,
      duration_seconds: duration, caption: src.caption ? String(src.caption).slice(0, 2000) : null,
    };
    let stored: Patch;
    const twin = await d.findStoredByHash(sha, row.id);
    if (twin) {
      stored = { drive_file_id: twin.drive_file_id, drive_folder_id: twin.drive_folder_id, file_name: twin.file_name, dedup_of: twin.id, sha256_restored: twin.sha256_restored, restored_verified_at: twin.restored_verified_at };
    } else {
      const name = fileName(row, ext);
      const up = await d.upload(row, name, bytes, mime || "application/octet-stream");
      const restored = await sha256Hex(await d.download(up.fileId));
      if (restored !== sha) {
        await d.save(row.id, { drive_file_id: up.fileId, drive_folder_id: up.folderId, file_name: name, sha256_restored: restored });
        return fail("arquivo restaurado do Drive difere do original");
      }
      stored = { drive_file_id: up.fileId, drive_folder_id: up.folderId, file_name: name, dedup_of: null, sha256_restored: restored, restored_verified_at: d.now().toISOString() };
    }
    const tr = row.media_type === "audio" ? await transcriptFor(row, sha, bytes, mime || "audio/ogg", ext, duration, d) : { transcript_status: "not_applicable" };
    const patch: Patch = { ...base, ...stored, ...tr, status: "stored", last_error: null, locked_at: null, next_attempt_at: null, doc_dirty: true, phone_doc_dirty: true, timeline_dirty: true };
    await d.save(row.id, patch);
    return patch;
  } catch (e) {
    return fail(String((e as Error)?.message ?? e));
  }
}

/** Nova tentativa de transcrição a partir da cópia do Drive, conferida pelo hash. */
export async function retryTranscript(row: MediaRow, d: Deps): Promise<Patch> {
  let patch: Patch;
  try {
    const bytes = await d.download(String(row.drive_file_id));
    if ((await sha256Hex(bytes)) !== row.sha256_original) patch = { transcript_status: "failed", transcript_error: "cópia do Drive difere do original" };
    else patch = await transcriptFor(row, String(row.sha256_original), bytes, row.mime_type || "audio/ogg", row.extension || "ogg", row.duration_seconds ?? null, d);
  } catch (e) {
    patch = { transcript_status: "failed", transcript_error: String((e as Error)?.message ?? e).slice(0, 300) };
  }
  // Transcrição que chega depois: o Doc e o evento já registrado na ficha precisam ser atualizados.
  patch.doc_dirty = true; patch.phone_doc_dirty = true; patch.timeline_dirty = true;
  await d.save(row.id, patch);
  return patch;
}

// ---------- Timeline do lead ----------
export type TimelineCandidate = {
  id: string; instance_name: string; message_id: string; group_jid: string | null; group_name: string | null; is_group: boolean | null;
  sender_phone: string | null; sender_jid: string | null; sender_name: string | null; lead_id: string | null; canonical_lead_id: string | null; strong_lead?: string | null;
  phone_matches: string[]; lid_match: string | null; sender_is_team?: boolean | null; message_text: string | null; media_type: string; at: string; attempts?: number;
  sentiment?: string | null; intent?: string | null; urgency?: string | null; topics?: string[] | null; product_mentions?: string[] | null;
  competitor_mentions?: string[] | null; pain_points?: string[] | null; buy_signals?: boolean | null;
  media?: { status: string; drive_file_id: string | null; transcript: string | null; transcript_status: string; doc_file_id: string | null; sha256: string | null } | null;
};

/** Só registra quando o vínculo com o lead é comprovado: telefone de um único cadastro ou identificador do WhatsApp do próprio lead. */
export function decideTimeline(c: TimelineCandidate): { action: "log"; leadId: string } | { action: "skip"; reason: string } {
  // Prova completa vinda do banco (áudio): número inteiro do remetente igual ao de um único cadastro, sem outro candidato.
  const strong = c.strong_lead ?? null;
  const lead = c.canonical_lead_id ?? strong;
  if (!lead) return { action: "skip", reason: "lead_inexistente" };
  // Remetente da equipe (ou cadastro de lead com celular de alguém da equipe) nunca vira interação do lead.
  if (c.sender_is_team) return { action: "skip", reason: "remetente_interno" };
  if (strong) {
    if (strong !== lead) return { action: "skip", reason: "vinculo_nao_confirmado" };
  } else if (c.sender_phone) {
    if (c.phone_matches.length > 1) return { action: "skip", reason: "telefone_compartilhado" };
    if (c.phone_matches[0] !== lead) return { action: "skip", reason: "vinculo_nao_confirmado" };
  } else if (!c.lid_match || c.lid_match !== lead) {
    return { action: "skip", reason: "identidade_nao_comprovada" };
  }
  if (!String(c.message_text ?? "").trim() && !MEDIA_TYPES.includes(c.media_type)) return { action: "skip", reason: "sem_conteudo" };
  return { action: "log", leadId: lead };
}

export const timelineDedupe = (c: Pick<TimelineCandidate, "group_jid" | "message_id">, leadId: string) => `sentinela:${c.group_jid ?? "direto"}:${c.message_id}:${leadId}`;

/** O que gravar no controle depois de tentar inserir o evento. O histórico descarta repetições em silêncio (nenhuma linha inserida):
 *  só conta como registrado quando o evento desta mensagem existe de fato; evento de outra captura da mesma mensagem não é "registrado". */
export function timelineOutcome(
  inserted: number, messageRowId: string, existing: Array<{ entity_id: string | null }>, sameMessageRowIds: string[],
): { status: "logged" | "skipped" | "error"; reason: string | null } {
  if (inserted === 1) return { status: "logged", reason: null };
  if (existing.length === 1 && existing[0].entity_id === messageRowId) return { status: "logged", reason: null }; // reexecução da mesma mensagem
  if (existing.length === 1 && existing[0].entity_id && sameMessageRowIds.includes(existing[0].entity_id)) return { status: "skipped", reason: "captura_duplicada" };
  if (existing.length > 1) return { status: "error", reason: "mais de um evento com a mesma chave" };
  return { status: "error", reason: existing.length ? "chave ocupada por evento de outra mensagem" : "inserção descartada sem evento correspondente" };
}

export function timelineEvent(c: TimelineCandidate, leadId: string) {
  const m = c.media ?? null;
  const fileId = m?.status === "stored" ? m.drive_file_id : null;
  return {
    lead_id: leadId,
    event_type: "sentinela_interacao_monitorada",
    event_timestamp: c.at, // data real da mensagem
    source_channel: "sentinela",
    entity_type: "sentinela_message",
    entity_id: c.id,
    entity_name: c.group_name,
    dedupe_hash: timelineDedupe(c, leadId),
    event_data: {
      titulo: "Sentinela – interação monitorada", fonte: c.is_group === false ? "Conversa direta monitorada" : "Grupo de WhatsApp monitorado",
      grupo: c.group_name, group_jid: c.group_jid, instancia: c.instance_name, message_id: c.message_id, sentinela_message_id: c.id,
      remetente: c.sender_name, mensagem: String(c.message_text ?? "").slice(0, 3000) || null, media_type: c.media_type,
      transcricao: m?.transcript ?? null, transcricao_situacao: c.media_type === "audio" ? (m?.transcript_status ?? null) : null,
      midia_situacao: MEDIA_TYPES.includes(c.media_type) ? (m?.status ?? "pendente") : null,
      produtos: c.product_mentions ?? [], objecoes: c.pain_points ?? [], concorrentes: c.competitor_mentions ?? [], temas: c.topics ?? [],
      intencao: c.intent ?? null, sentimento: c.sentiment ?? null, urgencia: c.urgency ?? null, sinal_de_compra: c.buy_signals ?? null,
      drive_file_id: fileId, drive_link: fileId ? `https://drive.google.com/file/d/${fileId}/view` : null,
      drive_doc_link: m?.doc_file_id ? `https://docs.google.com/document/d/${m.doc_file_id}/edit` : null, sha256: m?.sha256 ?? null,
    },
  };
}

// ---------- Conferência das cópias originais no Drive ----------
export type ProofItem = {
  drive_file_id: string; expected_sha256: string; bytes: number | null; kind: "jsonl" | "fragment"; row_ids: string[];
  fragment_offset: number | null; fragment_next: number | null; is_last: boolean | null; scope: string;
};

/** Lê o manifesto mensal (histórico) ou diário e lista cada arquivo com o hash esperado e as mensagens que ele contém. */
// deno-lint-ignore no-explicit-any
export function parseManifest(j: any): ProofItem[] {
  const out: ProofItem[] = [];
  const scope = String(j?.month ?? j?.day_brasilia ?? "");
  for (const f of Array.isArray(j?.files) ? j.files : []) {
    if (Array.isArray(f.message_ids_in_order) && f.drive_file_id && f.sha256) {
      out.push({ drive_file_id: f.drive_file_id, expected_sha256: f.sha256, bytes: f.bytes ?? null, kind: "jsonl", row_ids: f.message_ids_in_order, fragment_offset: null, fragment_next: null, is_last: null, scope });
    } else if (Array.isArray(f.fragments_in_order) && f.message_id) {
      f.fragments_in_order.forEach((p: any, i: number) => {
        if (p?.drive_file_id && p?.sha256) out.push({ drive_file_id: p.drive_file_id, expected_sha256: p.sha256, bytes: p.bytes ?? null, kind: "fragment", row_ids: [f.message_id], fragment_offset: Number(p.start_character), fragment_next: Number(p.next_character), is_last: i === f.fragments_in_order.length - 1, scope });
      });
    } else if (Array.isArray(f.message_ids) && f.id && f.checksum) {
      out.push({ drive_file_id: f.id, expected_sha256: f.checksum, bytes: f.bytes ?? null, kind: "jsonl", row_ids: f.message_ids, fragment_offset: null, fragment_next: null, is_last: null, scope });
    } else if (f.row_id && f.id && f.checksum && f.offset != null) {
      out.push({ drive_file_id: f.id, expected_sha256: f.checksum, bytes: f.bytes ?? null, kind: "fragment", row_ids: [f.row_id], fragment_offset: Number(f.offset), fragment_next: Number(f.next), is_last: f.last === true, scope });
    }
  }
  return out;
}

/** Prova por arquivo: mesmo SHA-256 do manifesto e, nos arquivos de linhas, os mesmos IDs na mesma ordem. */
export async function verifyProof(item: Pick<ProofItem, "expected_sha256" | "kind" | "row_ids">, bytes: Uint8Array): Promise<{ ok: boolean; actual: string; error: string | null }> {
  const actual = await sha256Hex(bytes);
  if (actual !== item.expected_sha256) return { ok: false, actual, error: "hash do arquivo difere do manifesto" };
  if (item.kind === "jsonl") {
    const lines = new TextDecoder().decode(bytes).split("\n").filter((l) => l.trim());
    if (lines.length !== item.row_ids.length) return { ok: false, actual, error: `linhas (${lines.length}) diferentes do manifesto (${item.row_ids.length})` };
    for (let i = 0; i < lines.length; i++) {
      let id: unknown;
      try { id = JSON.parse(lines[i]).id; } catch { return { ok: false, actual, error: `linha ${i + 1} ilegível` }; }
      if (id !== item.row_ids[i]) return { ok: false, actual, error: `ID da linha ${i + 1} difere do manifesto` };
    }
  }
  return { ok: true, actual, error: null };
}
