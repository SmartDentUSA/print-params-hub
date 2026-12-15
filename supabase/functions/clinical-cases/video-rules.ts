export const CC_VIDEO_MAX_BYTES = 200 * 1024 * 1024;
export function validateVideoFile(size: number, mime: string): string | null {
  if (!size || size > CC_VIDEO_MAX_BYTES) return "Envie um vídeo de até 200 MB.";
  if (!["video/mp4", "video/quicktime", "video/webm"].includes(mime)) return "Envie vídeo em MP4, MOV ou WebM.";
  return null;
}
export function professionalVideoFolder(name: string, id: string): string {
  return `${name.trim() || "Profissional"} — ${id}`.slice(0, 255);
}
