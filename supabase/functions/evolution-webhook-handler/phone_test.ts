import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { inboundPhone } from "./phone.ts";

Deno.test("LID sem mapeamento não vira telefone: fica cru e sem phone_normalized", () => {
  assertEquals(inboundPhone("1980013531349", false), { phone: "1980013531349", normalized: null });
});

Deno.test("telefone real ganha 55 só quando falta", () => {
  assertEquals(inboundPhone("19992612348", true), { phone: "5519992612348", normalized: "992612348" });
  assertEquals(inboundPhone("5519992612348", true), { phone: "5519992612348", normalized: "992612348" });
});
