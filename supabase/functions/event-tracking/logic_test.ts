import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { BodySchema } from "./logic.ts";

const E = "1987fd7b-7a9f-4e57-975f-b3330ae3a133", F = "315a64ed-b230-4e67-8549-35b7594c4b2c";

Deno.test("criação aceita os 17 canais e pede ao menos link ou QR Code", () => {
  for (const channel of ["grupos_whatsapp", "whatsapp_individual", "instagram", "facebook", "linkedin", "email", "site", "ecommerce", "midia_paga", "palestrante", "kol", "distribuidor", "vendedor", "impresso", "bancada", "testeira_led", "outro"]) {
    assert(BodySchema.safeParse({ action: "create", event_id: E, form_id: F, channel, kinds: ["link", "qr"] }).success, channel);
  }
  assert(!BodySchema.safeParse({ action: "create", event_id: E, form_id: F, channel: "instagram", kinds: [] }).success);
  assert(!BodySchema.safeParse({ action: "create", event_id: E, form_id: F, channel: "tiktok", kinds: ["link"] }).success);
});

Deno.test("destino padrão é o formulário; identificadores inválidos são recusados", () => {
  const ok = BodySchema.parse({ action: "create", event_id: E, form_id: F, channel: "kol", kinds: ["qr"] });
  assertEquals(ok.action === "create" && ok.target, "form");
  assert(!BodySchema.safeParse({ action: "overview", event_id: "x" }).success);
  assert(!BodySchema.safeParse({ action: "archive", event_id: E, link_id: "x", archived: true }).success);
});
