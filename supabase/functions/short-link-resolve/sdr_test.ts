import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { officialSdrUrl } from "./sdr.ts";

Deno.test("SDR link opens the official number with the exact catalog product and form", () => {
  const u = new URL(officialSdrUrl("+55 16 3419-4735", "Bite Splint", "Resina Bite Splint +Flex")!);
  assertEquals(u.origin + u.pathname, "https://wa.me/551634194735");
  assertEquals(u.searchParams.get("text"), "Olá! Quero saber mais sobre Resina Bite Splint +Flex. Vim de: Bite Splint.");
});
Deno.test("SDR link preserves e-mail origin without inventing a product", () => {
  const u = new URL(officialSdrUrl("551634194735", "BLACK26", null, "email")!);
  assertStringIncludes(u.searchParams.get("text")!, "os produtos da Smart Dent");
  assertStringIncludes(u.searchParams.get("text")!, "Canal: email.");
});
Deno.test("SDR link refuses invalid official phone and encodes text safely", () => {
  assertEquals(officialSdrUrl("", "x"), null);
  assertEquals(officialSdrUrl("123", "x"), null);
  const u = new URL(officialSdrUrl("551634194735", "A&B #1", "X + Y")!);
  assertEquals(u.searchParams.size, 1);
  assertStringIncludes(u.searchParams.get("text")!, "A&B #1");
});