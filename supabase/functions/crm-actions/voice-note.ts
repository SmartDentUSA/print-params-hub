// Regras da nota por voz do CRM (puras, testadas em voice-note_test.ts).
export const VOICE_NOTE_MAX_SECONDS = 300;
export const VOICE_NOTE_MAX_BYTES = 8 * 1024 * 1024;
/** Tamanho máximo do áudio em base64 aceito no corpo da requisição. */
export const VOICE_NOTE_MAX_BASE64 = Math.ceil(VOICE_NOTE_MAX_BYTES / 3) * 4;
const MIMES = ["audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/wav", "audio/x-m4a", "audio/aac"];

/** Devolve o motivo da recusa, ou null quando o áudio pode virar nota. */
export function voiceNoteProblem(a: { bytes: number; seconds: number; mime: string }): string | null {
  const mime = a.mime.split(";")[0].trim().toLowerCase();
  if (!MIMES.includes(mime)) return "Formato de áudio não aceito. Grave pelo botão do microfone.";
  if (a.bytes < 1000 || a.seconds < 1) return "A gravação ficou curta demais. Grave novamente.";
  if (a.seconds > VOICE_NOTE_MAX_SECONDS) return "A nota por voz pode ter no máximo 5 minutos.";
  if (a.bytes > VOICE_NOTE_MAX_BYTES) return "O áudio ficou grande demais. Grave uma nota mais curta.";
  return null;
}

export function voiceNoteExtension(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return "m4a";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("mpeg")) return "mp3";
  if (m.includes("wav")) return "wav";
  return "webm";
}
