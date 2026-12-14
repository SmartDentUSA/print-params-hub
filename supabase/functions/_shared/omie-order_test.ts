import { assert, assertEquals, assertRejects, assertStringIncludes, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { matchOmieSeller, resolveOmieSeller, buildOmieClientPayload, buildOmieInstallments, buildOmieOrderPayload, exportAcceptedProposalToOmie, omiePartyMissing, omieProposalBlock, removeOmieOrderForReopen, resolveOmieProducts, upsertOmieClientByDocument, type OmieProposal } from "./omie-order.ts";

const proposal: OmieProposal = {
  id: "ccc55ba9-1204-44ca-b2e7-f030151f6d04",
  number: "SD-000009",
  status: "assinada",
  party: {
    entity: "pj", name: "DHRM EDITORA LTDA", trade_name: "DHRM EDITORA LTDA", document: "65168479000115",
    contact_name: "danilo henrique", email: "danilohen@gmail.com", phone: "+5531997625357",
    address: { street: "Avenida Doutor Odécio Roland", number: "212", district: "Juvevê", postal_code: "80035010", city: "Curitiba", state: "PR", complement: "SALA 1904" },
  },
  items: [{ name: "Resina 3D Smart Print Bio Bite Splint +Flex — 250 grs · Incolor", sku: "1899", quantity: 1, unit_price: 642.4, list_price: 642.4 }],
  totals: { total: 642.4, freight: 0, payment_discount: 0 },
  payment_method: "Boleto", installments: 6, freight_type: "FOB (por conta do cliente)",
  payment_terms: { carrier: "CORREIOS - SEDEX - Com Seguro", ps: { method: "Boleto", installments: 6, first_term_days: 30 } },
};

Deno.test("Ganho exige proposta aceita", () => {
  assertStringIncludes(omieProposalBlock(null)!, "proposta aceita");
  assertStringIncludes(omieProposalBlock({ ...proposal, status: "visualizada" })!, "proposta aceita");
  assertEquals(omieProposalBlock(proposal), null);
});

Deno.test("integração da Omie não pode ser chamada sem o aceite completo do cliente", async () => {
  const mock = omieFetch([]);
  await assertRejects(() => exportAcceptedProposalToOmie({}, { deal: { id: "d1" }, proposal, lead: { id: "lead1" }, seller: { name: "Daniele" } }, mock.fetchImpl), Error, "aceite completo");
  assertEquals(mock.calls.length, 0);
});

Deno.test("Ganho exige cadastro PJ completo, inclusive endereço e contatos", () => {
  const missing = omiePartyMissing({ ...proposal.party, email: null, phone: null, address: { ...proposal.party.address, postal_code: "123", number: null } });
  assertEquals(missing, ["E-mail", "Telefone", "Número do endereço", "CEP"]);
  assertStringIncludes(omieProposalBlock({ ...proposal, party: { ...proposal.party, document: "123" } })!, "CNPJ");
});

Deno.test("Ganho exige SKU em todos os itens porque ele é o código Omie", () => {
  assertStringIncludes(omieProposalBlock({ ...proposal, items: [{ ...proposal.items[0], sku: null }] })!, "SKU");
});

Deno.test("pedido usa etapa 50 Faturar, SKU 1899 e integração única do negócio", () => {
  const order = buildOmieOrderPayload({ dealId: "127327b6-10b0-44b5-8f2d-ff45d5121591", proposal, clientCode: 6917055095, productCodes: { "1899": 6993238125 }, now: new Date("2026-12-11T20:40:00Z") });
  assertEquals(order.cabecalho.etapa, "50");
  assertEquals(order.cabecalho.codigo_pedido_integracao, "CRM:127327b6-10b0-44b5-8f2d-ff45d5121591");
  assertEquals(order.cabecalho.codigo_cliente, 6917055095);
  assertEquals(order.det[0].produto.codigo_produto, 6993238125);
  assertEquals(order.informacoes_adicionais.codigo_categoria, "1.01.03");
  assertEquals(order.informacoes_adicionais.codigo_conta_corrente, 6917002074);
  assertEquals(order.det[0].produto.valor_unitario, 642.4);
  assertEquals(order.frete.modalidade, "1");
});

Deno.test("SD-000009: seis boletos preservam exatamente R$ 642,40 e começam após 30 dias", () => {
  const parcels = buildOmieInstallments(proposal, new Date("2026-12-11T20:40:00Z"));
  assertEquals(parcels.length, 6);
  assertEquals(parcels[0].data_vencimento, "10/01/2027");
  assertEquals(parcels.every((p) => p.tipo_documento === "BOL"), true);
  assertEquals(Math.round(parcels.reduce((sum, p) => sum + p.valor, 0) * 100) / 100, 642.4);
  assertEquals(Math.round(parcels.reduce((sum, p) => sum + p.percentual, 0) * 100) / 100, 100);
});

Deno.test("desconto da forma de pagamento vai na capa e frete FOB é preservado", () => {
  const p = { ...proposal, totals: { total: 650, freight: 50, payment_discount: 64.24 } };
  const order = buildOmieOrderPayload({ dealId: "d", proposal: p, clientCode: 1, productCodes: { "1899": 6993238125 } });
  assertEquals(order.cabecalho.tipo_desconto_pedido, "V");
  assertEquals(order.cabecalho.valor_desconto_pedido, 64.24);
  assertEquals(order.frete, { modalidade: "1", valor_frete: 50 });
});

Deno.test("cliente existente é atualizado pelo código Omie; CPF/CNPJ não vira código de integração", () => {
  const payload = buildOmieClientPayload(proposal.party, { integrationCode: "CRM:lead:pj", omieCode: 6917055095 });
  assertEquals(payload.codigo_cliente_omie, 6917055095);
  assertEquals("codigo_cliente_integracao" in payload, false);
  assertEquals(payload.cnpj_cpf, "65168479000115");
  assertEquals(payload.telefone1_ddd, "31");
  assertEquals(payload.telefone1_numero, "997625357");
  const byDoc = buildOmieClientPayload(proposal.party, { integrationCode: "", byDocument: true });
  assertEquals("codigo_cliente_omie" in byDoc, false);
  assertEquals("codigo_cliente_integracao" in byDoc, false);
});

Deno.test("entrada e parcelas mantêm o total sem centavos sobrando", () => {
  const p = { ...proposal, totals: { total: 1000, freight: 0 }, payment_terms: { ps: { method: "Boleto", entry_pct: 10, entry_date: "2026-12-20", installments: 3, first_term_days: 30, interval_days: 30 } } };
  const parcels = buildOmieInstallments(p, new Date("2026-12-11T20:40:00Z"));
  assertEquals(parcels.length, 4);
  assertEquals(parcels[0].valor, 100);
  assertEquals(parcels[0].data_vencimento, "20/12/2026");
  assertEquals(parcels.reduce((s, p) => s + p.valor, 0), 1000);
  assert(parcels[1].data_vencimento === "10/01/2027");
});

function omieFetch(responses: Array<Record<string, unknown>>) {
  const calls: Array<{ call: string; param: Record<string, unknown> }> = [];
  const fetchImpl = (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ call: body.call, param: body.param[0] });
    return Promise.resolve(new Response(JSON.stringify(responses[calls.length - 1]), { status: 200 }));
  };
  return { calls, fetchImpl: fetchImpl as typeof fetch };
}

