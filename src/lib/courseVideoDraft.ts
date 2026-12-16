// O envio de vídeo grava o link novo direto no curso. Ao salvar o formulário, um link que o
// usuário não alterou nesta edição fica fora do envio, para não devolver o vídeo antigo.
export const COURSE_VIDEO_FIELDS = ["video_url", "reels_video_url"] as const;

export function withoutUntouchedVideos<T extends Record<string, unknown>>(
  payload: T,
  opened: Record<string, unknown> | null | undefined,
): T {
  if (!opened) return payload;
  const out: Record<string, unknown> = { ...payload };
  for (const k of COURSE_VIDEO_FIELDS) {
    if ((out[k] ?? null) === (opened[k] ?? null)) delete out[k];
  }
  return out as T;
}
