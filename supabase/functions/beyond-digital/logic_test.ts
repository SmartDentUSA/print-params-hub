import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { AdminSchema, PublicSchema, buildProfessionalDirectory, canSelectMedia, checkFile, checkMediaPurpose, isOpen, matchIdentity, mediaFilename, participantFolderName } from "./logic.ts";

const L = { max_files: 10, photo_max_mb: 15, video_max_mb: 200 };
const MB = 1024 * 1024;

Deno.test("fotos JPG/PNG/HEIC até 15 MB e vídeos MP4/MOV até 200 MB", () => {
  assertEquals(checkFile("image/jpeg", 15 * MB, L), { ok: true, kind: "photo", ext: "jpg" });
  assertEquals(checkFile("image/heic", MB, L), { ok: true, kind: "photo", ext: "heic" });
  assertEquals(checkFile("video/quicktime", 200 * MB, L), { ok: true, kind: "video", ext: "mov" });
  assert(!checkFile("image/jpeg", 15 * MB + 1, L).ok);
  assert(!checkFile("video/mp4", 200 * MB + 1, L).ok);
  assert(!checkFile("application/pdf", MB, L).ok);
  assert(!checkFile("image/webp", MB, L).ok);
  assert(!checkFile("image/png", 0, L).ok);
});

Deno.test("identificação liga ao cadastro existente sem depender do que o visitante vê", () => {
  const leads = [{ id: "a", email: "outro@x.com" }, { id: "b", email: "Ana@X.com" }];
  assertEquals(matchIdentity(leads, null, "ana@x.com"), { leadId: "b", match: "telefone_e_email" });
  assertEquals(matchIdentity(leads, "z", "nova@x.com"), { leadId: "a", match: "telefone" });
  assertEquals(matchIdentity([], "z", "ana@x.com"), { leadId: "z", match: "email" });
  assertEquals(matchIdentity([], null, "ana@x.com"), { leadId: null, match: "novo" });
});

Deno.test("participação exige autorização de imagem marcada e dados válidos", () => {
  const base = { action: "participate", name: "Ana Souza", phone: "11999990000", email: "Ana@X.com", instagram: "@ana.souza", identity_token: "a".repeat(64), identity_session_id: "1987fd7b-7a9f-4e57-975f-b3330ae3a133", term_version: 1 };
  assert(!PublicSchema.safeParse(base).success);
  assert(!PublicSchema.safeParse({ ...base, consent: false }).success);
  const ok = PublicSchema.parse({ ...base, consent: true });
  assertEquals(ok.action === "participate" && ok.email, "ana@x.com");
  assert(!PublicSchema.safeParse({ ...base, consent: true, email: "x" }).success);
  assert(!PublicSchema.safeParse({ ...base, consent: true, name: "A" }).success);
});

Deno.test("página só abre com publicação homologada e termo aprovado", () => {
  assert(!isOpen({ published: false, homologated_at: null }, { version: 1 }));
  assert(!isOpen({ published: true, homologated_at: null }, { version: 1 }));
  assert(!isOpen({ published: true, homologated_at: "2027-01-01" }, null));
  assert(isOpen({ published: true, homologated_at: "2027-01-01" }, { version: 1 }));
});

Deno.test("Instagram é obrigatório e aceita usuário com ou sem arroba", () => {
  const base = { action: "participate", name: "Ana Souza", phone: "11999990000", email: "ana@x.com", identity_token: "a".repeat(64), identity_session_id: "1987fd7b-7a9f-4e57-975f-b3330ae3a133", term_version: 1, consent: true };
  for (const instagram of [undefined, "", "  "]) {
    assert(!PublicSchema.safeParse({ ...base, instagram }).success);
  }
  for (const instagram of ["@Ana.Souza", "ana.souza"]) {
    const parsed = PublicSchema.parse({ ...base, instagram });
    assertEquals(parsed.action === "participate" && parsed.instagram, "@ana.souza");
  }
  assert(!PublicSchema.safeParse({ ...base, instagram: "usuario com espaços" }).success);
  assert(!PublicSchema.safeParse({ ...base, instagram: "https://instagram.com/ana" }).success);
});

Deno.test("mídia só é selecionada com participação e mídia aprovadas e autorização válida", () => {
  const p = { status: "aprovada", consent_revoked_at: null, is_preview: false, term_status: "aprovado" };
  assertEquals(canSelectMedia(p, "aprovada"), null);
  assert(canSelectMedia(p, "pendente"));
  assert(canSelectMedia({ ...p, status: "recebida" }, "aprovada"));
  assert(canSelectMedia({ ...p, consent_revoked_at: "2027-02-01" }, "aprovada"));
  assert(canSelectMedia({ ...p, is_preview: true }, "aprovada"));
  assert(canSelectMedia({ ...p, term_status: "rascunho" }, "aprovada"));
});

Deno.test("pasta e arquivos no Drive têm nomes definidos pelo servidor", () => {
  assertEquals(participantFolderName("Ana Souza Ávila", "1234abcd-0000-0000-0000-000000000000", "2027-01-27T10:00:00Z"), "2027-01-27 - ANA_SOUZA_AVILA - 1234abcd");
  assertEquals(mediaFilename("Ana Souza", "photo", 3, "jpg"), "03_FOTO_ANA_SOUZA.jpg");
  assertEquals(mediaFilename("../../x", "video", 12, "mp4"), "12_VIDEO_X.mp4");
});

