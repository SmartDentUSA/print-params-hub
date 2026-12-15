// Casos clínicos: cadastro, fotografias, acompanhamentos, pastas do Drive e publicação na
// Base de Conhecimento (categoria D). Tudo exige sessão da equipe interna; aprovar, publicar
// e despublicar exigem administrador. As tabelas clinical_* só são acessadas por aqui.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { driveEnsureFolder, driveRename, driveUploadFile, getDriveAccessToken } from "../_shared/drive.ts";
import {
  CC_VIDEO_SECTIONS, ccVideoEmbed,
  CC_AUTHOR_ROLES, CC_CATEGORY_ID, CC_CLINICAL_STATUS, CC_DRIVE_ROOT_ID, CC_EDITORIAL_STATUS, CC_FOLDER_BEYOND, CC_FOLDER_CASES, CC_SECTIONS,
  CC_VIEW_TYPES, ccCanTransition, ccCaseFolder, ccConsolidateProducts, ccDatePrecision, ccDocumentedFollowup, ccElapsed, ccFollowupFolder,
  ccMetaDescription, ccNextStatuses, ccOptimizedFilename, ccProfessionalFolder, ccPublishBlockers, ccReferenceDate, ccSlug, ccStepFolder,
  type CcEditorialStatus,
} from "../_shared/clinical-cases.ts";
import { buildArticleHtml } from "./article.ts";
import { sendCaseVideo, validateVideoFile } from "./panda.ts";
import { getPandaVideo } from "../_shared/pandavideo-testimonials.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const BUCKET = "clinical-cases";          // privado: originais e documentos de autorização
const PUBLIC_BUCKET = "knowledge-images"; // público: só imagens de casos publicados e autorizados
const MAX_BYTES = 30 * 1024 * 1024;
const IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

const db = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) => json({ ok: false, error, ...extra }, status);
const now = () => new Date().toISOString();

type Who = { id: string; email: string | null; admin: boolean; portalLeadId: string | null };
async function staffOf(req: Request): Promise<Who | "anon" | "forbidden"> {
  const header = req.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || token === ANON_KEY) return "anon";
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return "anon";
  const { data: staff } = await db.rpc("fn_is_internal_staff", { _user_id: data.user.id });
  if (staff !== true) return "forbidden";
  const { data: roles } = await db.from("user_roles").select("role").eq("user_id", data.user.id).eq("role", "admin").limit(1);
  return { id: data.user.id, email: data.user.email ?? null, admin: (roles ?? []).length > 0, portalLeadId: null };
}

/** Resolve sessão ou link do Portal Profissional Parceiro (mesmas tabelas do professional-course-portal). */
async function portalOf(rawToken: unknown): Promise<Who | null> {
  if (typeof rawToken !== "string") return null;
  const token = rawToken.trim();
  if (token.length < 12 || token.length > 128) return null;
  let leadId: string | null = null;
  const { data: link } = await db.from("professional_portal_tokens").select("lead_id, expires_at, revoked_at").eq("token", token).maybeSingle();
  if (link && !link.revoked_at && (!link.expires_at || new Date(link.expires_at).getTime() >= Date.now())) {
    leadId = link.lead_id;
  } else if (token.length === 64) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const hash = Array.from(new Uint8Array(buf)).map((x) => x.toString(16).padStart(2, "0")).join("");
    const { data: sess } = await db.from("kol_access_sessions").select("lead_id, expires_at, revoked_at, verified_at").eq("token_hash", hash).maybeSingle();
    if (sess && !sess.revoked_at && sess.verified_at && (!sess.expires_at || new Date(sess.expires_at).getTime() >= Date.now())) leadId = sess.lead_id;
  }
  if (!leadId) return null;
  const { data: lead } = await db.from("lia_attendances").select("id, email").eq("id", leadId).is("merged_into", null).maybeSingle();
  if (!lead) return null;
  return { id: lead.id, email: lead.email ?? "portal-profissional", admin: false, portalLeadId: lead.id };
}

async function canAccessCase(caseId: string, who: Who): Promise<boolean> {
  if (!who.portalLeadId) return true;
  const { data } = await db.from("clinical_case_authors").select("case_id").eq("case_id", caseId).eq("lead_id", who.portalLeadId).limit(1).maybeSingle();
  return !!data;
}

/* ───────────── Validação ───────────── */

const partial = z.string().trim().max(10).nullable().optional().refine((v) => !v || ccDatePrecision(v) !== null, "Data inválida: use dia/mês/ano, mês/ano ou somente o ano.");
const text = (max = 6000) => z.string().trim().max(max).nullable().optional();
const uuid = z.string().uuid();
const record = z.record(z.string().max(60), z.union([z.string().max(8000), z.boolean(), z.number(), z.array(z.string().max(200)).max(40), z.null()]));
const product = z.object({ id: z.string().max(80).nullable().optional(), name: z.string().trim().min(1).max(200), brand: text(120), category: text(120), external: z.boolean().optional(), image_url: text(600), url: text(600) });
const stepSchema = z.object({
  id: uuid.optional(), title: z.string().trim().max(200).default(""), executed_on: partial, objective: text(), description: text(),
  procedure_done: text(), responsible: text(200), products: z.array(product).max(40).default([]), technical_parameters: text(), execution_time: text(120), notes: text(),
});
const videoSchema = z.object({
  panda_id: uuid.optional(), panda_folder_id: uuid.optional(), panda_status: text(30), original_filename: text(240),
  id: uuid, url: z.string().trim().max(600).refine((v) => v === "" || ccVideoEmbed(v) !== null, "Endereço de vídeo inválido: use um link https (YouTube, Vimeo, Panda ou Instagram)."),
  title: text(200), description: text(1200), section: z.enum(CC_VIDEO_SECTIONS), step_id: uuid.nullable().optional(),
});
const casePatch = z.object({
  mode: z.enum(["rapido", "completo", "step"]).optional(), title: z.string().trim().max(200).optional(), specialty: text(120),
  complementary_specialties: z.array(z.string().max(120)).max(12).optional(), clinical_application: text(300), procedure_name: text(300),
  region: text(200), teeth: text(200), arch: text(60), patient_age_range: text(60), sessions: z.number().int().min(0).max(500).nullable().optional(),
  clinical_status: z.enum(Object.keys(CC_CLINICAL_STATUS) as [string, ...string[]]).optional(), event_id: uuid.nullable().optional(),
  language: z.enum(["pt", "en", "es"]).optional(),
  dates: z.object({ avaliacao: partial, inicio: partial, execucao: partial, instalacao: partial, conclusao: partial, resultado_imediato: partial, proximo_acompanhamento: partial }).optional(),
  initial: record.optional(), planning: record.optional(), result: record.optional(), conclusion: record.optional(),
  authorizations: z.record(z.string().max(40), z.boolean()).optional(),
  seo: z.object({ seo_title: text(120), slug: text(100), meta_description: text(320), summary: text(600), tags: z.array(z.string().max(60)).max(20).optional(), og_title: text(120), og_description: text(320) }).optional(),
  faqs: z.array(z.object({ question: z.string().trim().min(1).max(300), answer: z.string().trim().min(1).max(2000) })).max(20).optional(),
  videos: z.array(videoSchema).max(60).optional(),
});
const authorSchema = z.object({ lead_id: uuid, role: z.enum(Object.keys(CC_AUTHOR_ROLES) as [string, ...string[]]) });
const section = z.enum(["inicial", "planejamento", "etapa", "resultado", "acompanhamento", "capa", "derivado", "autorizacao"]);

const Schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("professionals_search"), q: z.string().trim().max(120).default(""), group: z.enum(["todos", "kol", "profissional", "beyond"]).default("todos") }),
  z.object({ action: z.literal("professional_get"), lead_id: uuid }),
  z.object({ action: z.literal("professional_folders"), lead_id: uuid }),
  z.object({ action: z.literal("list"), lead_id: uuid.optional(), q: z.string().trim().max(120).optional() }),
  z.object({ action: z.literal("get"), id: uuid }),
  z.object({ action: z.literal("video_refresh"), id: uuid, video_id: uuid }),
  z.object({ action: z.literal("save"), id: uuid.optional(), origin: z.enum(["conteudos", "ficha_profissional", "ficha_kol", "beyond_digital"]).optional(), patch: casePatch, authors: z.array(authorSchema).max(12).optional(), steps: z.array(stepSchema).max(40).optional() }),
  z.object({ action: z.literal("delete_draft"), id: uuid }),
  z.object({
    action: z.literal("followup_save"), case_id: uuid, id: uuid.optional(),
    evaluated_on: z.string().trim().refine((v) => ccDatePrecision(v) !== null, "Informe a data do acompanhamento."),
    condition: z.enum(["sem_alteracao", "alteracao", "intervencao"]).nullable().optional(), description: text(),
    aspects: z.record(z.string().max(60), z.object({ state: z.enum(["nao_avaliado", "nao_aplicavel", "sem_alteracao", "alteracao", "intervencao"]), note: z.string().max(600).optional() })).optional(),
    events: z.array(z.enum(["manutencao", "reparo", "substituicao", "nova_intervencao", "intercorrencia"])).max(5).optional(),
    events_description: text(), limitations: text(), next_followup_on: partial, submit: z.boolean().optional(),
  }),
  z.object({ action: z.literal("followup_status"), id: uuid, status: z.enum(["rascunho", "submetido", "publicado"]) }),
  z.object({ action: z.literal("followup_delete"), id: uuid }),
  z.object({
    action: z.literal("media_prepare"), case_id: uuid, section, step_id: uuid.optional(), followup_id: uuid.optional(),
    filename: z.string().trim().min(1).max(240), mime_type: z.string().trim().max(120), size_bytes: z.number().int().positive().max(MAX_BYTES, "Arquivo acima de 30 MB."),
    view_type: z.enum(Object.keys(CC_VIEW_TYPES) as [string, ...string[]]).default("outra"), is_primary: z.boolean().default(false),
    width: z.number().int().positive().max(40000).optional(), height: z.number().int().positive().max(40000).optional(),
  }),
  z.object({ action: z.literal("media_confirm"), media_id: uuid }),
  z.object({ action: z.literal("media_update"), media_id: uuid, patch: z.object({ caption: text(300), description: text(2000), alt_text: text(300), taken_on: partial, view_type: z.enum(Object.keys(CC_VIEW_TYPES) as [string, ...string[]]).optional(), is_primary: z.boolean().optional(), position: z.number().int().min(0).max(999).optional() }) }),
  z.object({ action: z.literal("media_remove"), media_id: uuid }),
  z.object({ action: z.literal("drive_retry"), case_id: uuid }),
  z.object({ action: z.literal("catalog_search"), q: z.string().trim().max(120).default("") }),
  z.object({ action: z.literal("seo_suggest"), id: uuid }),
  z.object({ action: z.literal("set_status"), id: uuid, status: z.enum(Object.keys(CC_EDITORIAL_STATUS) as [string, ...string[]]), note: text(1000) }),
  z.object({ action: z.literal("folders_sync"), cursor: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(15).default(10) }),
]);

/* ───────────── Profissionais (cadastro central, sem duplicar) ───────────── */

const PROF_COLS = "id, nome, prof_display_name, prof_photo_url, prof_cro, especialidade, area_atuacao, prof_city, prof_state, prof_country, cidade, uf, instagram, prof_site, prof_mini_cv, piperun_id, prof_updated_at, prof_kol_form_ids";
function profOf(l: any, beyond: Set<string>, kols: Set<string>) {
  const origins = [kols.has(l.id) ? "KOL" : "", l.prof_updated_at ? "Profissional" : "", beyond.has(l.id) ? "BEYOND DIGITAL" : ""].filter(Boolean);
  return {
    lead_id: l.id, name: (l.prof_display_name || l.nome || "").trim(), photo_url: l.prof_photo_url ?? null, cro: l.prof_cro ?? null,
    specialty: l.especialidade ?? null, area: l.area_atuacao ?? null, city: l.prof_city || l.cidade || null, state: l.prof_state || l.uf || null,
    country: l.prof_country ?? null, instagram: l.instagram ?? null, site: l.prof_site ?? null, mini_cv: l.prof_mini_cv ?? null,
    business_id: l.piperun_id ?? null, origins,
  };
}
async function membership(ids: string[]) {
  if (!ids.length) return { beyond: new Set<string>(), kols: new Set<string>() };
  const [{ data: m }, { data: k }] = await Promise.all([
    db.from("beyond_digital_members").select("lead_id").in("lead_id", ids),
    db.from("v_kol_leads_reportable").select("id").in("id", ids),
  ]);
  return { beyond: new Set((m ?? []).map((r: any) => r.lead_id)), kols: new Set((k ?? []).map((r: any) => r.id)) };
}
async function professionalsByIds(ids: string[]) {
  const unique = Array.from(new Set(ids));
  if (!unique.length) return new Map<string, ReturnType<typeof profOf>>();
  const { data } = await db.from("lia_attendances").select(PROF_COLS).in("id", unique).is("merged_into", null);
  const { beyond, kols } = await membership(unique);
  return new Map((data ?? []).map((l: any) => [l.id, profOf(l, beyond, kols)]));
}
async function searchProfessionals(q: string, group: string) {
  const { data: members } = await db.from("beyond_digital_members").select("lead_id").limit(5000);
  const memberIds = (members ?? []).map((m: any) => m.lead_id);
  let query = db.from("lia_attendances").select(PROF_COLS).is("merged_into", null).limit(40);
  if (group === "beyond") query = query.in("id", memberIds.length ? memberIds : ["00000000-0000-0000-0000-000000000000"]);
  else if (memberIds.length && group === "todos") query = query.or(`prof_updated_at.not.is.null,id.in.(${memberIds.slice(0, 300).join(",")})`);
  else query = query.not("prof_updated_at", "is", null);
  const term = q.replace(/[%,()]/g, " ").trim();
  if (term) query = query.or(["nome", "prof_display_name", "prof_cro", "especialidade", "prof_city", "cidade", "prof_state", "prof_country"].map((c) => `${c}.ilike.%${term}%`).join(","));
  const { data, error } = await query.order("prof_updated_at", { ascending: false, nullsFirst: false });
  if (error) throw new Error(error.message);
  const ids = (data ?? []).map((l: any) => l.id);
  const { beyond, kols } = await membership(ids);
  const list = (data ?? []).map((l: any) => profOf(l, beyond, kols));
  return group === "kol" ? list.filter((p) => p.origins.includes("KOL")) : list;
}

/* ───────────── Drive: uma pasta por profissional, uma por caso ───────────── */

