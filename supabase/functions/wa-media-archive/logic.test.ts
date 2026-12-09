import { assertEquals } from "jsr:@std/assert@1";
import { expiresAt, shouldArchive } from "./logic.ts";

Deno.test("áudio recebido e enviado são guardados", () => {
  assertEquals(shouldArchive({ media_type: "audio", direction: "inbound", remote_jid: "5516999@s.whatsapp.net" }), true);
  assertEquals(shouldArchive({ media_type: "audio", direction: "outbound", remote_jid: "5516999@s.whatsapp.net" }), true);
});
Deno.test("imagem só é guardada quando recebida", () => {
  assertEquals(shouldArchive({ media_type: "image", direction: "inbound", remote_jid: "1@lid" }), true);
  assertEquals(shouldArchive({ media_type: "image", direction: "outbound", remote_jid: "1@lid" }), false);
});
Deno.test("grupos e outros tipos ficam de fora", () => {
  assertEquals(shouldArchive({ media_type: "audio", direction: "inbound", remote_jid: "123@g.us" }), false);
  assertEquals(shouldArchive({ media_type: "audio", direction: "inbound", is_group: true, remote_jid: "1@lid" }), false);
  assertEquals(shouldArchive({ media_type: "video", direction: "inbound", remote_jid: "1@lid" }), false);
});
Deno.test("o arquivo vence 90 dias depois da mensagem", () => {
  assertEquals(expiresAt("2026-12-09T12:00:00.000Z"), "2027-03-09T12:00:00.000Z");
});
