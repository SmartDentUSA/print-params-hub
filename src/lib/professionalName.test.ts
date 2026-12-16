import { test } from "node:test";
import assert from "node:assert/strict";
import { professionalNameFields, professionalPublicName } from "./professionalName";

test("nome artístico não altera o nome original do lead com CNPJ", () => {
  const original = { nome: "Clínica Odontológica Ltda", empresa_cnpj: "12345678000190" };
  const fields = professionalNameFields(original.nome, " Dr. João Silva ", true);
  assert.equal(Object.prototype.hasOwnProperty.call(fields, "nome"), false);
  assert.deepEqual({ ...original, ...fields }, { ...original, prof_display_name: "Dr. João Silva" });
});

test("remover nome artístico limpa somente o nome público", () => {
  assert.deepEqual(professionalNameFields("Clínica Odontológica Ltda", "  ", true), { prof_display_name: null });
});

test("novo profissional mantém nome cadastral separado do nome artístico", () => {
  assert.deepEqual(professionalNameFields(" João da Silva ", " Dr. João ", false), {
    nome: "João da Silva", prof_display_name: "Dr. João",
  });
});

test("portal usa nome de guerra sem alterar razão social", () => {
  const profile = { nome: "ARTIFICIO PROTESE E PRODUTOS ODONTOLOGICOS LTDA", prof_display_name: "Franscisco Mello" };
  assert.equal(professionalPublicName(profile), "Franscisco Mello");
  assert.equal(profile.nome, "ARTIFICIO PROTESE E PRODUTOS ODONTOLOGICOS LTDA");
});

test("sem nome de guerra usa nome cadastral", () => {
  assert.equal(professionalPublicName({ nome: "Nome Cadastral", prof_display_name: "  " }), "Nome Cadastral");
});
