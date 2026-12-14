import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { boardContact } from "./board-contact.ts";

Deno.test("card preserves the lead origin and saved professional fields", () => {
  assertEquals(boardContact({ origem_primeiro_contato: "Feira", origem_campanha: "Campanha", area_atuacao: "Odontologia", especialidade: "Implantodontia", tem_scanner: "Sim", tem_impressora: "Não" }), {
    origem_lead: "Feira", area_atuacao: "Odontologia", especialidade: "Implantodontia", tem_scanner: "Sim", tem_impressora: "Não",
    scanner_marca: null, equip_scanner: null, impressora_modelo: null, equip_impressora: null,
    lead_status: null, omie_ultima_compra: null, ltv_total: null,
  });
});
Deno.test("missing ownership is unknown, explicit false stays false", () => {
  assertEquals(boardContact().tem_scanner, null);
  assertEquals(boardContact({ tem_scanner: false, tem_impressora: true }).tem_scanner, false);
  assertEquals(boardContact({ tem_scanner: false, tem_impressora: true }).tem_impressora, true);
});
Deno.test("board preserves declared scanner and printer labels for the header", () => {
  const contact = boardContact({ scanner_marca: "Medit i600", equip_scanner: "Medit", impressora_modelo: "CREALITY", tem_scanner: "Sim", tem_impressora: true });
  assertEquals(contact.scanner_marca, "Medit i600");
  assertEquals(contact.impressora_modelo, "CREALITY");
  assertEquals(contact.tem_impressora, true);
});