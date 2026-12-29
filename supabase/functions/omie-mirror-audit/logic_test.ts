import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { audit, digits } from "./logic.ts";

Deno.test("cruza cadastro do ERP com leads por código e documento", () => {
  const cpf = "11122233344", cnpj = "11222333000144", other = "55566677788";
  const r = audit(
    [{ code: 1, doc: cpf }, { code: 2, doc: cnpj }, { code: 3, doc: other }, { code: 4, doc: "" }],
    [
      { id: "a", code: 1, docs: [cpf], scoped: true },          // certo
      { id: "b", code: null, docs: [cnpj], scoped: true },      // documento no ERP, sem código
      { id: "c", code: 9, docs: [], scoped: false },            // código que não existe
      { id: "d", code: 2, docs: [cpf], scoped: false },         // código de outro documento
      { id: "e", code: null, docs: [], scoped: true },
    ],
    new Set([other]),
  );
  assertEquals(r.erp.clientes, 4);
  assertEquals(r.erp.com_lead_pelo_codigo, 2);
  assertEquals(r.erp.sem_lead, 2);
  assertEquals(r.erp.sem_lead_com_nota_fiscal, 1);
  assertEquals(r.erp.em_cs_ou_estagnados, 2);
  assertEquals(r.sistema_b.codigo_inexistente_no_erp, 1);
  assertEquals(r.sistema_b.codigo_de_outro_documento, 1);
  assertEquals(r.cs_estagnados.documento_no_erp_sem_codigo_no_lead, 1);
  assertEquals(r.cs_estagnados.sem_documento_e_sem_codigo, 1);
  assertEquals(digits("049.596.698-37"), "04959669837");
});
