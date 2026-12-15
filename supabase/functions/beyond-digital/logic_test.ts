import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { AdminSchema, PublicSchema, canSelectMedia, checkFile, isOpen, matchIdentity, mediaFilename, participantFolderName } from "./logic.ts";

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
  const base = { action: "participate", name: "Ana Souza", phone: "11999990000", email: "Ana@X.com", term_version: 1 };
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
  assert(AdminSchema.safeParse({ action: "admin_limits", event_id: E, max_files: 10, photo_max_mb: 15, video_max_mb: 200 }).success);
  assert(!AdminSchema.safeParse({ action: "admin_limits", event_id: E, max_files: 0, photo_max_mb: 15, video_max_mb: 200 }).success);
  assert(!AdminSchema.safeParse({ action: "admin_limits", event_id: E, max_files: 10, photo_max_mb: 15, video_max_mb: 5000 }).success);
});
