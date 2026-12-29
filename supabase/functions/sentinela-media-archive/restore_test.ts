// Testes sintéticos da prova de restauração: nenhum dado real, nenhuma chamada a banco ou Drive.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { sha256Hex } from "./logic.ts";
import { decodeBase64InPlace, extractMedia, findBase64Fields, folderIsPrivate, judgeRestore, orderParts, type Part, splitLines } from "./restore.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const b64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const JPEG = new Uint8Array(5003).map((_, i) => i < 3 ? [0xff, 0xd8, 0xff][i] : (i * 13) % 256);
const ID = "11111111-1111-4111-8111-111111111111";
async function line(over: { media?: Uint8Array; declared?: string | null; extra?: Record<string, unknown>; asString?: boolean; id?: string; fileLength?: number; noB64?: boolean } = {}) {
  const media = over.media ?? JPEG;
  const sha = await sha256Hex(media);
  const declared = over.declared === undefined ? b64(new Uint8Array(sha.match(/../g)!.map((h) => parseInt(h, 16)))) : over.declared;
  const payload = {
    key: { id: "MSG1" }, pushName: "Fixture ção 😀",
    message: { imageMessage: { caption: 'texto com "aspas" e base64 no meio', fileSha256: declared ?? undefined, fileLength: String(over.fileLength ?? media.length), jpegThumbnail: "AAAA" }, ...(over.noB64 ? {} : { base64: b64(media) }) },
    ...over.extra,
  };
  return { bytes: enc(JSON.stringify({ id: over.id ?? ID, message_text: "olá", raw_payload: over.asString ? JSON.stringify(payload) : payload })), sha };
}
const judge = async (l: Uint8Array, expected: string | null, type = "image") => judgeRestore(extractMedia(l, type), ID, "MSG1", expected);