async function ensureProfessionalFolders(leadId: string) {
  const { data: existing } = await db.from("clinical_professional_folders").select("*").eq("lead_id", leadId).maybeSingle();
  const prof = (await professionalsByIds([leadId])).get(leadId);
  if (!prof) throw new Error("Profissional não encontrado no cadastro central.");
  const wanted = ccProfessionalFolder(prof.name, prof.business_id, leadId);
  const token = await getDriveAccessToken();
  if (existing?.drive_folder_id) {
    const patch: Record<string, unknown> = {};
    // O ID negócio apareceu ou o nome mudou: renomeia a mesma pasta, nunca cria outra.
    if (existing.folder_name !== wanted.name) { await driveRename(existing.drive_folder_id, wanted.name); patch.folder_name = wanted.name; patch.business_id = prof.business_id; patch.pending = wanted.pending ? "sem_id_negocio" : null; }
    if (!existing.cases_folder_id) patch.cases_folder_id = await driveEnsureFolder(token, existing.drive_folder_id, CC_FOLDER_CASES);
    if (!existing.beyond_folder_id) patch.beyond_folder_id = await driveEnsureFolder(token, existing.drive_folder_id, CC_FOLDER_BEYOND);
    if (Object.keys(patch).length) await db.from("clinical_professional_folders").update({ ...patch, updated_at: now() }).eq("lead_id", leadId);
    return { ...existing, ...patch, created: false };
  }
  const main = await driveEnsureFolder(token, CC_DRIVE_ROOT_ID, wanted.name); // reaproveita pasta de mesmo nome já existente
  const row = {
    lead_id: leadId, folder_name: wanted.name, business_id: prof.business_id, drive_folder_id: main,
    cases_folder_id: await driveEnsureFolder(token, main, CC_FOLDER_CASES), beyond_folder_id: await driveEnsureFolder(token, main, CC_FOLDER_BEYOND),
    pending: wanted.pending ? "sem_id_negocio" : null,
  };
  const { error } = await db.from("clinical_professional_folders").upsert(row, { onConflict: "lead_id" });
  if (error) throw new Error(error.message);
  return { ...row, created: true };
}

/** Pasta de destino do arquivo; cria só o que falta e guarda os IDs para não depender de nomes. */
async function targetFolder(c: any, m: any): Promise<string> {
  const { data: main } = await db.from("clinical_case_authors").select("lead_id").eq("case_id", c.id).eq("role", "autor_principal").limit(1).maybeSingle();
  if (!main?.lead_id) throw new Error("Defina o autor principal para organizar os arquivos no Drive.");
  const token = await getDriveAccessToken();
  const drive = { ...(c.drive ?? {}) } as Record<string, any>;
  let changed = false;
  if (!drive.case_folder_id) {
    const prof = await ensureProfessionalFolders(main.lead_id);
    drive.case_folder_id = await driveEnsureFolder(token, prof.cases_folder_id as string, ccCaseFolder(c.case_code, c.title));
    drive.sections = {};
    for (const key of Object.keys(CC_SECTIONS) as (keyof typeof CC_SECTIONS)[]) drive.sections[key] = await driveEnsureFolder(token, drive.case_folder_id, CC_SECTIONS[key].folder);
    changed = true;
  }
  let folder = drive.sections[m.section] as string;
  if (m.section === "etapa" && m.step_id) {
    const { data: s } = await db.from("clinical_case_steps").select("id, position, title, drive_folder_id").eq("id", m.step_id).maybeSingle();
    if (s) {
      folder = s.drive_folder_id || await driveEnsureFolder(token, folder, ccStepFolder(s.position, s.title));
      if (!s.drive_folder_id) await db.from("clinical_case_steps").update({ drive_folder_id: folder }).eq("id", s.id);
    }
  }
  if (m.section === "acompanhamento" && m.followup_id) {
    const { data: f } = await db.from("clinical_case_followups").select("id, evaluated_on, drive_folder_id").eq("id", m.followup_id).maybeSingle();
    if (f) {
      folder = f.drive_folder_id || await driveEnsureFolder(token, folder, ccFollowupFolder(f.evaluated_on, ccReferenceDate(c.dates)));
      if (!f.drive_folder_id) await db.from("clinical_case_followups").update({ drive_folder_id: folder }).eq("id", f.id);
    }
  }
  if (changed) { await db.from("clinical_cases").update({ drive }).eq("id", c.id); c.drive = drive; }
  return folder;
}

/** Copia o original para o Drive. Falha não perde o arquivo: ele segue no armazenamento seguro, com a pendência registrada. */
async function syncToDrive(c: any, m: any): Promise<{ ok: boolean; error?: string }> {
  if (m.section === "autorizacao") { // documentos de autorização nunca vão para o Drive compartilhado
    await db.from("clinical_case_media").update({ drive_status: "nao_aplicavel" }).eq("id", m.id);
    return { ok: true };
  }
  try {
    const folder = await targetFolder(c, m);
    const { data: blob, error } = await db.storage.from(BUCKET).download(m.storage_path);
    if (error || !blob) throw new Error(error?.message || "Arquivo não encontrado no armazenamento.");
    const fileId = await driveUploadFile({ token: "gateway", folderId: folder, name: m.optimized_filename || m.original_filename, content: new Uint8Array(await blob.arrayBuffer()), mimeType: m.mime_type, existingFileId: m.drive_file_id || undefined } as any);
    await db.from("clinical_case_media").update({ drive_file_id: fileId, drive_folder_id: folder, drive_status: "sincronizado", drive_error: null, updated_at: now() }).eq("id", m.id);
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Falha ao enviar ao Drive";
    await db.from("clinical_case_media").update({ drive_status: "pendente", drive_error: msg.slice(0, 500), updated_at: now() }).eq("id", m.id);
    return { ok: false, error: msg };
  }
}

/* ───────────── Leitura ───────────── */

const history = (caseId: string, who: Who, action: string, detail: Record<string, unknown> = {}) =>
  db.from("clinical_case_history").insert({ case_id: caseId, actor_email: who.email, action, detail });

async function loadCase(id: string) {
  const { data: c } = await db.from("clinical_cases").select("*").eq("id", id).maybeSingle();
  if (!c) return null;
  const [{ data: authors }, { data: steps }, { data: followups }, { data: media }, { data: hist }] = await Promise.all([
    db.from("clinical_case_authors").select("lead_id, role, position").eq("case_id", id).order("position"),
    db.from("clinical_case_steps").select("*").eq("case_id", id).order("position"),
    db.from("clinical_case_followups").select("*").eq("case_id", id).order("evaluated_on"),
    db.from("clinical_case_media").select("*").eq("case_id", id).neq("status", "removed").order("position"),
    db.from("clinical_case_history").select("actor_email, action, detail, created_at").eq("case_id", id).order("created_at", { ascending: false }).limit(40),
  ]);
  const profs = await professionalsByIds((authors ?? []).map((a: any) => a.lead_id));
  return {
    c, steps: steps ?? [], followups: followups ?? [], media: media ?? [], history: hist ?? [],
    authors: (authors ?? []).map((a: any) => ({ ...a, ...(profs.get(a.lead_id) ?? { name: "Cadastro indisponível", origins: [] }) })),
  };
}

async function withUrls(media: any[]) {
  const paths = media.filter((m) => m.status === "completed" && m.storage_path).map((m) => m.storage_path);
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data } = await db.storage.from(BUCKET).createSignedUrls(paths, 3600);
    for (const s of data ?? []) if (s.signedUrl && s.path) signed.set(s.path, s.signedUrl);
  }
  return media.map((m) => ({ ...m, url: signed.get(m.storage_path) ?? null }));
}

async function present(id: string, who: Who) {
  const full = await loadCase(id);
  if (!full) return null;
  const { c } = full;
  const documented = ccDocumentedFollowup(c.dates, full.followups);
  const isPortal = !!who.portalLeadId;
  const portalNext = ["rascunho", "aguardando_ajustes", "aguardando_autor"].includes(c.editorial_status) ? ["submetido"] : [];
  return {
    case: c, authors: full.authors, steps: full.steps, followups: full.followups, media: await withUrls(full.media), history: isPortal ? [] : full.history,
    blockers: ccPublishBlockers({ ...c, authors: full.authors, media: full.media, steps: full.steps }),
    next_statuses: isPortal ? portalNext : ccNextStatuses(c.editorial_status as CcEditorialStatus, who.admin),
    documented_followup: documented, products: ccConsolidateProducts(full.steps),
    drive_url: isPortal ? null : (c.drive?.case_folder_id ? `https://drive.google.com/drive/folders/${c.drive.case_folder_id}` : null),
    public_url: c.editorial_status === "publicado" && c.slug ? `https://www.smartdent.com.br/base-conhecimento/d/${c.slug}` : null,
    is_admin: who.admin,
  };
}