Deno.test("SD-000009 usa o cliente 7431182599 encontrado pelo CNPJ, nunca o código antigo do lead", async () => {
  Deno.env.set("OMIE_APP_KEY", "teste"); Deno.env.set("OMIE_APP_SECRET", "teste");
  const mock = omieFetch([
    { clientes_cadastro: [{ codigo_cliente_omie: 7431182599, cnpj_cpf: "65.168.479/0001-15" }] },
    { codigo_cliente_omie: 7431182599 },
  ]);
  const code = await upsertOmieClientByDocument(proposal.party, "CRM:lead:pj", mock.fetchImpl);
  assertEquals(code, 7431182599);
  assertEquals(mock.calls.map((c) => c.call), ["ListarClientes", "UpsertCliente"]);
  assertEquals(mock.calls[1].param.codigo_cliente_omie, 7431182599);
  assertEquals(mock.calls[1].param.codigo_cliente_omie === 6917055095, false);
});

Deno.test("cliente ainda inexistente é criado pelo CPF/CNPJ sem código de integração indevido", async () => {
  const mock = omieFetch([{ clientes_cadastro: [] }, { codigo_cliente_omie: 12345 }]);
  const code = await upsertOmieClientByDocument(proposal.party, "CRM:lead:pj", mock.fetchImpl);
  assertEquals(code, 12345);
  assertEquals(mock.calls.map((c) => c.call), ["ListarClientes", "UpsertClienteCpfCnpj"]);
  assertEquals("codigo_cliente_omie" in mock.calls[1].param, false);
  assertEquals("codigo_cliente_integracao" in mock.calls[1].param, false);
});

