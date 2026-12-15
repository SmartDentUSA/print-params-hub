/**
 * Comunidade BEYOND DIGITAL: chamadas da página pública e da curadoria, e envio de
 * fotos e vídeos em blocos direto para a pasta do Drive do evento.
 */
import { supabase } from "@/integrations/supabase/client";

const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/beyond-digital`;
const ANON = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

export type BdLimits = { max_files: number; photo_max_mb: number; video_max_mb: number };
export type BdSession = { speaker: string; date: string; start_time: string; end_time: string | null; title: string | null };
export type BdEvent = { id: string; name: string; short_name: string | null; slug: string | null; start_date: string | null; end_date: string | null; location: string | null; company_stand: string | null; sessions: BdSession[] };
export type BdContext = { open: boolean; preview: boolean; event: BdEvent; limits: BdLimits; term: { version: number; body: string; approved: boolean } | null };

const PHOTO_EXT: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", heif: "image/heif" };
const VIDEO_EXT: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime" };
const ACCEPTED = new Set([...Object.values(PHOTO_EXT), "image/pjpeg", ...Object.values(VIDEO_EXT)]);
export const BD_PHOTO_ACCEPT = ".jpg,.jpeg,.png,.heic,.heif,image/jpeg,image/png,image/heic,image/heif";
export const BD_VIDEO_ACCEPT = ".mp4,.mov,video/mp4,video/quicktime";
export const BD_ACCEPT = `${BD_PHOTO_ACCEPT},${BD_VIDEO_ACCEPT}`;

export const BD_CASE_WORKFLOW_STAGES = [
  { value: "digitalizacao", number: "01", label: "Digitalização" },
  { value: "planejamento_cad", number: "02", label: "Planejamento e CAD" },
  { value: "preparacao_cam", number: "03", label: "Preparação e CAM" },
  { value: "manufatura", number: "04", label: "Manufatura" },
  { value: "limpeza", number: "05", label: "Limpeza" },
  { value: "pos_cura", number: "06", label: "Pós-cura" },
  { value: "acabamento_caracterizacao", number: "07", label: "Acabamento e caracterização" },
] as const;

export type BdMediaPurpose = "community" | "case_before" | "case_after";
export const BD_MEDIA_PURPOSE_LABELS: Record<BdMediaPurpose, string> = {
  community: "Foto ou vídeo da participação",
  case_before: "Foto 1 — Como o paciente chegou",
  case_after: "Foto 2 — Como o paciente ficou",
};

/** Tipo do arquivo; alguns celulares não informam o tipo de fotos HEIC, então vale a extensão. */
export function bdMimeType(file: { name: string; type: string }): string {
  if (ACCEPTED.has(file.type)) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return PHOTO_EXT[ext] ?? VIDEO_EXT[ext] ?? file.type;
}

/** Cada seletor aceita apenas sua categoria, sem alterar os limites compartilhados. */
export function bdCheckMediaKind(file: { name: string; type: string }, kind: "photo" | "video"): string | null {
  const mime = bdMimeType(file);
  const allowed = kind === "photo" ? new Set([...Object.values(PHOTO_EXT), "image/pjpeg"]) : new Set(Object.values(VIDEO_EXT));
  return allowed.has(mime) ? null : `${file.name}: ${kind === "photo" ? "escolha apenas fotos JPG, PNG ou HEIC neste campo" : "escolha apenas vídeos MP4 ou MOV neste campo"}.`;
}

/** Mesma regra do servidor: tipos aceitos e tamanho máximo por foto e por vídeo. */
export function bdCheckFile(file: { name: string; type: string; size: number }, limits: BdLimits): string | null {
  const mime = bdMimeType(file);
  const isPhoto = mime.startsWith("image/") && ACCEPTED.has(mime);
  const isVideo = mime.startsWith("video/") && ACCEPTED.has(mime);
  if (!isPhoto && !isVideo) return `${file.name}: envie fotos JPG, PNG ou HEIC e vídeos MP4 ou MOV.`;
  if (file.size <= 0) return `${file.name}: arquivo vazio.`;
  const maxMb = isPhoto ? limits.photo_max_mb : limits.video_max_mb;
  if (file.size > maxMb * 1024 * 1024) return `${file.name}: ${isPhoto ? "fotos" : "vídeos"} podem ter até ${maxMb} MB.`;
  return null;
}

/** Confere a seleção inteira: quantidade e cada arquivo. */
export function bdCheckSelection(files: { name: string; type: string; size: number }[], limits: BdLimits): string | null {
  if (files.length > limits.max_files) return `Envie até ${limits.max_files} arquivos por participação.`;
  for (const f of files) { const err = bdCheckFile(f, limits); if (err) return err; }
  return null;
}

/** Link de divulgação da página, já marcado com a origem (por exemplo, grupos de WhatsApp). */
export function bdShareUrl(eventShortName: string | null, source = "grupos", eventId?: string): string {
  const ev = (eventShortName || "evento").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const q = new URLSearchParams({ utm_source: source, utm_medium: "link", utm_campaign: `${ev}_beyond-digital` });
  if (eventId) q.set("evento", eventId);
  return `https://www.smartdent.com.br/beyond-digital?${q.toString()}`;
}

async function headers(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  return { apikey: ANON, Authorization: `Bearer ${data.session?.access_token ?? ANON}` };
}

export async function bdCall<T = any>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch(FN_URL, { method: "POST", headers: { ...(await headers()), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.ok === false) {
    const err = json?.error;
    throw new Error(typeof err === "string" ? err : "Não foi possível concluir agora. Tente novamente.");
  }
  return json as T;
}

/** Envia um arquivo em blocos, com novas tentativas em falhas temporárias. */
export async function bdUploadFile(
  file: File, participationId: string, token: string, onProgress: (sent: number, total: number) => void,
  purpose: BdMediaPurpose = "community",
): Promise<void> {
  const prepared = await bdCall<{ upload_id: string; chunk_size: number }>({
    action: "upload_prepare", participation_id: participationId, token, filename: file.name, mime_type: bdMimeType(file), size_bytes: file.size, purpose,
  });
  const chunkSize = Math.min(prepared.chunk_size || 4 * 1024 * 1024, 4 * 1024 * 1024);
  let offset = 0;
  while (offset < file.size) {
    const slice = file.slice(offset, Math.min(offset + chunkSize, file.size));
    let result: { done: boolean; received: number } | null = null;
    let lastError = "Falha temporária no envio";
    for (let attempt = 0; attempt < 4 && !result; attempt += 1) {
      try {
        const res = await fetch(`${FN_URL}?action=upload_chunk`, {
          method: "POST",
          headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/octet-stream",
            "x-upload-id": prepared.upload_id, "x-participation-id": participationId, "x-upload-token": token, "x-chunk-start": String(offset) },
          body: slice,
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.ok) result = json;
        else {
          lastError = typeof json?.error === "string" ? json.error : `Falha no envio (${res.status})`;
          if (![408, 429, 500, 502, 503, 504].includes(res.status)) throw new Error(lastError);
        }
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        if (attempt === 3) throw new Error(lastError);
      }
      if (!result) await new Promise((r) => window.setTimeout(r, 1000 * 2 ** attempt));
    }
    if (!result) throw new Error(lastError);
    if (result.done) { onProgress(file.size, file.size); return; }
    offset = result.received ?? offset + slice.size;
    onProgress(offset, file.size);
  }
}