async function listCases(leadId?: string, q?: string, hideDrive = false) {
  let ids: string[] | null = null;
  if (leadId) {
    const { data } = await db.from("clinical_case_authors").select("case_id").eq("lead_id", leadId);
    ids = (data ?? []).map((r: any) => r.case_id);
    if (!ids.length) return [];
  }
  let query = db.from("clinical_cases").select("id, case_code, title, slug, specialty, procedure_name, clinical_status, editorial_status, dates, mode, origin, cover, drive, updated_at, published_at, is_test").order("updated_at", { ascending: false }).limit(300);
  if (ids) query = query.in("id", ids);
  if (q) query = query.ilike("title", `%${q.replace(/[%,()]/g, " ")}%`);
  const { data: cases, error } = await query;
  if (error) throw new Error(error.message);
  const caseIds = (cases ?? []).map((c: any) => c.id);
  if (!caseIds.length) return [];
  const [{ data: authors }, { data: followups }, { data: media }, { data: steps }] = await Promise.all([
    db.from("clinical_case_authors").select("case_id, lead_id, role, position").in("case_id", caseIds).order("position"),
    db.from("clinical_case_followups").select("case_id, evaluated_on").in("case_id", caseIds),
    db.from("clinical_case_media").select("case_id, section, is_primary, storage_path, status").in("case_id", caseIds).eq("status", "completed"),
    db.from("clinical_case_steps").select("case_id, products").in("case_id", caseIds).order("position"),
  ]);
  const profs = await professionalsByIds((authors ?? []).map((a: any) => a.lead_id));
  const covers = (cases ?? []).map((c: any) => {
    const mine = (media ?? []).filter((m: any) => m.case_id === c.id);
    return (mine.find((m: any) => m.section === "resultado" && m.is_primary) ?? mine.find((m: any) => m.section === "inicial" && m.is_primary) ?? mine[0])?.storage_path ?? null;
  });
  const { data: signed } = covers.some(Boolean) ? await db.storage.from(BUCKET).createSignedUrls(covers.filter(Boolean) as string[], 3600) : { data: [] as any[] };
  const urlOf = new Map((signed ?? []).map((s: any) => [s.path, s.signedUrl]));
  return (cases ?? []).map((c: any, i: number) => {
    const fu = (followups ?? []).filter((f: any) => f.case_id === c.id);
    const doc = ccDocumentedFollowup(c.dates, fu);
    return {
      ...c, cover_url: c.cover?.public_url || (covers[i] ? urlOf.get(covers[i]) ?? null : null),
      authors: (authors ?? []).filter((a: any) => a.case_id === c.id).map((a: any) => ({ lead_id: a.lead_id, role: a.role, name: profs.get(a.lead_id)?.name ?? "", photo_url: profs.get(a.lead_id)?.photo_url ?? null })),
      image_count: (media ?? []).filter((m: any) => m.case_id === c.id).length, followup_count: fu.length,
      last_evaluation: doc.last, documented_followup: doc.label,
      products: ccConsolidateProducts((steps ?? []).filter((s: any) => s.case_id === c.id)).map((p) => p.name).slice(0, 6),
      drive_url: hideDrive ? null : (c.drive?.case_folder_id ? `https://drive.google.com/drive/folders/${c.drive.case_folder_id}` : null),
    };
  });
}

/* ───────────── Escrita ───────────── */

async function uniqueSlug(base: string, caseId: string): Promise<string> {
  const root = ccSlug(base) || "caso-clinico";
  for (let i = 0; i < 30; i++) {
    const slug = i ? `${root}-${i + 1}` : root;
    const [{ data: a }, { data: b }] = await Promise.all([
      db.from("clinical_cases").select("id").eq("slug", slug).neq("id", caseId).limit(1),
      db.from("knowledge_contents").select("id").eq("slug", slug).limit(1),
    ]);
    const { data: own } = await db.from("clinical_cases").select("knowledge_content_id").eq("id", caseId).maybeSingle();
    if (!(a ?? []).length && (!(b ?? []).length || b![0].id === own?.knowledge_content_id)) return slug;
  }
  return `${root}-${crypto.randomUUID().slice(0, 6)}`;
}

async function saveCase(b: any, who: Who) {
  let id = b.id as string | undefined;
  const p = b.patch as Record<string, any>;
  if (who.portalLeadId && id && !(await canAccessCase(id, who))) return fail("Você não tem permissão para editar este caso.", 403);
  if (!id) {
    const origin = who.portalLeadId ? "ficha_profissional" : (b.origin ?? "conteudos");
    const { data, error } = await db.from("clinical_cases").insert({ origin, mode: p.mode ?? "completo", title: p.title ?? "", created_by: who.id, created_by_email: who.email }).select("id").single();
    if (error) throw new Error(error.message);
    id = data.id; await history(id!, who, "criado", { origem: origin });
    if (who.portalLeadId) {
      await db.from("clinical_case_authors").upsert([{ case_id: id, lead_id: who.portalLeadId, role: "autor_principal", position: 0 }], { onConflict: "case_id,lead_id" });
    }
  }
  const { data: cur } = await db.from("clinical_cases").select("*").eq("id", id).maybeSingle();
  if (!cur) return fail("Caso não encontrado.", 404);
  if (who.portalLeadId && ["publicado", "arquivado"].includes(cur.editorial_status)) {
    return fail("Caso já publicado só pode ser alterado pela equipe; você pode registrar um novo acompanhamento.", 403);
  }
  const upd: Record<string, any> = { updated_at: now() };
  for (const k of ["mode", "title", "specialty", "complementary_specialties", "clinical_application", "procedure_name", "region", "teeth", "arch", "patient_age_range", "sessions", "clinical_status", "event_id", "language", "faqs", "videos"]) if (p[k] !== undefined) upd[k] = p[k];
  if (p.videos) {
    upd.videos = p.videos.map((v: any) => {
      const saved = (cur.videos ?? []).find((x: any) => x.id === v.id && x.panda_id);
      if (v.panda_id && !saved) throw new Error("Vídeo Panda sem envio confirmado neste caso.");
      if (!saved && !v.url) throw new Error("Informe o endereço do vídeo.");
      return saved ? { ...v, panda_id: saved.panda_id, panda_folder_id: saved.panda_folder_id, panda_status: saved.panda_status, original_filename: saved.original_filename, url: saved.url } : v;
    });
  }
  // Seções: mescla com o que existe, para o salvamento automático de uma etapa não apagar outra.
  for (const k of ["dates", "initial", "planning", "result", "conclusion", "authorizations"]) if (p[k] !== undefined) upd[k] = { ...(cur[k] ?? {}), ...p[k] };
  if (p.seo !== undefined) {
    const { slug: wantedSlug, ...rest } = p.seo;
    upd.seo = { ...(cur.seo ?? {}), ...rest };
    // O endereço fica estável depois da primeira publicação.
    if (wantedSlug && !cur.first_published_at && ccSlug(wantedSlug) !== cur.slug) upd.slug = await uniqueSlug(wantedSlug, id!);
  }
  if (!cur.slug && !upd.slug && (upd.title ?? cur.title)) upd.slug = await uniqueSlug(upd.title ?? cur.title, id!);
  const { error } = await db.from("clinical_cases").update(upd).eq("id", id);
  if (error) throw new Error(error.message);

  if (b.authors && !who.portalLeadId) {
    const profs = await professionalsByIds(b.authors.map((a: any) => a.lead_id));
    const list = (b.authors as any[]).filter((a) => profs.has(a.lead_id));
    if (list.filter((a) => a.role === "autor_principal").length > 1) return fail("O caso tem um único autor principal; os demais entram como coautores.");
    const keep = list.map((a) => a.lead_id);
    const { data: old } = await db.from("clinical_case_authors").select("lead_id").eq("case_id", id);
    const gone = (old ?? []).map((o: any) => o.lead_id).filter((l: string) => !keep.includes(l));
    if (gone.length) await db.from("clinical_case_authors").delete().eq("case_id", id).in("lead_id", gone);
    if (list.length) await db.from("clinical_case_authors").upsert(list.map((a, i) => ({ case_id: id, lead_id: a.lead_id, role: a.role, position: i })), { onConflict: "case_id,lead_id" });
  }
  if (b.steps) {
    const { data: old } = await db.from("clinical_case_steps").select("id").eq("case_id", id);
    const oldIds = new Set((old ?? []).map((s: any) => s.id));
    const keep = new Set<string>();
    for (const [i, s] of (b.steps as any[]).entries()) {
      const row = { case_id: id, position: i + 1, title: s.title, executed_on: s.executed_on || null, objective: s.objective ?? null, description: s.description ?? null, procedure_done: s.procedure_done ?? null, responsible: s.responsible ?? null, products: s.products ?? [], technical_parameters: s.technical_parameters ?? null, execution_time: s.execution_time ?? null, notes: s.notes ?? null, updated_at: now() };
      if (s.id && oldIds.has(s.id)) { keep.add(s.id); await db.from("clinical_case_steps").update(row).eq("id", s.id); }
      else { const { data: ins, error: e } = await db.from("clinical_case_steps").insert(s.id ? { ...row, id: s.id } : row).select("id").single(); if (e) throw new Error(e.message); keep.add(ins.id); }
    }
    const gone = [...oldIds].filter((x) => !keep.has(x as string));
    if (gone.length) await db.from("clinical_case_steps").delete().in("id", gone as string[]);
  }
  // Caso publicado continua sendo o mesmo artigo: reflete a edição sem mudar endereço nem data original.
  if (cur.editorial_status === "publicado") await publish(id!, who, false);
  return json({ ok: true, ...(await present(id!, who)) });
}

