import { assertEquals } from "jsr:@std/assert@1";
import { sendActionLink } from "./link-button.ts";

Deno.test("meeting and group URLs are buttons with only their action text", async () => {
  for (const [label, url] of [["Entrar na reunião", "https://meet.google.com/xtt-yjvo-pgm"], ["Entrar no grupo", "https://chat.whatsapp.com/example"]]) {
    let sent: any;
    const recorded: string[] = [], texts: string[] = [];
    const body = `Toque para ${label.toLowerCase()}.`;
    assertEquals(await sendActionLink(body, label, url, { button: async (value) => { sent = value; return { ok: true }; }, record: async (value) => { recorded.push(value); }, text: async (value) => { texts.push(value); return true; } }), true);
    assertEquals(sent.action.parameters, { display_text: label, url });
    assertEquals(sent.body.text, body);
    assertEquals(recorded, [body]);
    assertEquals(texts, []);
  }
});
Deno.test("unsupported or failed button preserves the usable URL in text", async () => {
  for (const button of [undefined, async () => ({ ok: false }), async () => { throw new Error("send failed"); }]) {
    const texts: string[] = [];
    assertEquals(await sendActionLink("Entrar no grupo", "Entrar no grupo", "https://chat.whatsapp.com/example", { button, record: async () => {}, text: async (v) => { texts.push(v); return true; } }), true);
    assertEquals(texts, ["Entrar no grupo\nhttps://chat.whatsapp.com/example"]);
  }
});