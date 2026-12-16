import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { boardContact } from "./board-contact.ts";

Deno.test("card shows latest conversion instead of first touch and preserves professional fields", () => {
  assertEquals(boardContact({ origem_primeiro_contato: "Feira", origem_campanha: "Campanha", area_atuacao: "Odontologia", especialidade: "Implantodontia", tem_scanner: "Sim", tem_impressora: "Não" }), {
    origem_lead: "Campanha", area_atuacao: "Odontologia", especialidade: "Implantodontia", tem_scanner: "Sim", tem_impressora: "Não",
    scanner_marca: null, equip_scanner: null, impressora_modelo: null, equip_impressora: null,
    lead_status: null, omie_ultima_compra: null, ltv_total: null,
  });
});
Deno.test("Alex card shows the store conversion, not the integration origin", () => {
  assertEquals(boardContact({ origem_primeiro_contato: "piperun_webhook", origem_campanha: "# - [CHATLOJA] - Oportunidade", form_name: "# - [CHATLOJA] - Oportunidade", source: "form" }).origem_lead, "# - [CHATLOJA] - Oportunidade");
});
Deno.test("conversion falls back to form then PipeRun name, never first touch or technical source", () => {
  assertEquals(boardContact({ origem_campanha: " ", form_name: "Novo formulário", piperun_origin_name: "Anterior" }).origem_lead, "Novo formulário");
  assertEquals(boardContact({ origem_campanha: "unknown", form_name: "piperun_webhook", piperun_origin_name: "Campanha CRM" }).origem_lead, "Campanha CRM");
  assertEquals(boardContact({ origem_primeiro_contato: "Feira antiga", source: "piperun_webhook" }).origem_lead, null);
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