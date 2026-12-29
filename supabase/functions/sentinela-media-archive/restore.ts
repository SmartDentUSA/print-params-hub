// Prova de restauração das mídias antigas a partir das cópias históricas que JÁ estão no Drive (testada em restore_test.ts).
// Nada aqui fala com banco ou Drive. A mídia só conta como restaurável quando os bytes extraídos do arquivo relido
// são exatamente os do registro atual e formam um arquivo válido; URL, miniatura, metadado ou hash só do arquivo não servem.
import { declaredShaHex, sha256Hex } from "./logic.ts";

const Q = 0x22, BS = 0x5c, SL = 0x2f, COLON = 0x3a, SP = 0x20, EQ = 0x3d;
const MARK = [0x62, 0x61, 0x73, 0x65, 0x36, 0x34]; // base64
const B64 = new Int16Array(256).fill(-1);
for (let i = 0; i < 64; i++) B64["ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".charCodeAt(i)] = i;

/** Localiza os campos "base64" de uma linha JSON (também quando o conteúdo vem como texto JSON dentro de texto). */
export function findBase64Fields(line: Uint8Array): Array<{ start: number; end: number }> {
  const hits: Array<{ start: number; end: number }> = [];
  const quote = (i: number) => line[i] === Q ? i + 1 : line[i] === BS && line[i + 1] === Q ? i + 2 : -1;
  for (let i = 1; i + 8 < line.length; i++) {
    if (line[i] !== MARK[0] || line[i - 1] !== Q) continue;
    let k = 1;
    while (k < 6 && line[i + k] === MARK[k]) k++;
    if (k < 6) continue;
    let j = quote(i + 6);
    if (j < 0) continue;
    while (line[j] === SP) j++;
    if (line[j] !== COLON) continue;
    j++;
    while (line[j] === SP) j++;
    const start = quote(j);
    if (start < 0) continue;
    let end = start;
    while (end < line.length && (B64[line[end]] >= 0 || line[end] === EQ || (line[end] === BS && line[end + 1] === SL))) end++;
    if (quote(end) < 0) continue; // valor com caractere estranho: não é um campo de mídia íntegro
    hits.push({ start, end });
    i = end;
  }
  return hits;
}

/** Decodifica base64 no próprio buffer (a saída nunca ultrapassa a leitura). Devolve null se o conteúdo for inválido. */
export function decodeBase64InPlace(buf: Uint8Array, start: number, end: number): Uint8Array | null {
  let w = start, acc = 0, bits = 0, pad = 0, chars = 0;
  for (let r = start; r < end; r++) {
    const c = buf[r];
    if (c === BS) continue; // só aparece como "\/"
    if (c === EQ) { pad++; continue; }
    const v = B64[c];
    if (v < 0 || pad) return null;
    chars++;
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; buf[w++] = (acc >> bits) & 0xff; }
  }
  if (chars % 4 === 1 || pad > 2 || (pad && (chars + pad) % 4 !== 0)) return null;
  return buf.subarray(start, w);
}

/** O arquivo abre como o tipo declarado? Só assinaturas inequívocas; tipo desconhecido não passa. */
export function sniffMedia(b: Uint8Array): string | null {
  const at = (o: number, s: string) => [...s].every((ch, i) => b[o + i] === ch.charCodeAt(0));
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x89 && at(1, "PNG")) return "png";
  if (at(0, "RIFF") && at(8, "WEBP")) return "webp";
  if (at(0, "GIF8")) return "gif";
  if (at(0, "%PDF")) return "pdf";
  if (at(4, "ftyp")) return "mp4";
  if (at(0, "OggS")) return "ogg";
  if (at(0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return "mp3";
  if (at(0, "PK\u0003\u0004")) return "zip";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  return null;
}

export type Extracted =
  | { ok: true; id: string; messageId: string | null; media: Uint8Array; declared: string | null; fileLength: number | null }
  | { ok: false; reason: string };

/** Extrai, de UMA linha da cópia, os bytes completos da mídia e a identificação da mensagem. Altera `line`. */
export function extractMedia(line: Uint8Array, mediaType: string): Extracted {
  const hits = findBase64Fields(line);
  if (hits.length === 0) return { ok: false, reason: "cópia sem os bytes da mídia" };
  if (hits.length > 1) return { ok: false, reason: "mais de um conteúdo de mídia na cópia (inconclusivo)" };
  const { start, end } = hits[0];
  if (end === start) return { ok: false, reason: "cópia sem os bytes da mídia" };
  const rest = new Uint8Array(start + (line.length - end));
  rest.set(line.subarray(0, start)); rest.set(line.subarray(end), start);
  // deno-lint-ignore no-explicit-any
  let obj: any, p: any;
  try {
    obj = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rest));
    p = obj?.raw_payload;
    if (typeof p === "string") p = JSON.parse(p);
  } catch { return { ok: false, reason: "linha da cópia ilegível" }; }
  if (typeof obj?.id !== "string" || !p || typeof p !== "object") return { ok: false, reason: "linha da cópia sem identificação" };
  if (!(p.message?.base64 === "" || (p.base64 === "" && p.message?.base64 === undefined))) return { ok: false, reason: "conteúdo de mídia fora do lugar esperado" };
  const media = decodeBase64InPlace(line, start, end);
  if (!media || media.length === 0) return { ok: false, reason: "bytes da mídia não decodificam" };
  const node = p.message?.[`${mediaType}Message`] ?? p.message?.documentWithCaptionMessage?.message?.documentMessage;
  const len = Number(node?.fileLength?.low ?? node?.fileLength);
  return { ok: true, id: obj.id, messageId: typeof p.key?.id === "string" ? p.key.id : null, media, declared: declaredShaHex(node?.fileSha256), fileLength: Number.isFinite(len) && len > 0 ? len : null };
}

