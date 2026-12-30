import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isProtectedLeadColumn, publicMayWrite } from "./lead-public-fields.ts";

Deno.test("visitante não grava campos internos, financeiros ou de parceiros", () => {
  for (const k of ["piperun_id", "piperun_owner_id", "ltv_total", "is_kol", "prof_kol_commissions", "merged_into", "stripe_customer_id", "omie_score", "intelligence_score_total", "equip_scanner_serial", "lia_assign_lock_at", "do_not_contact", "status_oportunidade", "valor_oportunidade", "id_cliente_smart", "sellflux_custom_fields", "tags_crm", "motivo_perda", "proprietario_lead_crm", "temperatura_lead"]) {
    assertEquals(isProtectedLeadColumn(k), true, k);
    assertEquals(publicMayWrite(k, new Set()), false, k);
  }
});
Deno.test("respostas normais de formulário seguem aceitas", () => {
  for (const k of ["area_atuacao", "especialidade", "cidade", "uf", "empresa_cnpj", "empresa_cidade", "sdr_scanner_interesse", "sdr_scanner_bancada_score", "equip_scanner", "instagram", "event_id", "event_consultant_team_member_id", "produto_interesse", "tem_impressora", "pessoa_cpf"]) {
    assertEquals(publicMayWrite(k, new Set()), true, k);
  }
});
Deno.test("campo protegido só passa quando o próprio formulário o pede", () => {
  assertEquals(publicMayWrite("codigo_contrato", new Set(["codigo_contrato"])), true);
  assertEquals(publicMayWrite("codigo_contrato", new Set(["cidade"])), false);
});
