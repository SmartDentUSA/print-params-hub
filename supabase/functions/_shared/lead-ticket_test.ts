import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { signLeadTicket, verifyLeadTicket } from "./lead-ticket.ts";

Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "chave-de-teste");
const LEAD = "11111111-1111-1111-1111-111111111111";

Deno.test("comprovante vale para o próprio lead dentro do prazo", async () => {
  assert(await verifyLeadTicket(LEAD, await signLeadTicket(LEAD)));
});
Deno.test("comprovante de um lead não serve para outro", async () => {
  assertEquals(await verifyLeadTicket("22222222-2222-2222-2222-222222222222", await signLeadTicket(LEAD)), false);
});
Deno.test("comprovante vencido, adulterado ou ausente é recusado", async () => {
  const t = await signLeadTicket(LEAD, 60, Date.now() - 120_000);
  assertEquals(await verifyLeadTicket(LEAD, t), false);
  const ok = await signLeadTicket(LEAD);
  assertEquals(await verifyLeadTicket(LEAD, ok.slice(0, -1) + (ok.endsWith("0") ? "1" : "0")), false);
  assertEquals(await verifyLeadTicket(LEAD, `${Math.floor(Date.now() / 1000) + 99999}.${ok.split(".")[1]}`), false);
  assertEquals(await verifyLeadTicket(LEAD, undefined), false);
});
