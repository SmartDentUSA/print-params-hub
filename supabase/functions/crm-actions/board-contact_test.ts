import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { boardContact } from "./board-contact.ts";

Deno.test("card preserves the lead origin and saved professional fields", () => {
  assertEquals(boardContact({ origem_primeiro_contato: "Feira", origem_campanha: "Campanha", area_atuacao: "Odontologia", especialidade: "Implantodontia", tem_scanner: "Sim", tem_impressora: "Não" }), {
    origem_lead: "Feira", area_atuacao: "Odontologia", especialidade: "Implantodontia", tem_scanner: "Sim", tem_impressora: "Não",
  });
});
Deno.test("missing ownership is unknown, explicit false stays false", () => {
  assertEquals(boardContact().tem_scanner, null);
  assertEquals(boardContact({ tem_scanner: false, tem_impressora: true }).tem_scanner, false);
  assertEquals(boardContact({ tem_scanner: false, tem_impressora: true }).tem_impressora, true);
});