import { createContext, useContext } from "react";
import { supabase } from "@/integrations/supabase/client";
import { bdAuthenticatedRequest } from "@/lib/beyondDigitalRequest";
import type { CcProductRef } from "@/lib/clinicalCases";

const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/clinical-cases`;
const ANON = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

/** Quando aberto pelo Portal Profissional Parceiro, fornece o token validado do profissional. */
export const CcPortalContext = createContext<string | null>(null);
export const useCcPortalToken = () => useContext(CcPortalContext);

/** Exige sessão da equipe ou token validado do Portal Profissional Parceiro. */
export async function ccCall<T = any>(body: Record<string, unknown>, portalToken?: string | null): Promise<T> {
  if (portalToken) {
    const res = await fetch(FN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: ANON },
      body: JSON.stringify({ ...body, portal_token: portalToken }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) throw new Error(data?.error || `Erro ${res.status}`);
    return data as T;
  }
  return bdAuthenticatedRequest<T>(body, { url: FN_URL, anonKey: ANON, auth: supabase.auth, fetch: (i, init) => fetch(i, init) }, { staffOnly: true });
}

export interface CcProfessional {
  lead_id: string; name: string; photo_url: string | null; cro: string | null; specialty: string | null; area: string | null;
  city: string | null; state: string | null; country: string | null; instagram: string | null; site: string | null;
  mini_cv: string | null; business_id: string | null; origins: string[];
}
export interface CcAuthor extends CcProfessional { role: string; position?: number }
export interface CcMedia {
  id: string; case_id: string; section: string; step_id: string | null; followup_id: string | null; view_type: string; is_primary: boolean;
  position: number; taken_on: string | null; caption: string | null; description: string | null; alt_text: string | null;
  original_filename: string; optimized_filename: string | null; mime_type: string; size_bytes: number; status: string;
  drive_status: string; drive_error: string | null; url: string | null; public_url: string | null;
}
export interface CcStep {
  id: string; title: string; executed_on?: string | null; objective?: string | null; description?: string | null; procedure_done?: string | null;
  responsible?: string | null; products: CcProductRef[]; technical_parameters?: string | null; execution_time?: string | null; notes?: string | null;
}
export interface CcFollowup {
  id: string; case_id: string; evaluated_on: string; condition: string | null; description: string | null;
  aspects: Record<string, { state: string; note?: string }>; events: string[]; events_description: string | null; limitations: string | null;
  next_followup_on: string | null; editorial_status: string;
}
export interface CcBundle {
  case: Record<string, any>; authors: CcAuthor[]; steps: CcStep[]; followups: CcFollowup[]; media: CcMedia[];
  history: { actor_email: string | null; action: string; detail: Record<string, any>; created_at: string }[];
  blockers: string[]; next_statuses: string[]; documented_followup: { last: string | null; label: string };
  products: CcProductRef[]; drive_url: string | null; public_url: string | null; is_admin: boolean;
}
export interface CcListItem {
  id: string; case_code: string; title: string; slug: string | null; specialty: string | null; procedure_name: string | null;
  clinical_status: string; editorial_status: string; dates: Record<string, string | null>; cover_url: string | null;
  authors: { lead_id: string; role: string; name: string; photo_url: string | null }[]; image_count: number; followup_count: number;
  last_evaluation: string | null; documented_followup: string; products: string[]; drive_url: string | null; updated_at: string; origin: string; mode?: string;
}

async function imageSize(file: File): Promise<{ width?: number; height?: number }> {
  try { const bmp = await createImageBitmap(file); const r = { width: bmp.width, height: bmp.height }; bmp.close(); return r; } catch { return {}; }
}

/** Envia o original ao armazenamento restrito e confirma; a cópia para o Drive acontece no servidor. */
export async function ccUpload(file: File, target: { case_id: string; section: string; step_id?: string; followup_id?: string; view_type?: string; is_primary?: boolean }, portalToken?: string | null) {
  const mime = file.type || (/\.heic$/i.test(file.name) ? "image/heic" : /\.heif$/i.test(file.name) ? "image/heif" : "application/octet-stream");
  const prep = await ccCall<{ media_id: string; bucket: string; path: string; token: string }>({ action: "media_prepare", ...target, filename: file.name, mime_type: mime, size_bytes: file.size, ...(await imageSize(file)) }, portalToken);
  const { error } = await supabase.storage.from(prep.bucket).uploadToSignedUrl(prep.path, prep.token, file, { contentType: mime });
  if (error) throw new Error("O envio da imagem falhou. Tente novamente.");
  return ccCall<{ media: CcMedia; drive_ok: boolean; drive_error: string | null }>({ action: "media_confirm", media_id: prep.media_id }, portalToken);
}

/** O arquivo vai ao Panda pelo serviço; a chave Panda nunca chega ao navegador. */
export async function ccUploadVideo(file: File, target: { case_id: string; section: string; step_id?: string }, portalToken?: string | null) {
  const body = new FormData();
  body.set("file", file); body.set("case_id", target.case_id); body.set("section", target.section);
  body.set("video_id", crypto.randomUUID());
  if (target.step_id) body.set("step_id", target.step_id);
  const headers: Record<string, string> = { apikey: ANON };
  if (portalToken) body.set("portal_token", portalToken);
  else {
    let { data } = await supabase.auth.getSession();
    if (!data.session) ({ data } = await supabase.auth.refreshSession());
    if (!data.session) throw new Error("Entre novamente para enviar o vídeo.");
    headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  const res = await fetch(FN_URL, { method: "POST", headers, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || "Não foi possível enviar o vídeo. Tente novamente.");
  return data.video as import("@/lib/clinicalCases").CcVideo;
}
