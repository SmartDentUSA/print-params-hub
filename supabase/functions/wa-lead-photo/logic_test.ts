import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { orderInstances, photoUrlOf, shouldCheck } from "./logic.ts";

const now = new Date("2026-12-16T17:00:00Z");
Deno.test("foto do lead: consulta uma vez, revê após 30 dias e espera 1 hora depois de falha", () => {
  assertEquals(shouldCheck(null, now), true);
  assertEquals(shouldCheck({ checked_at: "2026-12-01T00:00:00Z" }, now), false);
  assertEquals(shouldCheck({ checked_at: "2026-11-10T00:00:00Z" }, now), true);
  assertEquals(shouldCheck({ failed_at: "2026-12-16T16:30:00Z" }, now), false);
  assertEquals(shouldCheck({ failed_at: "2026-12-16T15:30:00Z" }, now), true);
  assertEquals(shouldCheck({ checked_at: "2026-12-16T16:59:00Z" }, now, true), true);
});
Deno.test("foto do lead: WhatsApps institucionais primeiro e só endereço https", () => {
  const order = orderInstances([{ evolution_instance_name: "x" }, { evolution_instance_name: "cs_principal" }, { evolution_instance_name: "y" }, { evolution_instance_name: "smartdent_marketing" }]);
  assertEquals(order.map((o) => o.evolution_instance_name), ["cs_principal", "smartdent_marketing", "x", "y"]);
  assertEquals(photoUrlOf({ profilePictureUrl: "https://pps.whatsapp.net/a.jpg" }), "https://pps.whatsapp.net/a.jpg");
  assertEquals(photoUrlOf({ profilePictureUrl: "http://x/a.jpg" }), null);
  assertEquals(photoUrlOf({ profilePictureUrl: null }), null);
});
