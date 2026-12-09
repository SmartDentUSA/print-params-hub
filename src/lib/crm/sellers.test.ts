import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSellerAccess } from "./sellers.ts";

test("mantém os dados atuais da lista de vendedores", () => {
  assert.deepEqual(normalizeSellerAccess({ sellers: [{
    id: "a", name: "Ana", role: "cs", enabled: true, has_owner_code: false,
    open_deals: 12, email: "ana@example.com", phone_end: "4142",
  }] }), [{
    id: "a", name: "Ana", role: "cs", enabled: true, has_owner_code: false,
    open_deals: 12, email: "ana@example.com", phone_end: "4142",
  }]);
});

test("aceita a resposta antiga da equipe sem quebrar a aba Vendedores", () => {
  assert.deepEqual(normalizeSellerAccess({ sellers: [{
    id: "b", nome_completo: "Daniel", role: "vendedor", crm_enabled: true,
    piperun_owner_id: "102594", whatsapp_number: "+55 16 97406-5841", email: null,
  }] }), [{
    id: "b", name: "Daniel", role: "vendedor", enabled: true, has_owner_code: true,
    open_deals: 0, email: null, phone_end: "5841",
  }]);
});

test("converte resposta incompleta em erro tratável pela própria aba", () => {
  assert.throws(() => normalizeSellerAccess({ ok: true }), /formato inesperado/);
  assert.throws(() => normalizeSellerAccess({ sellers: [{ nome_completo: "Sem id" }] }), /sem identificação/);
});