Deno.test("dois clientes com o mesmo documento bloqueiam antes de qualquer alteração", async () => {
  const mock = omieFetch([{ clientes_cadastro: [
    { codigo_cliente_omie: 1, cnpj_cpf: proposal.party.document },
    { codigo_cliente_omie: 2, cnpj_cpf: proposal.party.document },
  ] }]);
  await assertRejects(() => upsertOmieClientByDocument(proposal.party, "CRM:lead:pj", mock.fetchImpl));
  assertEquals(mock.calls.map((c) => c.call), ["ListarClientes"]);
});

Deno.test("SKU 1899 vira o identificador interno do produto na Omie", async () => {
  const mock = omieFetch([{ codigo_produto: 6993238125, codigo: "1899", inativo: "N", bloqueado: "N" }]);
  assertEquals(await resolveOmieProducts(proposal.items, mock.fetchImpl), { "1899": 6993238125 });
  assertEquals(mock.calls, [{ call: "ConsultarProduto", param: { codigo: "1899" } }]);
});

Deno.test("SKU inexistente ou produto inativo bloqueia antes de criar o pedido", async () => {
  await assertRejects(() => resolveOmieProducts(proposal.items, omieFetch([{ faultstring: "ERROR: Produto não cadastrado" }]).fetchImpl), Error, "não foi localizado");
  await assertRejects(() => resolveOmieProducts(proposal.items, omieFetch([{ codigo_produto: 1, codigo: "1899", inativo: "S" }]).fetchImpl), Error, "inativo");
  assertThrows(() => buildOmieOrderPayload({ dealId: "d", proposal, clientCode: 1, productCodes: {} }), Error, "não foi localizado");
});

function exportsTable(row: Record<string, unknown> | null) {
  const updates: Array<Record<string, unknown>> = [];
  const sb = { from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row }) }) }),
    update: (v: Record<string, unknown>) => { updates.push(v); return { eq: () => Promise.resolve({ error: null }) }; },
  }) };
  return { sb, updates };
}
const doneRow = { deal_id: "d1", status: "done", omie_order_code: 7530276807, omie_order_number: "16838", idempotency_key: "CRM:d1" };

Deno.test("reabrir: pedido em Faturar (etapa 50) é excluído e o próximo Ganho usa chave nova", async () => {
  const mock = omieFetch([{ pedido_venda_produto: { cabecalho: { etapa: "50" } } }, { codigo_status: "0" }]);
  const t = exportsTable(doneRow);
  assertEquals(await removeOmieOrderForReopen(t.sb, "d1", mock.fetchImpl), { deleted: true, orderNumber: "16838" });
  assertEquals(mock.calls.map((c) => c.call), ["ConsultarPedido", "ExcluirPedido"]);
  assertEquals(mock.calls[1].param, { codigo_pedido: 7530276807 });
  assertEquals(t.updates[0].idempotency_key, "CRM:d1:r1");
  assertEquals(t.updates[0].omie_order_code, null);
});

