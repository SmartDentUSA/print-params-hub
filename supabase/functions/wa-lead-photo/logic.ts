export const PHOTO_BUCKET = "lead-photos";
export const RECHECK_DAYS = 30;
export const RETRY_AFTER_FAILURE_MINUTES = 60;
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
/** WhatsApps institucionais consultados primeiro; os demais conectados entram depois. */
export const PREFERRED_INSTANCES = ["evo_cel_comercial_5516981596947", "smartdent_marketing", "cs_principal"];

type PhotoRow = { checked_at?: string | null; failed_at?: string | null } | null | undefined;
/** A foto é consultada uma vez e revista a cada 30 dias; depois de uma falha de conexão, só tenta de novo após 1 hora. */
export function shouldCheck(row: PhotoRow, now: Date, force = false): boolean {
  if (force) return true;
  const age = (iso?: string | null) => (iso ? now.getTime() - new Date(iso).getTime() : Infinity);
  if (age(row?.failed_at) < RETRY_AFTER_FAILURE_MINUTES * 60_000) return false;
  return age(row?.checked_at) >= RECHECK_DAYS * 86_400_000;
}
export const MAX_INSTANCES = 6;
/** Ordena as instâncias: institucionais primeiro, com limite de tentativas por consulta. */
export function orderInstances<T extends { evolution_instance_name: string }>(rows: T[]): T[] {
  const rank = (n: string) => { const i = PREFERRED_INSTANCES.indexOf(n); return i < 0 ? PREFERRED_INSTANCES.length : i; };
  return [...rows].sort((a, b) => rank(a.evolution_instance_name) - rank(b.evolution_instance_name)).slice(0, MAX_INSTANCES);
}
/** Só aceita endereço https de imagem devolvido pelo WhatsApp. */
export function photoUrlOf(payload: unknown): string | null {
  const u = (payload as { profilePictureUrl?: unknown } | null)?.profilePictureUrl;
  return typeof u === "string" && /^https:\/\//i.test(u) ? u : null;
}
export const photoExt = (contentType: string | null) => /png/i.test(contentType ?? "") ? "png" : /webp/i.test(contentType ?? "") ? "webp" : "jpg";
