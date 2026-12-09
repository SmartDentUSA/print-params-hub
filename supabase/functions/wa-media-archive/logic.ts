// Regras puras da guarda de mídia do WhatsApp (testadas em logic.test.ts).
export const RETENTION_DAYS = 90;
export const MAX_MEDIA_BYTES = 18 * 1024 * 1024;

type Row = { media_type?: string | null; direction?: string | null; is_group?: boolean | null; remote_jid?: string | null };

/** Guarda áudio recebido ou enviado e imagem recebida; nunca grupos nem listas de transmissão. */
export function shouldArchive(row: Row): boolean {
  const jid = String(row.remote_jid ?? "");
  if (row.is_group || jid.endsWith("@g.us") || jid.includes("broadcast")) return false;
  if (row.media_type === "audio") return true;
  return row.media_type === "image" && row.direction === "inbound";
}

/** O arquivo vence 90 dias depois da data real da mensagem. */
export function expiresAt(messageAt: string): string {
  return new Date(new Date(messageAt).getTime() + RETENTION_DAYS * 86_400_000).toISOString();
}

export function extensionFor(mime: string, kind: string): string {
  const m = mime.toLowerCase();
  if (m.includes("mpeg")) return "mp3";
  if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return "m4a";
  if (m.includes("wav")) return "wav";
  if (m.includes("webm")) return "webm";
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  return kind === "image" ? "jpg" : "ogg";
}