export type Current = { id: string; message_id: string | null; db_sha256: string | null; db_bytes: number | null };
export type Verdict = { ok: boolean; reason: string | null; media_sha256: string | null; media_bytes: number | null; declared_match: boolean; opened_as: string | null };

/** Decide se a cópia prova a mídia de uma mensagem. `expectedSha` = bytes do registro atual (ou o hash já provado, na reconferência). */
export async function judgeRestore(ex: Extracted, rowId: string, messageId: string | null, expectedSha: string | null): Promise<Verdict> {
  const no = (reason: string, v: Partial<Verdict> = {}): Verdict => ({ ok: false, reason, media_sha256: null, media_bytes: null, declared_match: false, opened_as: null, ...v });
  if (!ex.ok) return no(ex.reason);
  if (ex.id !== rowId) return no("linha da cópia pertence a outra mensagem");
  if (messageId && ex.messageId && ex.messageId !== messageId) return no("identificador do WhatsApp difere da cópia");
  const sha = await sha256Hex(ex.media);
  const opened = sniffMedia(ex.media);
  const base = { media_sha256: sha, media_bytes: ex.media.length, declared_match: !!ex.declared && ex.declared === sha, opened_as: opened };
  if (!expectedSha) return no("registro atual sem os bytes da mídia para comparar", base);
  if (sha !== expectedSha) return no("mídia da cópia difere do registro atual", base);
  // Arquivo completo: o hash que o WhatsApp declarou para o original, ou assinatura válida com o tamanho declarado.
  if (!(base.declared_match || (opened && ex.fileLength === ex.media.length))) return no("não foi possível comprovar que o arquivo está completo", base);
  return { ok: true, reason: null, ...base };
}

export type Part = { drive_file_id: string; expected_sha256: string; fragment_offset: number | null; fragment_next: number | null; is_last: boolean | null };

/** Fragmentos de uma mensagem grande: só servem completos, em ordem e sem buracos. Devolve a ordem de leitura ou o motivo. */
export function orderParts(parts: Part[]): { ok: true; parts: Part[] } | { ok: false; reason: string } {
  const s = [...parts].sort((a, b) => Number(a.fragment_offset) - Number(b.fragment_offset));
  if (!s.length || s[0].fragment_offset !== 0) return { ok: false, reason: "fragmentos incompletos (falta o início)" };
  for (let i = 0; i < s.length; i++) {
    const last = i === s.length - 1;
    if (last ? s[i].is_last !== true : (s[i].is_last === true || s[i].fragment_next !== s[i + 1].fragment_offset)) return { ok: false, reason: "fragmentos incompletos ou fora de sequência" };
  }
  return { ok: true, parts: s };
}

/** Linhas não vazias de um arquivo de linhas, sem copiar o conteúdo. */
export function splitLines(bytes: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let s = 0;
  for (let i = 0; i <= bytes.length; i++) {
    if (i === bytes.length || bytes[i] === 0x0a) {
      const l = bytes.subarray(s, i);
      if (l.some((c) => c !== SP && c !== 0x0d && c !== 0x09)) out.push(l);
      s = i + 1;
    }
  }
  return out;
}

/** Pasta nova de mídias: só o dono enxerga (nenhum link, domínio, grupo ou convidado). */
export function folderIsPrivate(perms: Array<{ type?: string; role?: string }>): boolean {
  return perms.length > 0 && perms.every((p) => p.type === "user" && p.role === "owner");
}