Deno.test("limites administrativos ficam dentro de faixas seguras", () => {
  const E = "1987fd7b-7a9f-4e57-975f-b3330ae3a133";
  assert(AdminSchema.safeParse({ action: "admin_events" }).success);
  assert(AdminSchema.safeParse({ action: "admin_limits", event_id: E, max_files: 10, photo_max_mb: 15, video_max_mb: 200 }).success);
  assert(!AdminSchema.safeParse({ action: "admin_limits", event_id: E, max_files: 0, photo_max_mb: 15, video_max_mb: 200 }).success);
  assert(!AdminSchema.safeParse({ action: "admin_limits", event_id: E, max_files: 10, photo_max_mb: 15, video_max_mb: 5000 }).success);
});

Deno.test("profissional aparece uma única vez e usa o nome público do cadastro", () => {
  const directory = buildProfessionalDirectory(
    [{ lead_id: "lead-1", joined_at: "2027-01-20T10:00:00Z" }],
    [{ id: "lead-1", nome: "Nome Cadastral", prof_display_name: "Dra. Ana", email: "ana@x.com", telefone_normalized: "5511999990000", prof_photo_url: null, prof_cro: "12345", area_atuacao: "Dentística", especialidade: "Digital", prof_updated_at: "2027-01-01T10:00:00Z" }],
    [
      { id: "part-1", lead_id: "lead-1", participant_name: "Nome Cadastral", participant_phone: null, participant_email: null, status: "recebida", is_preview: false, created_at: "2027-01-20T10:00:00Z" },
      { id: "part-2", lead_id: "lead-1", participant_name: "Nome Cadastral", participant_phone: null, participant_email: null, status: "aprovada", is_preview: false, created_at: "2027-01-21T10:00:00Z" },
    ],
  );
  assertEquals(directory.length, 1);
  assertEquals(directory[0].name, "Dra. Ana");
  assertEquals(directory[0].participation_count, 2);
  assertEquals(directory[0].approved_count, 1);
  assertEquals(directory[0].last_status, "aprovada");
  assertEquals(directory[0].is_partner, true);
});

Deno.test("teste da equipe não infla as participações reais do profissional", () => {
  const directory = buildProfessionalDirectory([], [], [
    { id: "part-teste", lead_id: "lead-teste", participant_name: "Teste", participant_phone: null, participant_email: null, status: "aprovada", is_preview: true, created_at: "2027-01-21T10:00:00Z" },
  ]);
  assertEquals(directory[0].participation_count, 0);
  assertEquals(directory[0].approved_count, 0);
  assertEquals(directory[0].preview_count, 1);
});

Deno.test("participação exige confirmação do WhatsApp e preserva campos profissionais editados", () => {
  const base = { action: "participate", name: "Ana Souza", phone: "11999990000", email: "ana@x.com", instagram: "@ana", consent: true, term_version: 1 };
  assert(!PublicSchema.safeParse(base).success);
  const result = PublicSchema.parse({ ...base, identity_token: "a".repeat(64), identity_session_id: "1987fd7b-7a9f-4e57-975f-b3330ae3a133", area_atuacao: "EDUCAÇÃO", especialidade: "DENTÍSTICA" });
  assertEquals(result.action === "participate" && result.area_atuacao, "EDUCAÇÃO");
  assertEquals(result.action === "participate" && result.especialidade, "DENTÍSTICA");
});
Deno.test("caso clínico é opcional e aceita somente as sete etapas informadas", () => {
  const base = { action: "participate", name: "Ana Souza", phone: "11999990000", email: "ana@x.com", instagram: "@ana", identity_token: "a".repeat(64), identity_session_id: "1987fd7b-7a9f-4e57-975f-b3330ae3a133", consent: true, term_version: 1 };
  const empty = PublicSchema.parse(base);
  assertEquals(empty.action === "participate" && empty.case_planning, "");
  assertEquals(empty.action === "participate" && empty.case_workflow_stage, "");
  const filled = PublicSchema.parse({ ...base, case_planning: "Planejamento digital do tratamento.", case_workflow_stage: "planejamento_cad", case_files_planned: 2, files_planned: 2 });
  assertEquals(filled.action === "participate" && filled.case_workflow_stage, "planejamento_cad");
  assert(!PublicSchema.safeParse({ ...base, case_workflow_stage: "etapa_inventada" }).success);
  assert(!PublicSchema.safeParse({ ...base, case_files_planned: 3 }).success);
});

Deno.test("fotos de antes e depois são identificadas e não aceitam vídeo", () => {
  assertEquals(checkMediaPurpose("case_before", "photo"), null);
  assertEquals(checkMediaPurpose("case_after", "photo"), null);
  assert(checkMediaPurpose("case_before", "video"));
  assertEquals(mediaFilename("Ana Souza", "photo", 2, "jpg", "case_before"), "02_CASO_ANTES_ANA_SOUZA.jpg");
  assertEquals(mediaFilename("Ana Souza", "photo", 3, "jpg", "case_after"), "03_CASO_DEPOIS_ANA_SOUZA.jpg");
  const prepared = PublicSchema.parse({ action: "upload_prepare", participation_id: "1987fd7b-7a9f-4e57-975f-b3330ae3a133", token: "a".repeat(48), filename: "antes.jpg", mime_type: "image/jpeg", size_bytes: 1000, purpose: "case_before" });
  assertEquals(prepared.action === "upload_prepare" && prepared.purpose, "case_before");
});

Deno.test("código de WhatsApp exige seis dígitos e sessão válida", () => {
  const base = { action: "verify_code", phone: "11999990000", session_id: "1987fd7b-7a9f-4e57-975f-b3330ae3a133" };
  assert(PublicSchema.safeParse({ ...base, code: "123456" }).success);
  assert(!PublicSchema.safeParse({ ...base, code: "123" }).success);
  assert(!PublicSchema.safeParse({ ...base, code: "abcdef" }).success);
  assert(!PublicSchema.safeParse({ ...base, code: "123456", session_id: "x" }).success);
});
