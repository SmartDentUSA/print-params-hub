import { assertEquals } from "https://deno.land/std@0.224.0/testing/asserts.ts";
import { selectOrganizationOpenVendasDeal, type OrganizationVendasDeal } from "./organization-golden-rule.ts";

const LUCAS_LEAD = "6976cd2d-4784-402e-ba63-63423711e726";
const JANAINA_LEAD = "7294d0c4-7b3f-434e-8bcc-4c30e8da9183";
const COMPANY = "af10f03c-64f4-46d3-93fa-11a9ae3a5415";

function deal(patch: Partial<OrganizationVendasDeal> = {}): OrganizationVendasDeal {
  return {
    piperun_deal_id: "66413777",
    lead_id: LUCAS_LEAD,
    company_id: COMPANY,
    owner_id: 47802,
    owner_name: "Lucas Silva",
    stage_id: 99293,
    stage_name: "Sem contato",
    status: "aberta",
    pipeline_id: 18784,
    is_deleted: false,
    piperun_created_at: "2026-12-10T11:16:40Z",
    created_at: "2026-12-10T14:16:41Z",
    ...patch,
  };
}

Deno.test("caso JMB: o novo contato não pode criar Vendas enquanto o negócio do Lucas estava aberto", () => {
  const rows = [
    deal(),
    deal({ piperun_deal_id: "66452815", lead_id: JANAINA_LEAD, owner_id: 51616, owner_name: "Janaina Santos", stage_id: 448526, stage_name: "Negociação", piperun_created_at: "2026-12-11T09:59:08Z" }),
  ];
  const preserved = selectOrganizationOpenVendasDeal(rows, { excludeLeadId: JANAINA_LEAD, excludeDealId: "66452815" });
  assertEquals(preserved?.piperun_deal_id, "66413777");
  assertEquals(preserved?.owner_name, "Lucas Silva");
});

Deno.test("CS, Estagnados, ganhos, perdidos e excluídos não bloqueiam outro contato", () => {
  const rows = [
    deal({ pipeline_id: 83896, status: "ganha" }),
    deal({ piperun_deal_id: "2", pipeline_id: 72938 }),
    deal({ piperun_deal_id: "3", status: "perdida" }),
    deal({ piperun_deal_id: "4", is_deleted: true }),
  ];
  assertEquals(selectOrganizationOpenVendasDeal(rows, { excludeLeadId: JANAINA_LEAD }), null);
});

Deno.test("a exceção explícita não é decidida pela seleção e o atendimento mais antigo é preservado", () => {
  const rows = [
    deal({ piperun_deal_id: "novo", lead_id: "outro-contato", piperun_created_at: "2026-12-11T09:59:08Z" }),
    deal(),
  ];
  assertEquals(selectOrganizationOpenVendasDeal(rows, { excludeLeadId: JANAINA_LEAD })?.piperun_deal_id, "66413777");
});
