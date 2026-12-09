import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { newPasswordError } from "./password.ts";

Deno.test("nova senha: mínimo de 8 caracteres", () => {
  assertEquals(typeof newPasswordError("abc123"), "string");
  assertEquals(newPasswordError("abc12345"), null);
});
Deno.test("nova senha: não pode repetir a senha inicial", () => {
  assertEquals(typeof newPasswordError("mudar@123"), "string");
  assertEquals(typeof newPasswordError("MUDAR@123"), "string");
});
Deno.test("nova senha: limite de 72 caracteres e valor ausente", () => {
  assertEquals(typeof newPasswordError("a".repeat(73)), "string");
  assertEquals(typeof newPasswordError(undefined), "string");
});