/* ───────────── Publicação na Base de Conhecimento (categoria D) ───────────── */

async function publish(id: string, who: Who, first: boolean): Promise<string | null> {
  const full = await loadCase(id);
  if (!full) return "Caso não encontrado.";
  const { c } = full;
  const blockers = ccPublishBlockers({ ...c, authors: full.authors, media: full.media, steps: full.steps });
  if (blockers.length) return blockers.join(" ");
  if ((c.videos ?? []).some((v: any) => v.panda_id && !v.url)) return "Atualize os vídeos: o Panda ainda está preparando o player.";
  const slug = c.slug || await uniqueSlug(c.title, id);
  // Só imagens concluídas vão ao público; documentos de autorização nunca.
  const publishable = full.media.filter((m) => m.status === "completed" && m.section !== "autorizacao" && IMAGE_MIMES.slice(0, 3).includes(m.mime_type)
    && (m.section !== "acompanhamento" || full.followups.some((f) => f.id === m.followup_id && f.editorial_status === "publicado")));
  for (const m of publishable) {
    if (m.public_url) continue;
    const { data: blob, error } = await db.storage.from(BUCKET).download(m.storage_path);
    if (error || !blob) return `Não foi possível preparar a imagem ${m.original_filename}.`;
    const path = `casos-clinicos/${slug}/${m.id.slice(0, 8)}-${m.optimized_filename || m.original_filename}`;
    const up = await db.storage.from(PUBLIC_BUCKET).upload(path, blob, { contentType: m.mime_type, upsert: true });
    if (up.error) return `Não foi possível publicar a imagem ${m.original_filename}: ${up.error.message}`;
    m.public_url = db.storage.from(PUBLIC_BUCKET).getPublicUrl(path).data.publicUrl;
    await db.from("clinical_case_media").update({ public_url: m.public_url, authorized: true }).eq("id", m.id);
  }
  const html = buildArticleHtml({ c, authors: full.authors, steps: full.steps, followups: full.followups, media: publishable });
  const documented = ccDocumentedFollowup(c.dates, full.followups.filter((f) => f.editorial_status === "publicado"));
  const products = ccConsolidateProducts(full.steps);
  const cover = publishable.find((m) => m.section === "capa") ?? publishable.find((m) => m.section === "resultado" && m.is_primary) ?? publishable.find((m) => m.section === "inicial" && m.is_primary)
    ?? (c.mode === "step" ? publishable.find((m) => m.section === "etapa") : undefined);
  const meta = c.seo?.meta_description || ccMetaDescription({ title: c.title, specialty: c.specialty, procedure: c.procedure_name, summary: c.seo?.summary, mode: c.mode }, documented.label);
  const main = full.authors.find((a) => a.role === "autor_principal");
  const row: Record<string, any> = {
    title: c.seo?.seo_title || c.title, slug, excerpt: c.seo?.summary || meta, meta_description: meta, content_html: html, category_id: CC_CATEGORY_ID,
    active: true, is_ebook: false, faqs: (c.faqs ?? []).length ? c.faqs : null, keywords: (c.seo?.tags ?? []).length ? c.seo.tags : null,
    og_image_url: cover?.public_url ?? null, og_image_alt: cover?.alt_text ?? null, content_image_url: cover?.public_url ?? null, content_image_alt: cover?.alt_text ?? null,
    recommended_products: products.filter((p) => p.id && !p.external).map((p) => p.id), client_name: main?.name ?? null, client_specialty: c.specialty ?? null,
    updated_at: now(),
  };
  let contentId = c.knowledge_content_id as string | null;
  if (contentId) {
    const { error } = await db.from("knowledge_contents").update(row).eq("id", contentId);
    if (error) return error.message;
  } else {
    const { data, error } = await db.from("knowledge_contents").insert({ ...row, order_index: 0, created_by: who.id }).select("id").single();
    if (error) return error.message;
    contentId = data.id;
  }
  await db.from("clinical_cases").update({ knowledge_content_id: contentId, slug, published_at: now(), ...(first && !c.first_published_at ? { first_published_at: now() } : {}) }).eq("id", id);
  // Reaproveita a indexação existente da Base de Conhecimento; falha aqui não desfaz a publicação.
  fetch(`${SUPABASE_URL}/functions/v1/index-embeddings?mode=incremental&stage=articles`, { method: "POST", headers: { Authorization: `Bearer ${SERVICE_ROLE}`, apikey: ANON_KEY, "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
  return null;
}

async function setStatus(b: any, who: Who) {
  if (who.portalLeadId && !(await canAccessCase(b.id, who))) return fail("Você não tem permissão para alterar este caso.", 403);
  const { data: c } = await db.from("clinical_cases").select("id, editorial_status, knowledge_content_id").eq("id", b.id).maybeSingle();
  if (!c) return fail("Caso não encontrado.", 404);
  if (who.portalLeadId && (b.status !== "submetido" || !["rascunho", "aguardando_ajustes", "aguardando_autor"].includes(c.editorial_status))) {
    return fail("Pelo portal, você pode enviar o caso para revisão da equipe.", 403);
  }
  if (!ccCanTransition(c.editorial_status, b.status, who.admin)) return fail(who.admin ? "Essa mudança de situação não é permitida a partir da situação atual." : "Somente administradores aprovam, publicam ou despublicam casos clínicos.", 403);
  if (b.status === "publicado") {
    const err = await publish(b.id, who, true);
    if (err) return fail(err, 422);
  }
  if ((b.status === "despublicado" || b.status === "arquivado") && c.knowledge_content_id) {
    await db.from("knowledge_contents").update({ active: false, updated_at: now() }).eq("id", c.knowledge_content_id);
  }
  await db.from("clinical_cases").update({ editorial_status: b.status, updated_at: now() }).eq("id", b.id);
  await history(b.id, who, "situacao_editorial", { de: c.editorial_status, para: b.status, nota: b.note ?? null });
  return json({ ok: true, ...(await present(b.id, who)) });
}

/* ───────────── Mídias ───────────── */

async function mediaPrepare(b: any, who: Who) {
  const allowed = b.section === "autorizacao" ? [...IMAGE_MIMES, "application/pdf"] : IMAGE_MIMES;
  if (!allowed.includes(b.mime_type)) return fail(b.section === "autorizacao" ? "Envie imagem ou PDF." : "Envie fotografias em JPEG, PNG, WebP ou HEIC.");
  const { data: c } = await db.from("clinical_cases").select("id, case_code").eq("id", b.case_id).maybeSingle();
  if (!c) return fail("Caso não encontrado.", 404);
  if (b.is_primary) await db.from("clinical_case_media").update({ is_primary: false }).eq("case_id", b.case_id).eq("section", b.section).eq("is_primary", true);
  const { count } = await db.from("clinical_case_media").select("id", { count: "exact", head: true }).eq("case_id", b.case_id).eq("section", b.section);
  const ext = (b.filename.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
  const mediaId = crypto.randomUUID();
  const path = `${c.id}/${b.section}/${mediaId}.${ext}`;
  const { data: signed, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !signed) return fail("O armazenamento dos casos clínicos não está disponível agora. Tente novamente.", 502);
  const { error: insErr } = await db.from("clinical_case_media").insert({
    id: mediaId, case_id: b.case_id, section: b.section, step_id: b.step_id ?? null, followup_id: b.followup_id ?? null, view_type: b.view_type, is_primary: b.is_primary,
    position: (count ?? 0) + 1, original_filename: b.filename, mime_type: b.mime_type, size_bytes: b.size_bytes, width: b.width ?? null, height: b.height ?? null,
    storage_path: path, uploaded_by_email: who.email,
  });
  if (insErr) throw new Error(insErr.message);
  return json({ ok: true, media_id: mediaId, bucket: BUCKET, path, token: signed.token });
}

/** Sugestões de nome, ALT e legenda só com o contexto preenchido; o profissional pode editar tudo. */
function describeMedia(c: any, m: any, step: any, followup: any, index: number) {
  const view = m.view_type && m.view_type !== "outra" && m.view_type !== "principal" ? CC_VIEW_TYPES[m.view_type as keyof typeof CC_VIEW_TYPES] : "";
  const elapsed = followup ? ccElapsed(ccReferenceDate(c.dates), followup.evaluated_on).replace(/^cerca de /, "") : "";
  const moment = m.section === "inicial" ? "antes" : m.section === "resultado" ? "resultado final" : m.section === "planejamento" ? "planejamento" : m.section === "etapa" ? (step?.title || "etapa") : m.section === "acompanhamento" ? `acompanhamento ${elapsed}` : m.section === "capa" ? "capa" : "";
  const subject = c.procedure_name || c.title || c.specialty || "caso clínico";
  const ext = (m.original_filename.split(".").pop() || "jpg");
  const sentence = [view || "Imagem", m.section === "inicial" ? "da situação clínica inicial" : m.section === "resultado" ? "do resultado do tratamento" : m.section === "planejamento" ? "do planejamento do tratamento" : m.section === "etapa" ? `da etapa ${step?.title || ""}`.trim() : m.section === "acompanhamento" ? `no acompanhamento clínico${elapsed ? ` após ${elapsed}` : ""}` : "", `— ${subject}`].filter(Boolean).join(" ");
  return { optimized_filename: ccOptimizedFilename([subject, view, moment], ext, index), alt_text: `${sentence}.`.replace(/\s+/g, " ") };
}

async function mediaConfirm(b: any) {
  const { data: m } = await db.from("clinical_case_media").select("*").eq("id", b.media_id).maybeSingle();
  if (!m) return fail("Arquivo não encontrado.", 404);
  const { data: c } = await db.from("clinical_cases").select("*").eq("id", m.case_id).single();
  const folder = m.storage_path.slice(0, m.storage_path.lastIndexOf("/"));
  const { data: found } = await db.storage.from(BUCKET).list(folder, { search: m.storage_path.split("/").pop() });
  if (!(found ?? []).length) return fail("O envio não foi concluído. Tente novamente.", 409);
  const [{ data: step }, { data: followup }] = await Promise.all([
    m.step_id ? db.from("clinical_case_steps").select("title").eq("id", m.step_id).maybeSingle() : Promise.resolve({ data: null }),
    m.followup_id ? db.from("clinical_case_followups").select("evaluated_on").eq("id", m.followup_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const suggestion = m.section === "autorizacao" ? {} : describeMedia(c, m, step, followup, m.position);
  const patch = { status: "completed", updated_at: now(), ...(m.optimized_filename ? {} : suggestion) };
  await db.from("clinical_case_media").update(patch).eq("id", m.id);
  const drive = await syncToDrive(c, { ...m, ...patch });
  const { data: fresh } = await db.from("clinical_case_media").select("*").eq("id", m.id).single();
  return json({ ok: true, media: (await withUrls([fresh]))[0], drive_ok: drive.ok, drive_error: drive.error ?? null });
}

/* ───────────── Entrada ───────────── */

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return fail("Método não permitido", 405);
  try {
    let raw: unknown;
    const multipart = req.headers.get("Content-Type")?.startsWith("multipart/form-data");
    let upload: FormData | null = null;
    try { if (multipart) { upload = await req.formData(); raw = { portal_token: upload.get("portal_token") }; } else raw = await req.json(); } catch { return fail("Corpo inválido"); }
    let who: Who | "anon" | "forbidden" = await staffOf(req);
    if (who === "anon" && raw && typeof raw === "object" && "portal_token" in raw) {
      const portal = await portalOf((raw as Record<string, unknown>).portal_token);
      if (portal) who = portal;
    }
    if (who === "anon") return fail("Autenticação obrigatória", 401);
    if (who === "forbidden") return fail("Somente a equipe interna acessa os casos clínicos.", 403);
    if (upload) {
      const target = z.object({ case_id: uuid, section: z.enum(CC_VIDEO_SECTIONS), step_id: uuid.nullable(), video_id: uuid }).safeParse({ case_id: upload.get("case_id"), section: upload.get("section"), step_id: upload.get("step_id"), video_id: upload.get("video_id") });
      if (!target.success) return fail("Confira o caso e a etapa do vídeo.");
      const t = target.data;
      if (!(await canAccessCase(t.case_id, who))) return fail("Sem permissão para enviar neste caso.", 403);
      const full = await loadCase(t.case_id);
      if (!full) return fail("Caso não encontrado.", 404);
      if (who.portalLeadId && ["publicado", "arquivado"].includes(full.c.editorial_status)) return fail("Este caso só pode ser alterado pela equipe.", 403);
      if (t.section === "etapa" && !full.steps.some((s) => s.id === t.step_id)) return fail("Salve a etapa antes de enviar o vídeo.");
      const author = full.authors.find((a) => a.role === "autor_principal");
      if (!author) return fail("Identifique o autor principal antes de enviar o vídeo.");
      const file = upload.get("file");
      if (!(file instanceof File)) return fail("Selecione o arquivo de vídeo.");
      const invalid = validateVideoFile(file.size, file.type);
      if (invalid) return fail(invalid);
      const existing = (full.c.videos ?? []).find((v: any) => v.id === t.video_id);
      if (existing) return json({ ok: true, video: existing });
      if ((full.c.videos ?? []).length >= 60) return fail("Limite de 60 vídeos por caso.");
      const title = `${author.name} - ${full.c.title || full.c.case_code} - ${t.section === "etapa" ? full.steps.find((s) => s.id === t.step_id)?.title : t.section}`.slice(0, 200);
      const result = await sendCaseVideo(file, author, title, crypto.randomUUID());
      const video = { ...result, id: t.video_id, section: t.section, step_id: t.step_id, title, description: "" };
      const { data: latest } = await db.from("clinical_cases").select("videos").eq("id", t.case_id).single();
      const { error } = await db.from("clinical_cases").update({ videos: [...(latest?.videos ?? []), video], updated_at: now() }).eq("id", t.case_id);
      if (error) throw new Error("Vídeo recebido pelo Panda, mas o vínculo não foi salvo. Informe a equipe.");
      await history(t.case_id, who, "video_panda_enviado", { video_id: video.id, folder_id: result.panda_folder_id });
      return json({ ok: true, video });
    }
    const parsed = Schema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return fail(issue?.message || "Confira os dados informados.", 400, { fields: parsed.error.flatten().fieldErrors });
    }
    const b = parsed.data as any;
    const isPortal = !!who.portalLeadId;

    if (b.action === "video_refresh") {
      if (!(await canAccessCase(b.id, who))) return fail("Sem permissão para este caso.", 403);
      const full = await loadCase(b.id);
      const video = (full?.c.videos ?? []).find((v: any) => v.id === b.video_id);
      if (!video?.panda_id) return fail("Vídeo não encontrado.", 404);
      if (who.portalLeadId && ["publicado", "arquivado"].includes(full!.c.editorial_status)) return fail("Este caso só pode ser alterado pela equipe.", 403);
      const state = await getPandaVideo(video.panda_id);
      if (state?.folder_id && state.folder_id !== video.panda_folder_id) return fail("Pasta do vídeo divergente.", 409);
      const next = { ...video, url: state?.video_player || video.url, panda_status: state?.video_player ? "ready" : ["ERROR", "FAILED"].includes(String(state?.status).toUpperCase()) ? "error" : "processing" };
      await db.from("clinical_cases").update({ videos: full!.c.videos.map((v: any) => v.id === next.id ? next : v) }).eq("id", b.id);
      return json({ ok: true, video: next });
    }
    if (b.action === "professionals_search") {
      if (isPortal) return fail("Ação exclusiva da equipe interna.", 403);
      return json({ ok: true, professionals: await searchProfessionals(b.q, b.group) });
    }
    if (b.action === "professional_get") {
      if (isPortal && b.lead_id !== who.portalLeadId) return fail("Acesso restrito ao seu próprio cadastro.", 403);
      const prof = (await professionalsByIds([b.lead_id])).get(b.lead_id);
      if (!prof) return fail("Profissional não encontrado.", 404);
      const { data: folders } = isPortal ? { data: null } : await db.from("clinical_professional_folders").select("*").eq("lead_id", b.lead_id).maybeSingle();
      return json({ ok: true, professional: prof, folders: folders ?? null });
    }
    if (b.action === "professional_folders") {
      if (isPortal) return fail("Ação exclusiva da equipe interna.", 403);
      try { return json({ ok: true, folders: await ensureProfessionalFolders(b.lead_id) }); }
      catch (e) { return fail(e instanceof Error ? e.message : "Não foi possível preparar as pastas no Drive.", 502); }
    }
    if (b.action === "list") return json({ ok: true, cases: await listCases(isPortal ? who.portalLeadId! : b.lead_id, b.q, isPortal) });
    if (b.action === "get") {
      if (!(await canAccessCase(b.id, who))) return fail("Você não tem permissão para abrir este caso.", 403);
      const data = await present(b.id, who);
      return data ? json({ ok: true, ...data }) : fail("Caso não encontrado.", 404);
    }
    if (b.action === "save") return await saveCase(b, who);
    if (b.action === "delete_draft") {
      if (!(await canAccessCase(b.id, who))) return fail("Você não tem permissão para excluir este caso.", 403);
      const { data: c } = await db.from("clinical_cases").select("editorial_status, first_published_at").eq("id", b.id).maybeSingle();
      if (!c) return fail("Caso não encontrado.", 404);
      if (c.editorial_status !== "rascunho" || c.first_published_at) return fail("Só rascunhos nunca publicados podem ser excluídos; os demais podem ser arquivados.");
      const { data: files } = await db.from("clinical_case_media").select("storage_path").eq("case_id", b.id);
      const paths = (files ?? []).map((f: any) => f.storage_path).filter(Boolean);
      if (paths.length) await db.storage.from(BUCKET).remove(paths);
      await db.from("clinical_cases").delete().eq("id", b.id);
      return json({ ok: true });
    }
    if (b.action === "followup_save") {
      if (!(await canAccessCase(b.case_id, who))) return fail("Você não tem permissão para registrar acompanhamento neste caso.", 403);
      const { data: c } = await db.from("clinical_cases").select("id, editorial_status, dates").eq("id", b.case_id).maybeSingle();
      if (!c) return fail("Caso não encontrado.", 404);
      const row = { case_id: b.case_id, evaluated_on: b.evaluated_on, condition: b.condition ?? null, description: b.description ?? null, aspects: b.aspects ?? {}, events: b.events ?? [], events_description: b.events_description ?? null, limitations: b.limitations ?? null, next_followup_on: b.next_followup_on || null, updated_at: now(), ...(b.submit ? { editorial_status: "submetido" } : {}) };
      let fid = b.id as string | undefined;
      if (fid) { const { error } = await db.from("clinical_case_followups").update(row).eq("id", fid).eq("case_id", b.case_id); if (error) throw new Error(error.message); }
      else { const { data, error } = await db.from("clinical_case_followups").insert({ ...row, created_by_email: who.email }).select("id").single(); if (error) throw new Error(error.message); fid = data.id; }
      if (b.next_followup_on) await db.from("clinical_cases").update({ dates: { ...(c.dates ?? {}), proximo_acompanhamento: b.next_followup_on }, updated_at: now() }).eq("id", b.case_id);
      await history(b.case_id, who, b.id ? "acompanhamento_editado" : "acompanhamento_criado", { data: b.evaluated_on });
      return json({ ok: true, followup_id: fid, ...(await present(b.case_id, who)) });
    }
    if (b.action === "followup_status") {
      if (isPortal) return fail("Somente a equipe altera a situação do acompanhamento.", 403);
      const { data: f } = await db.from("clinical_case_followups").select("id, case_id, editorial_status, evaluated_on").eq("id", b.id).maybeSingle();
      if (!f) return fail("Acompanhamento não encontrado.", 404);
      if (b.status === "publicado" && !who.admin) return fail("Somente administradores aprovam acompanhamentos.", 403);
      await db.from("clinical_case_followups").update({ editorial_status: b.status, updated_at: now() }).eq("id", b.id);
      await history(f.case_id, who, "acompanhamento_situacao", { data: f.evaluated_on, para: b.status });
      // Acompanhamento aprovado atualiza o MESMO artigo: mesmo endereço, mesma data original de publicação.
      const { data: c } = await db.from("clinical_cases").select("editorial_status").eq("id", f.case_id).single();
      if (c?.editorial_status === "publicado") { const err = await publish(f.case_id, who, false); if (err) return fail(err, 422); }
      return json({ ok: true, ...(await present(f.case_id, who)) });
    }
    if (b.action === "followup_delete") {
      const { data: f } = await db.from("clinical_case_followups").select("id, case_id, editorial_status").eq("id", b.id).maybeSingle();
      if (!f) return fail("Acompanhamento não encontrado.", 404);
      if (!(await canAccessCase(f.case_id, who))) return fail("Você não tem permissão para excluir este acompanhamento.", 403);
      if (f.editorial_status === "publicado") return fail("Acompanhamento já publicado não é excluído; volte-o para rascunho antes.");
      await db.from("clinical_case_media").update({ status: "removed", updated_at: now() }).eq("followup_id", b.id);
      await db.from("clinical_case_followups").delete().eq("id", b.id);
      return json({ ok: true, ...(await present(f.case_id, who)) });
    }
    if (b.action === "media_prepare") {
      if (!(await canAccessCase(b.case_id, who))) return fail("Você não tem permissão para enviar arquivos neste caso.", 403);
      return await mediaPrepare(b, who);
    }
    if (b.action === "media_confirm") {
      const { data: m } = await db.from("clinical_case_media").select("case_id").eq("id", b.media_id).maybeSingle();
      if (!m) return fail("Arquivo não encontrado.", 404);
      if (!(await canAccessCase(m.case_id, who))) return fail("Você não tem permissão para alterar este arquivo.", 403);
      return await mediaConfirm(b);
    }
    if (b.action === "media_update") {
      const { data: m } = await db.from("clinical_case_media").select("id, case_id, section").eq("id", b.media_id).maybeSingle();
      if (!m) return fail("Arquivo não encontrado.", 404);
      if (!(await canAccessCase(m.case_id, who))) return fail("Você não tem permissão para alterar este arquivo.", 403);
      if (b.patch.is_primary) await db.from("clinical_case_media").update({ is_primary: false }).eq("case_id", m.case_id).eq("section", m.section).eq("is_primary", true);
      const { data, error } = await db.from("clinical_case_media").update({ ...b.patch, updated_at: now() }).eq("id", b.media_id).select("*").single();
      if (error) throw new Error(error.message);
      return json({ ok: true, media: (await withUrls([data]))[0] });
    }
    if (b.action === "media_remove") {
      const { data: curM } = await db.from("clinical_case_media").select("case_id").eq("id", b.media_id).maybeSingle();
      if (!curM) return fail("Arquivo não encontrado.", 404);
      if (!(await canAccessCase(curM.case_id, who))) return fail("Você não tem permissão para remover este arquivo.", 403);
      // O original permanece guardado; a imagem só deixa de fazer parte do caso e da publicação.
      const { data: m } = await db.from("clinical_case_media").update({ status: "removed", is_primary: false, updated_at: now() }).eq("id", b.media_id).select("case_id, original_filename").maybeSingle();
      if (m) await history(m.case_id, who, "imagem_removida", { arquivo: m.original_filename });
      return json({ ok: true });
    }
    if (b.action === "drive_retry") {
      if (isPortal) return fail("Ação exclusiva da equipe interna.", 403);
      const { data: c } = await db.from("clinical_cases").select("*").eq("id", b.case_id).maybeSingle();
      if (!c) return fail("Caso não encontrado.", 404);
      const { data: pending } = await db.from("clinical_case_media").select("*").eq("case_id", b.case_id).eq("status", "completed").eq("drive_status", "pendente").limit(25);
      let done = 0; let lastError: string | null = null;
      for (const m of pending ?? []) { const r = await syncToDrive(c, m); if (r.ok) done++; else lastError = r.error ?? null; }
      return json({ ok: true, synced: done, pending: (pending ?? []).length - done, error: lastError, ...(await present(b.case_id, who)) });
    }
    if (b.action === "catalog_search") {
      const term = b.q.replace(/[%,()]/g, " ");
      // Sem texto: devolve o portfólio inteiro, agrupado pela etapa do catálogo, para seleção em lista.
      let query = db.from("system_a_catalog").select("id, name, category, product_category, product_subcategory, image_url, canonical_url, extra_data")
        .eq("active", true).in("category", ["product", "resin", "Resinas", "consumables", "Serviços"]);
      if (term.trim().length >= 2) query = query.or(`name.ilike.%${term}%,product_category.ilike.%${term}%,product_subcategory.ilike.%${term}%`);
      const { data } = await query.order("product_category").order("name").limit(term.trim().length >= 2 ? 20 : 500);
      return json({ ok: true, products: (data ?? []).map((p: any) => ({ id: p.id, name: p.name, brand: p.extra_data?.brand ?? p.extra_data?.marca ?? null, category: p.product_subcategory || p.product_category || null, group: p.product_category || "Outros", image_url: p.image_url ?? null, url: p.canonical_url ?? null })) });
    }
    if (b.action === "seo_suggest") {
      if (!(await canAccessCase(b.id, who))) return fail("Você não tem permissão para abrir este caso.", 403);
      const full = await loadCase(b.id);
      if (!full) return fail("Caso não encontrado.", 404);
      const { c } = full;
      const doc = ccDocumentedFollowup(c.dates, full.followups);
      const products = ccConsolidateProducts(full.steps).map((p) => p.name);
      const tags = Array.from(new Set([c.specialty, c.procedure_name, c.clinical_application, ...products].filter(Boolean).map((t: string) => t.trim()))).slice(0, 12);
      const faq = (q: string, a: unknown) => (String(a ?? "").trim() ? { question: q, answer: String(a).trim() } : null);
      const faqs = [
        faq("Qual era a condição clínica inicial?", c.initial?.condicao || c.initial?.diagnostico), faq("Qual era a queixa principal do paciente?", c.initial?.queixa),
        faq("Qual tratamento foi realizado?", c.planning?.plano || c.procedure_name), faq("Quais materiais e tecnologias foram utilizados?", products.join(", ")),
        faq("Quantas sessões foram necessárias?", c.sessions ? `${c.sessions} ${c.sessions === 1 ? "sessão" : "sessões"}.` : ""),
        faq("Quais resultados foram observados?", c.result?.descricao), faq("Qual é o período de acompanhamento documentado?", doc.label ? `${doc.label}, com base na última avaliação registrada.` : ""),
        faq("Houve intercorrências ou limitações?", c.result?.intercorrencias || c.result?.limitacoes),
      ].filter(Boolean);
      return json({ ok: true, seo: { seo_title: `${c.title}`.slice(0, 70), slug: c.slug || ccSlug(c.title), meta_description: ccMetaDescription({ title: c.title, specialty: c.specialty, procedure: c.procedure_name }, doc.label), summary: String(c.result?.descricao || c.initial?.queixa || "").slice(0, 280), tags, og_title: c.title, og_description: ccMetaDescription({ title: c.title, specialty: c.specialty, procedure: c.procedure_name }, doc.label) }, faqs });
    }
    if (b.action === "set_status") return await setStatus(b, who);
    if (b.action === "folders_sync") {
      if (isPortal || !who.admin) return fail("Somente administradores organizam as pastas de todos os profissionais.", 403);
      const { data: members } = await db.from("beyond_digital_members").select("lead_id").limit(5000);
      const { data: profs } = await db.from("lia_attendances").select("id").is("merged_into", null).not("prof_updated_at", "is", null).eq("is_test", false).limit(5000);
      const { data: canon } = await db.from("lia_attendances").select("id").in("id", (members ?? []).map((m: any) => m.lead_id).slice(0, 900)).is("merged_into", null).eq("is_test", false);
      const all = Array.from(new Set([...(profs ?? []).map((p: any) => p.id), ...(canon ?? []).map((p: any) => p.id)])).sort();
      const batch = all.slice(b.cursor, b.cursor + b.limit);
      const out = { total: all.length, processed: 0, created: 0, linked: 0, errors: [] as { lead_id: string; error: string }[] };
      for (const leadId of batch) {
        try { const r = await ensureProfessionalFolders(leadId); out.processed++; if (r.created) out.created++; else out.linked++; }
        catch (e) { out.errors.push({ lead_id: leadId, error: e instanceof Error ? e.message.slice(0, 200) : "erro" }); }
      }
      const next = b.cursor + batch.length;
      return json({ ok: true, ...out, next_cursor: next < all.length ? next : null });
    }
    return fail("Ação desconhecida.");
  } catch (e) {
    console.error("[clinical-cases]", e);
    return fail("Não foi possível concluir agora. Tente novamente.", 500);
  }
});
