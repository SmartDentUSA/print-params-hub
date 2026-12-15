// Regras puras da participação na comunidade BEYOND DIGITAL (sem rede nem banco).
import { z } from "npm:zod@3";

export const PHOTO_MIME: Record<string, string> = {
  "image/jpeg": "jpg", "image/pjpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/heif": "heif",
};
export const VIDEO_MIME: Record<string, string> = { "video/mp4": "mp4", "video/quicktime": "mov" };

export type Limits = { max_files: number; photo_max_mb: number; video_max_mb: number };
export const CASE_WORKFLOW_STAGES = ["digitalizacao", "planejamento_cad", "preparacao_cam", "manufatura", "limpeza", "pos_cura", "acabamento_caracterizacao"] as const;
export const CASE_WORKFLOW_STAGE_LABELS: Record<string, string> = {
  digitalizacao: "01 Digitalização",
  planejamento_cad: "02 Planejamento e CAD",
  preparacao_cam: "03 Preparação e CAM",
  manufatura: "04 Manufatura",
  limpeza: "05 Limpeza",
  pos_cura: "06 Pós-cura",
  acabamento_caracterizacao: "07 Acabamento e caracterização",
};
export type MediaPurpose = "community" | "case_before" | "case_after";

/** Fotos do caso clínico não podem ser trocadas por vídeo ou misturadas à finalidade geral. */
export function checkMediaPurpose(purpose: MediaPurpose, kind: "photo" | "video"): string | null {
  return purpose !== "community" && kind !== "photo" ? "As fotos do caso clínico devem ser imagens JPG, PNG ou HEIC." : null;
}

/** Confere tipo e tamanho de um arquivo contra os limites aprovados. */
export function checkFile(mime: string, sizeBytes: number, limits: Limits):
  { ok: true; kind: "photo" | "video"; ext: string } | { ok: false; error: string } {
  const photo = PHOTO_MIME[mime]; const video = VIDEO_MIME[mime];
  if (!photo && !video) return { ok: false, error: "Envie fotos JPG, PNG ou HEIC e vídeos MP4 ou MOV." };
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return { ok: false, error: "Arquivo vazio ou inválido." };
  const maxMb = photo ? limits.photo_max_mb : limits.video_max_mb;
  if (sizeBytes > maxMb * 1024 * 1024) {
    return { ok: false, error: `${photo ? "Fotos" : "Vídeos"} podem ter até ${maxMb} MB.` };
  }
  return { ok: true, kind: photo ? "photo" : "video", ext: photo || video };
}

export type LeadLite = { id: string; email: string | null };
export type IdentityMatch = "telefone_e_email" | "telefone" | "email" | "novo";

/**
 * Liga a participação ao cadastro central sem revelar nada ao visitante:
 * telefone e e-mail iguais ao do mesmo cadastro; senão só telefone; senão só e-mail; senão cadastro novo.
 */
export function matchIdentity(byPhone: LeadLite[], byEmailId: string | null, email: string): { leadId: string | null; match: IdentityMatch } {
  const e = email.trim().toLowerCase();
  const both = byPhone.find((l) => (l.email || "").trim().toLowerCase() === e);
  if (both) return { leadId: both.id, match: "telefone_e_email" };
  if (byPhone.length > 0) return { leadId: byPhone[0].id, match: "telefone" };
  if (byEmailId) return { leadId: byEmailId, match: "email" };
  return { leadId: null, match: "novo" };
}

const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").toUpperCase().slice(0, 50) || "PARTICIPANTE";

/** Pasta do participante dentro da pasta da comunidade no Drive do evento. */
export function participantFolderName(name: string, participationId: string, isoDate: string): string {
  return `${isoDate.slice(0, 10)} - ${slug(name)} - ${participationId.slice(0, 8)}`;
}

/** Nome do arquivo decidido pelo servidor (o navegador nunca escolhe o nome final). */
export function mediaFilename(name: string, kind: "photo" | "video", seq: number, ext: string, purpose: MediaPurpose = "community"): string {
  const prefix = purpose === "case_before" ? "CASO_ANTES" : purpose === "case_after" ? "CASO_DEPOIS" : kind === "photo" ? "FOTO" : "VIDEO";
  return `${String(seq).padStart(2, "0")}_${prefix}_${slug(name)}.${ext}`;
}

export const COMMUNITY_FOLDER = "BEYOND DIGITAL - Comunidade";

export type CommunityDirectoryLead = {
  id: string; nome: string | null; prof_display_name: string | null; email: string | null;
  telefone_normalized: string | null; prof_photo_url: string | null; prof_cro: string | null;
  area_atuacao: string | null; especialidade: string | null; prof_updated_at: string | null;
};
export type CommunityDirectoryParticipation = {
  id: string; lead_id: string; participant_name: string; participant_phone: string | null;
  participant_email: string | null; status: string; is_preview: boolean; created_at: string;
};

