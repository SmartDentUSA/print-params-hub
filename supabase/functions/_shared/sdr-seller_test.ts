import { assertEquals } from "jsr:@std/assert@1";
import { sellerForDeal, type AssignedSeller } from "./sdr-seller.ts";

const m = (nome: string, code: string | null): AssignedSeller => ({ id: nome, nome_completo: nome, email: null, whatsapp_number: "5516900000000", piperun_owner_id: code });
const team = [m("Evandro Silva", "33626"), m("Daniele Oliveira", "79280"), m("Distribuidor de Leads", "1")];

Deno.test("vendedor é o dono do negócio aberto, não um dono antigo do cadastro", () => {
  assertEquals(sellerForDeal({ owner_id: 79280, owner_name: "Daniele Oliveira" }, team)?.nome_completo, "Daniele Oliveira");
  // código vale mais que o nome
  assertEquals(sellerForDeal({ owner_id: "33626", owner_name: "Daniele Oliveira" }, team)?.nome_completo, "Evandro Silva");
  // nome só quando o negócio não tem código
  assertEquals(sellerForDeal({ owner_id: null, owner_name: "daniele  oliveira" }, team)?.nome_completo, "Daniele Oliveira");
  assertEquals(sellerForDeal({ owner_id: "999", owner_name: "Daniele Oliveira" }, team), null);
  assertEquals(sellerForDeal({ owner_id: "1" }, team), null);
  assertEquals(sellerForDeal(null, team), null);
});
