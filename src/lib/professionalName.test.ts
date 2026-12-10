import { test } from "node:test";
import assert from "node:assert/strict";
import { professionalNameFields } from "./professionalName";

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