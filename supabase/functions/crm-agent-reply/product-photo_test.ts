import { assertEquals } from "jsr:@std/assert@1";
import { loadLinkedResinPhoto, sendResinPhoto, echoContents, isPhotoCaption, photoRecord } from "./product-photo.ts";

const url = "https://okeogjgqijbfkudfjadz.supabase.co/storage/v1/object/public/catalog-images/products/bite.png";
const resin = { name: "Bite Splint +Flex", category: "resin", image_url: url };
const database = (product: any, resins: any[] = []) => ({ from(table: string) {
  const b: any = { select: () => b, eq: () => b, limit: async () => ({ data: resins }), maybeSingle: async () => ({ data: product }) }; return b;
} });
Deno.test("Store link sends exact catalog resin photo, never a generic store preview", async () => {
  assertEquals(await loadLinkedResinPhoto(database(resin), "bite", "🌐 https://loja.smartdent.com.br/"), { url, name: resin.name });
  assertEquals(await loadLinkedResinPhoto(database(resin), null, "https://loja.smartdent.com.br/"), null);
  assertEquals(await loadLinkedResinPhoto(database(resin), "bite", "A resina rende 66 placas."), null);
  assertEquals(await loadLinkedResinPhoto(database({ ...resin, category: "product" }), "scanner", "https://loja.smartdent.com.br/"), null);
});
Deno.test("Missing catalog photo uses only a unique linked resin; private and unsafe images are rejected", async () => {
  assertEquals(await loadLinkedResinPhoto(database({ ...resin, image_url: null }, [{ image_url: url }]), "bite", "https://loja.smartdent.com.br/"), { url, name: resin.name });
  for (const image_url of ["http://example.com/image.png", "https://example.com/image.png", "https://okeogjgqijbfkudfjadz.supabase.co/storage/v1/object/sign/private/image.png"]) {
    assertEquals(await loadLinkedResinPhoto(database({ ...resin, image_url }), "bite", "https://loja.smartdent.com.br/"), null);
  }
  assertEquals(await loadLinkedResinPhoto(database({ ...resin, image_url: null }, [{ image_url: url }, { image_url: url }]), "bite", "https://loja.smartdent.com.br/"), null);
});
Deno.test("Photo delivery records success only; media failure allows normal text delivery", async () => {
  const sent: string[] = [], records: string[] = [];
  assertEquals(await sendResinPhoto({ url, name: resin.name }, async (u, caption) => { sent.push(u, caption); return { ok: true }; }, async (s) => { records.push(s); }), true);
  assertEquals(sent, [url, "🧴 Bite Splint +Flex"]);
  assertEquals(records, ["[Foto do catálogo: Bite Splint +Flex]"]);
  assertEquals(await sendResinPhoto({ url, name: resin.name }, async () => { throw new Error("media failed"); }, async (s) => { records.push(s); }), false);
  assertEquals(records.length, 1);
});
Deno.test("a foto do catálogo enviada pelo SDR é reconhecida como mensagem dele, não como pessoa assumindo", () => {
  const caption = "🧴 Resina 3D Smart Print Bio Bite Splint +Flex";
  assertEquals(isPhotoCaption(caption), true);
  assertEquals(echoContents(caption).includes(photoRecord("Resina 3D Smart Print Bio Bite Splint +Flex")), true);
  assertEquals(echoContents("Oi, tudo bem?"), ["Oi, tudo bem?"]);
});
