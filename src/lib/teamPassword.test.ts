import { test } from "node:test";
import assert from "node:assert/strict";
import { newPasswordError } from "./teamPassword.ts";

test("nova senha precisa de 8 caracteres", () => {
  assert.equal(typeof newPasswordError("abc123"), "string");
  assert.equal(newPasswordError("abc12345"), null);
});
test("nova senha não pode ser a senha inicial", () => {
  assert.equal(typeof newPasswordError("mudar@123"), "string");
  assert.equal(typeof newPasswordError("Mudar@123"), "string");
});
test("confirmação precisa ser igual", () => {
  assert.equal(typeof newPasswordError("abc12345", "abc12346"), "string");
  assert.equal(newPasswordError("abc12345", "abc12345"), null);
});
