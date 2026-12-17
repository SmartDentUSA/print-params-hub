import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { captureReplyWindow, DAILY_REPORT_TITLE, isSystemNotice } from "./system-notices.ts";

Deno.test("resumo diário enviado pelo número oficial não é uma pessoa respondendo", () => {
  assertEquals(isSystemNotice(`${DAILY_REPORT_TITLE} · 16/12/2026\n\n👥 *Leads hoje:* 9`), true);
  assertEquals(isSystemNotice("Oi Danilo, aqui é a Daniele, posso te ajudar?"), false);
  assertEquals(isSystemNotice(null), false);
});

Deno.test("resposta da captura AUTO só vale logo depois da última movimentação da captura", () => {
  const now = new Date("2026-12-16T20:00:00Z");
  assertEquals(captureReplyWindow("2026-12-16T19:58:00Z", now), true);
  assertEquals(captureReplyWindow("2026-12-16T19:40:00Z", now), false);
  assertEquals(captureReplyWindow(null, now), false);
});