Deno.test("reabrir: pedido fora de Faturar bloqueia com a mensagem de faturado e não exclui nada", async () => {
  const mock = omieFetch([{ pedido_venda_produto: { cabecalho: { etapa: "60" } } }]);
  const t = exportsTable(doneRow);
  await assertRejects(() => removeOmieOrderForReopen(t.sb, "d1", mock.fetchImpl), Error, "Este pedido não pode ser excluído por ter sido faturado.");
  assertEquals(mock.calls.map((c) => c.call), ["ConsultarPedido"]);
  assertEquals(t.updates.length, 0);
});

Deno.test("reabrir: sem pedido gravado não chama a Omie; falha da Omie não libera a reabertura", async () => {
  const none = omieFetch([]);
  assertEquals(await removeOmieOrderForReopen(exportsTable(null).sb, "d1", none.fetchImpl), { deleted: false, orderNumber: null });
  assertEquals(await removeOmieOrderForReopen(exportsTable({ ...doneRow, status: "error", omie_order_code: null }).sb, "d1", none.fetchImpl), { deleted: false, orderNumber: null });
  assertEquals(none.calls.length, 0);
  const t = exportsTable(doneRow);
  await assertRejects(() => removeOmieOrderForReopen(t.sb, "d1", omieFetch([{ faultstring: "ERROR: Consumo redundante detectado" }]).fetchImpl));
  assertEquals(t.updates.length, 0);
});

const omieSellers = [
  { codigo: 6932792495, nome: "ENVIADO VIA API", inativo: "N", email: "" },
  { codigo: 6962645151, nome: "84 - DANIELE OLIVEIRA", inativo: "N", email: "dani.oliveira@smartdent.com.br" },
  { codigo: 7432337661, nome: "105 - FABIO RINALDI", inativo: "N", email: "" },
  { codigo: 7375809678, nome: "101-MARCELA BRITO", inativo: "S", email: "marcela.brito@smartdent.com.br" },
  { codigo: 7108978481, nome: "06 - CELIO MAIA", inativo: "N", email: "" },
  { codigo: 1, nome: "CELIO MAIA", inativo: "N", email: "" },
];

Deno.test("vendedor Omie: e-mail exato, depois nome sem prefixo e acento; inativo e ambíguo não são escolhidos", () => {
  assertEquals(matchOmieSeller(omieSellers, { name: "Daniele Oliveira", email: "Dani.Oliveira@smartdent.com.br" }), 6962645151);
  assertEquals(matchOmieSeller(omieSellers, { name: "Fábio Rinaldi", email: "fabio.rinaldi@smartdent.com.br" }), 7432337661);
  assertEquals(matchOmieSeller(omieSellers, { name: "Marcela Brito", email: "marcela.brito@smartdent.com.br" }), null);
  assertEquals(matchOmieSeller(omieSellers, { name: "Celio Maia", email: null }), null);
  assertEquals(matchOmieSeller(omieSellers, { name: "Beatriz Marketing Smart Dent", email: "x@y.z" }), null);
});

Deno.test("pedido leva o identificador do vendedor; sem cadastro na Omie o Ganho é bloqueado", async () => {
  const code = await resolveOmieSeller({ name: "Daniele Oliveira", email: "dani.oliveira@smartdent.com.br" }, omieFetch([{ total_de_paginas: 1, cadastro: omieSellers }]).fetchImpl);
  const order = buildOmieOrderPayload({ dealId: "d", proposal, clientCode: 1, productCodes: { "1899": 6993238125 }, sellerCode: code });
  assertEquals((order.informacoes_adicionais as Record<string, unknown>).codVend, 6962645151);
  await assertRejects(() => resolveOmieSeller({ name: "Beatriz", email: null }, omieFetch([{ total_de_paginas: 1, cadastro: omieSellers }]).fetchImpl), Error, "não tem cadastro ativo na Omie");
});
