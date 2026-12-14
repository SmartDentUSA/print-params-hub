import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { acceptanceText, isProposalToken, newProposalToken, proposalApprovalBlock, proposalLink, proposalTimelineRow, publicProposalView, responseBlock, sha256Hex, proposalContentVersion } from "./crm-proposal-link.ts";

Deno.test("customer response version changes with revised items but not openings", async () => {
  const version = await proposalContentVersion(P);
  assertEquals(await proposalContentVersion({ ...P, status: "visualizada", open_count: 4, updated_at: "later" }), version);
  assert(version !== await proposalContentVersion({ ...P, items: [{ ...P.items[0], quantity: 3, total: 1350 }] }));
});

const NOW = new Date("2026-12-10T15:00:00Z");
const P = {
  id: "p1", number: "SD-000010", status: "emitida", created_at: "2026-12-10T12:00:00Z", valid_until: "2026-12-20", contract_entity: "pf",
  party: { name: "Ana Souza", document: "12345678901", email: "ana@x.com", address: { city: "Limeira" } },
  items: [{ name: "Resina Vitality — 250 g · A2", sku: "RV", quantity: 2, list_price: 500, unit_price: 450, total: 900 }],
  totals: { total: 950, freight: 50 }, payment_method: "Boleto", installments: 3, public_token: "a".repeat(64),
};

Deno.test("link aponta para o site público e o token tem 64 hex", () => {
  const t = newProposalToken();
  assert(isProposalToken(t));
  assert(!isProposalToken("abc"));
  assertEquals(proposalLink("t"), "https://www.smartdent.com.br/proposta/t");
});

Deno.test("cliente só responde enquanto a proposta aguarda resposta", () => {
  assertEquals(responseBlock(P, "aceitar", { name: "Ana Souza" }, NOW), null);
  assertEquals(responseBlock({ ...P, status: "visualizada" }, "recusar", {}, NOW), null);
  for (const status of ["assinada", "recusada", "alteracao_solicitada"]) assert(responseBlock({ ...P, status }, "aceitar", { name: "Ana Souza" }, NOW)?.includes("já foi respondida"));
  assert(responseBlock({ ...P, status: "cancelada" }, "aceitar", { name: "Ana Souza" }, NOW)?.includes("não está mais disponível"));
});

Deno.test("aceite exige nome e proposta dentro da validade; alteração exige descrição", () => {
  assert(responseBlock(P, "aceitar", { name: "A" }, NOW)?.includes("nome completo"));
  assert(responseBlock({ ...P, valid_until: "2026-12-09" }, "aceitar", { name: "Ana Souza" }, NOW)?.includes("validade"));
  assertEquals(responseBlock({ ...P, valid_until: "2026-12-10" }, "aceitar", { name: "Ana Souza" }, NOW), null);
  assertEquals(responseBlock({ ...P, valid_until: "2026-12-09" }, "recusar", {}, NOW), null);
  assert(responseBlock(P, "alterar", { note: " " }, NOW)?.includes("alteração"));
  assertEquals(responseBlock(P, "alterar", { note: "Trocar a cor para A3" }, NOW), null);
});

Deno.test("cabeçalho recebe somente dados de contrato autorizados da própria proposta", () => {
  const party = { ...P.party, contact_name: "Ana Contato", phone: "+55 19 99999-1234", address: { street: "Rua Um", number: "42", complement: "Sala 3", district: "Centro", postal_code: "13480-000", city: "Limeira", state: "SP", internal: "segredo" }, internal: "segredo" };
  const view = publicProposalView({ ...P, party }, NOW);
  assertEquals(view.contract, { document: "12345678901", contact_name: "Ana Contato", phone: "+55 19 99999-1234", address: { street: "Rua Um", number: "42", complement: "Sala 3", district: "Centro", postal_code: "13480-000", city: "Limeira", state: "SP" } });
  const v = JSON.stringify(view);
  assert(!v.includes("ana@x.com") && !v.includes("segredo") && !v.includes(P.public_token));
});