/** Uma pessoa por cadastro canônico, inclusive quando participou mais de uma vez. */
export function buildProfessionalDirectory(
  members: { lead_id: string; joined_at: string }[],
  leads: CommunityDirectoryLead[],
  participations: CommunityDirectoryParticipation[],
) {
  const leadById = new Map(leads.map((lead) => [lead.id, lead]));
  const memberById = new Map(members.map((member) => [member.lead_id, member]));
  const ids = new Set([...members.map((member) => member.lead_id), ...participations.map((part) => part.lead_id)]);
  return Array.from(ids).flatMap((leadId) => {
    const lead = leadById.get(leadId);
    const own = participations.filter((part) => part.lead_id === leadId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const latest = own[0];
    if (!lead && !latest) return [];
    const real = own.filter((part) => !part.is_preview);
    return [{
      lead_id: leadId,
      name: lead?.prof_display_name || lead?.nome || latest?.participant_name || "Participante",
      email: lead?.email || latest?.participant_email || null,
      phone: lead?.telefone_normalized || latest?.participant_phone || null,
      photo_url: lead?.prof_photo_url || null,
      cro: lead?.prof_cro || null,
      area_atuacao: lead?.area_atuacao || null,
      especialidade: lead?.especialidade || null,
      is_partner: !!lead?.prof_updated_at,
      joined_at: memberById.get(leadId)?.joined_at || own[own.length - 1]?.created_at || null,
      participation_count: real.length,
      approved_count: real.filter((part) => part.status === "aprovada").length,
      preview_count: own.length - real.length,
      last_participation_at: latest?.created_at || null,
      last_status: latest?.status || null,
    }];
  }).sort((a, b) => Number(b.is_partner) - Number(a.is_partner) || a.name.localeCompare(b.name, "pt-BR"));
}

const utm = z.string().trim().max(200).optional().nullable();

export const PublicSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("context"), event: z.string().trim().max(200).optional() }),
  z.object({ action: z.literal("request_code"), event: z.string().max(200).optional(), phone: z.string().trim().min(8).max(30) }),
  z.object({ action: z.literal("verify_code"), event: z.string().max(200).optional(), phone: z.string().trim().min(8).max(30), session_id: z.string().uuid(), code: z.string().regex(/^\d{6}$/) }),
  z.object({
    action: z.literal("participate"),
    event: z.string().trim().max(200).optional(),
    name: z.string().trim().min(3, "Informe seu nome completo").max(120),
    phone: z.string().trim().min(8, "Informe seu WhatsApp").max(30),
    email: z.string().trim().toLowerCase().email("Informe um e-mail válido").max(200),
    instagram: z.string({ required_error: "Informe seu Instagram" }).trim().min(1, "Informe seu Instagram").max(31).regex(/^@?[A-Za-z0-9._]{1,30}$/, "Informe seu usuário do Instagram, como @seuusuario").transform((value) => `@${value.replace(/^@/, "").toLowerCase()}`),
    identity_token: z.string().min(20).max(100),
    identity_session_id: z.string().uuid(),
    area_atuacao: z.string().trim().max(120).optional().default(""),
    especialidade: z.string().trim().max(120).optional().default(""),
    story: z.string().trim().max(4000).optional().default(""),
    case_planning: z.string().trim().max(4000).optional().default(""),
    case_workflow_stage: z.enum(["", ...CASE_WORKFLOW_STAGES]).optional().default(""),
    case_files_planned: z.number().int().min(0).max(2).optional().default(0),
    files_planned: z.number().int().min(0).max(50).default(0),
    consent: z.literal(true, { errorMap: () => ({ message: "A autorização de imagem é necessária para participar" }) }),
    term_version: z.number().int().positive(),
    utm_source: utm, utm_medium: utm, utm_campaign: utm, utm_content: utm, utm_term: utm,
  }),
  z.object({
    action: z.literal("upload_prepare"),
    participation_id: z.string().uuid(), token: z.string().min(20).max(80),
    filename: z.string().trim().min(1).max(300), mime_type: z.string().trim().max(100), size_bytes: z.number().int().positive(),
    purpose: z.enum(["community", "case_before", "case_after"]).optional().default("community"),
  }),
]);

export const AdminSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("admin_events") }),
  z.object({ action: z.literal("admin_overview"), event_id: z.string().uuid() }),
  z.object({ action: z.literal("admin_save_term"), event_id: z.string().uuid(), body: z.string().trim().min(50, "O termo está curto demais").max(8000) }),
  z.object({ action: z.literal("admin_approve_term"), event_id: z.string().uuid(), term_id: z.string().uuid() }),
  z.object({ action: z.literal("admin_publish"), event_id: z.string().uuid(), published: z.boolean() }),
  z.object({ action: z.literal("admin_limits"), event_id: z.string().uuid(), max_files: z.number().int().min(1).max(30), photo_max_mb: z.number().int().min(1).max(50), video_max_mb: z.number().int().min(10).max(500) }),
  z.object({ action: z.literal("admin_curate"), event_id: z.string().uuid(), participation_id: z.string().uuid(), status: z.enum(["recebida", "em_analise", "aprovada", "recusada"]), note: z.string().trim().max(1000).optional() }),
  z.object({ action: z.literal("admin_media"), event_id: z.string().uuid(), media_id: z.string().uuid(), curation: z.enum(["pendente", "aprovada", "recusada"]).optional(), selected: z.boolean().optional() }),
  z.object({ action: z.literal("admin_revoke"), event_id: z.string().uuid(), participation_id: z.string().uuid(), revoked: z.boolean(), reason: z.string().trim().max(500).optional() }),
]);

/** A página só abre ao público com publicação homologada e termo de imagem aprovado. */
export function isOpen(settings: { published: boolean; homologated_at: string | null } | null, approvedTerm: unknown): boolean {
  return !!settings && settings.published === true && !!settings.homologated_at && !!approvedTerm;
}

/** Mídia só pode ser selecionada para divulgação com tudo aprovado e autorização válida. */
export function canSelectMedia(p: { status: string; consent_revoked_at: string | null; is_preview: boolean; term_status: string }, mediaCuration: string): string | null {
  if (p.is_preview) return "Participação de teste não pode ser divulgada.";
  if (p.consent_revoked_at) return "A autorização de imagem foi revogada.";
  if (p.term_status === "rascunho") return "O termo aceito nesta participação ainda não foi aprovado.";
  if (p.status !== "aprovada") return "Aprove a participação antes de selecionar a mídia.";
  if (mediaCuration !== "aprovada") return "Aprove a mídia antes de selecioná-la.";
  return null;
}