Deno.test("mídia completa na cópia: mesmos bytes do registro e hash do WhatsApp", async () => {
  const { bytes, sha } = await line();
  const v = await judge(bytes, sha);
  assertEquals([v.ok, v.media_sha256, v.media_bytes, v.declared_match, v.opened_as], [true, sha, JPEG.length, true, "jpeg"]);
});
Deno.test("conteúdo guardado como texto JSON dentro da linha também é lido", async () => {
  const { bytes, sha } = await line({ asString: true });
  assert((await judge(bytes, sha)).ok);
});
Deno.test("formato do banco (espaço depois dos dois-pontos) é lido", async () => {
  const { bytes, sha } = await line();
  const spaced = enc(new TextDecoder().decode(bytes).replace('"base64":"', '"base64": "'));
  assert((await judge(spaced, sha)).ok);
});
Deno.test("miniatura, URL e metadados sem os bytes não provam nada", async () => {
  const { bytes, sha } = await line({ noB64: true });
  const v = await judge(bytes, sha);
  assertEquals([v.ok, v.reason], [false, "cópia sem os bytes da mídia"]);
});
Deno.test("dois conteúdos de mídia na mesma linha: inconclusivo", async () => {
  const { bytes, sha } = await line({ extra: { base64: "QUJD" } });
  assertEquals((await judge(bytes, sha)).reason, "mais de um conteúdo de mídia na cópia (inconclusivo)");
});
Deno.test("bytes diferentes do registro atual reprovam", async () => {
  const { bytes } = await line();
  const v = await judge(bytes, "0".repeat(64));
  assertEquals([v.ok, v.reason], [false, "mídia da cópia difere do registro atual"]);
});
Deno.test("registro atual sem bytes não é comparável", async () => {
  const { bytes } = await line();
  assertEquals((await judge(bytes, null)).ok, false);
});
Deno.test("linha de outra mensagem reprova", async () => {
  const { bytes, sha } = await line({ id: "22222222-2222-4222-8222-222222222222" });
  assertEquals((await judge(bytes, sha)).reason, "linha da cópia pertence a outra mensagem");
});
Deno.test("base64 corrompido reprova", async () => {
  const { bytes, sha } = await line();
  const t = new TextDecoder().decode(bytes).replace('"base64":"', '"base64":"*');
  assertEquals((await judge(enc(t), sha)).ok, false);
});
Deno.test("sem hash do WhatsApp: só passa com assinatura válida e tamanho declarado", async () => {
  const good = await line({ declared: null });
  assert((await judge(good.bytes, good.sha)).ok);
  const cut = await line({ declared: null, fileLength: JPEG.length + 100 });
  assertEquals((await judge(cut.bytes, cut.sha)).reason, "não foi possível comprovar que o arquivo está completo");
  const junk = await line({ declared: null, media: new Uint8Array(300).fill(7) });
  assertEquals((await judge(junk.bytes, junk.sha)).ok, false);
});
Deno.test("hash declarado diferente e arquivo truncado reprova", async () => {
  const l = await line({ declared: b64(new Uint8Array(32).fill(1)), fileLength: 9 });
  assertEquals((await judge(l.bytes, l.sha)).ok, false);
});
Deno.test("decodificação no próprio buffer confere com a referência, em todos os restos", () => {
  for (const n of [1, 2, 3, 4, 5, 1000, 1001, 1002]) {
    const src = new Uint8Array(n).map((_, i) => (i * 31 + n) % 256);
    const buf = enc(`xx${b64(src).replace(/\//g, "\\/")}yy`);
    const out = decodeBase64InPlace(buf, 2, buf.length - 2);
    assertEquals(Array.from(out!), Array.from(src));
  }
  assertEquals(decodeBase64InPlace(enc("QUJ"), 0, 3)?.length, 2);
  assertEquals(decodeBase64InPlace(enc("Q"), 0, 1), null);
  assertEquals(decodeBase64InPlace(enc("QU=JD"), 0, 5), null);
});
Deno.test('"base64" como valor ou dentro de texto não é campo de mídia', () => {
  assertEquals(findBase64Fields(enc('{"encoding":"base64","t":"diz \\"base64\\" aqui"}')).length, 0);
});
Deno.test("fragmentos: completos e contíguos passam; buraco, falta de início ou de fim reprovam", async () => {
  const { bytes, sha } = await line({ media: new Uint8Array(9000).map((_, i) => i < 3 ? [0xff, 0xd8, 0xff][i] : i % 256) });
  const cut = [0, 3000, 7000, bytes.length];
  const part = (i: number, over: Partial<Part> = {}): Part => ({ drive_file_id: `f${i}`, expected_sha256: "x", fragment_offset: cut[i], fragment_next: cut[i + 1], is_last: i === 2, ...over });
  const o = orderParts([part(2), part(0), part(1)]);
  assert(o.ok);
  const joined = new Uint8Array(bytes.length);
  if (o.ok) o.parts.forEach((p) => joined.set(bytes.subarray(p.fragment_offset!, p.fragment_next!), p.fragment_offset!));
  assert((await judge(joined, sha)).ok);
  assertEquals(orderParts([part(0), part(2)]).ok, false);
  assertEquals(orderParts([part(1), part(2)]).ok, false);
  assertEquals(orderParts([part(0), part(1)]).ok, false);
  assertEquals(orderParts([part(0), part(1, { is_last: true }), part(2)]).ok, false);
  // fragmento faltando: a linha truncada não é lida como mídia
  assertEquals((await judge(bytes.slice(0, 7000), sha)).ok, false);
});
Deno.test("arquivo de linhas: separa sem copiar e ignora linhas vazias", async () => {
  const a = await line(); const b = await line({ id: "22222222-2222-4222-8222-222222222222" });
  const file = new Uint8Array([...a.bytes, 10, 10, ...b.bytes, 10]);
  const ls = splitLines(file);
  assertEquals(ls.length, 2);
  assert((await judge(ls[0], a.sha)).ok);
});
Deno.test("pasta nova: só o dono; link, domínio, grupo ou convidado não", () => {
  assert(folderIsPrivate([{ type: "user", role: "owner" }]));
  for (const p of [[], [{ type: "user", role: "owner" }, { type: "anyone", role: "reader" }], [{ type: "user", role: "owner" }, { type: "user", role: "reader" }], [{ type: "domain", role: "reader" }]]) assertEquals(folderIsPrivate(p), false);
});