Deno.test("propostas antigas sem contato ou endereço retornam campos vazios sem inventar dados", () => {
  const v = JSON.stringify(publicProposalView(P, NOW));
  assert(v.includes("Ana Souza") && v.includes("Resina Vitality"));
  assertEquals(publicProposalView(P, NOW).contract.contact_name, null);
  assertEquals(publicProposalView(P, NOW).contract.phone, null);
  assertEquals(publicProposalView(P, NOW).contract.address.street, null);
});

Deno.test("versão exibida muda quando os dados do contrato mudam", async () => {
  assert(await proposalContentVersion(P) !== await proposalContentVersion({ ...P, party: { ...P.party, phone: "5519999991234" } }));
});

Deno.test("proposta entra na timeline como crm_proposal com os itens, como as do PipeRun", () => {
  const row = proposalTimelineRow("lead1", P, { id: "d1", piperun_deal_id: "777", pipeline_name: "Funil de vendas", stage_name: "Proposta" }, "Paulo");
  assertEquals(row.event_type, "crm_proposal");
  assertEquals(row.event_timestamp, P.created_at);
  assertEquals(row.value_numeric, 950);
  assertEquals(row.event_data.items[0].qtd, 2);
  assertEquals(row.event_data.items[0].nome, "Resina Vitality — 250 g · A2");
  assertEquals(row.event_data.deal_id, 777);
  assertEquals(row.event_data.link, proposalLink(P.public_token));
});

Deno.test("o código do aceite muda quando o conteúdo da proposta muda", async () => {
  const a = await sha256Hex(acceptanceText(P));
  const b = await sha256Hex(acceptanceText({ ...P, totals: { total: 951, freight: 50 } }));
  assertEquals(a.length, 64);
  assert(a !== b);
  assertEquals(a, await sha256Hex(acceptanceText({ ...P })));
});

Deno.test("Ganho exige aceite identificado da proposta vigente", async () => {
  assert((await proposalApprovalBlock(null))?.includes("proposta mais recente"));
  assert((await proposalApprovalBlock({ ...P, status: "visualizada" }))?.includes("aprovada pelo cliente"));
  assert((await proposalApprovalBlock({ ...P, status: "assinada", accepted_name: "Ana Souza", responded_at: NOW.toISOString(), accepted_text_hash: null }))?.includes("aceite completo"));
  const approved = { ...P, status: "assinada", accepted_name: "Ana Souza", responded_at: NOW.toISOString(), accepted_text_hash: await sha256Hex(acceptanceText(P)) };
  assertEquals(await proposalApprovalBlock(approved), null);
});

Deno.test("telefone ou endereço diferente do conteúdo aprovado bloqueia o Ganho", async () => {
  const approved = { ...P, status: "assinada", accepted_name: "Ana Souza", responded_at: NOW.toISOString(), accepted_text_hash: await sha256Hex(acceptanceText(P)) };
  assert((await proposalApprovalBlock({ ...approved, party: { ...P.party, phone: "5519999991234" } }))?.includes("não correspondem"));
  assert((await proposalApprovalBlock({ ...approved, party: { ...P.party, address: { city: "São Paulo" } } }))?.includes("nova proposta"));
});

Deno.test("aceites antigos continuam válidos quando o documento não mudou", async () => {
  const legacyText = [
    "Proposta SD-000010", "Cliente: Ana Souza (pf) 12345678901",
    "2 x Resina Vitality — 250 g · A2 | 450.00 | 900.00",
    "Frete: 50.00", "Total: 950.00",
    `Pagamento: ${JSON.stringify({ method: "Boleto", installments: 3 })}`,
    "Validade: 2026-12-20", "Observacoes: ", "Condicoes: ",
  ].join("\n");
  const approved = { ...P, status: "assinada", accepted_name: "Ana Souza", responded_at: NOW.toISOString(), accepted_text_hash: await sha256Hex(legacyText) };
  assertEquals(await proposalApprovalBlock(approved), null);
});
