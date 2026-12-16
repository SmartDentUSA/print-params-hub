import { test } from "node:test";
import assert from "node:assert/strict";
import { professionalPortalUrl } from "./professionalPortalUrl";

test("compartilha o endereço www com nome público e preserva o acesso pessoal", () => {
  assert.equal(professionalPortalUrl("Franscisco Mello", "abc123"),
    "https://www.smartdent.com.br/kol/franscisco.m?acesso=abc123");
});
test("mantém credenciais distintas de profissionais homônimos e escapa o token", () => {
  assert.notEqual(professionalPortalUrl("João Silva", "um"), professionalPortalUrl("João Silva", "dois"));
  assert.equal(new URL(professionalPortalUrl("Dra. Érika Lima", "a+b&c")).searchParams.get("acesso"), "a+b&c");
});