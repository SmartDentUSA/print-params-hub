import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { canAccessDeal, closeBlock, reopenBlock, contractParty, defaultContractEntity, ownsDeal, piperunLocalDateTime, proposalTotals, safeFileName } from "./rules.ts";

const seller = { isAdmin: false, ownerId: 51616, name: "Janaína Santos" };

Deno.test("vendedor só acessa negócio em que é o responsável", () => {
  assertEquals(canAccessDeal(seller, { owner_id: 51616, owner_name: "Janaina Santos" }), true);
  assertEquals(canAccessDeal(seller, { owner_id: 47802, owner_name: "Lucas Silva" }), false);
});

Deno.test("código do responsável vence o nome: nome igual com outro código não dá acesso", () => {
  assertEquals(ownsDeal(seller, { owner_id: 999, owner_name: "Janaína Santos" }), false);
});

Deno.test("negócio sem código do responsável é reconhecido pelo nome, ignorando acentos", () => {
  assertEquals(ownsDeal(seller, { owner_id: null, owner_name: "  JANAINA   santos " }), true);
  assertEquals(ownsDeal(seller, { owner_id: null, owner_name: "Lucas Silva" }), false);
  assertEquals(ownsDeal({ isAdmin: false, ownerId: null, name: "" }, { owner_id: null, owner_name: "" }), false);
});

Deno.test("administrador acessa qualquer negócio", () => {
  assertEquals(canAccessDeal({ isAdmin: true, ownerId: null, name: null }, { owner_id: 47802, owner_name: "Lucas Silva" }), true);
});

Deno.test("C1, C2, SDR e Apresentação não permitem ganhar nem perder; C3 só permite perder", () => {
  const locked = { display_name: "C1", allow_win: false, allow_lose: false };
  const c3 = { display_name: "C3", allow_win: false, allow_lose: true };
  const open = { display_name: "Negociação", allow_win: true, allow_lose: true };
  assertEquals(typeof closeBlock(locked, "won"), "string");
  assertEquals(typeof closeBlock(locked, "lost"), "string");
  assertEquals(typeof closeBlock(c3, "won"), "string");
  assertEquals(closeBlock(c3, "lost"), null);
  assertEquals(closeBlock(open, "won"), null);
  assertEquals(closeBlock(open, "lost"), null);
});

Deno.test("data da atividade vai ao PipeRun no horário de São Paulo", () => {
  assertEquals(piperunLocalDateTime("2026-12-10T17:30:00Z"), "2026-12-10 14:30:00");
});

Deno.test("nome de arquivo fica seguro para o armazenamento", () => {
  assertEquals(safeFileName("Proposta João (v2).pdf"), "Proposta_Joao_v2_.pdf");
});

Deno.test("proposta: linha = quantidade × unitário, desconto sobre o preço de tabela e total com frete", () => {
  const t = proposalTotals([{ name: "Resina", quantity: 2, unit_price: 100, list_price: 120 }, { name: "Kit", quantity: 1, unit_price: 50 }], 30);
  assertEquals(t.items[0].total, 200);
  assertEquals(t.subtotal, 250);
  assertEquals(t.discount, 40);
  assertEquals(t.total, 280);
});

Deno.test("contrato: pessoa física usa nome e CPF; pessoa jurídica usa razão social e CNPJ", () => {
  const lead = { nome: "Ana Lima", pessoa_cpf: "123.456.789-01", empresa_razao_social: "Clínica Lima LTDA", empresa_nome: "Clínica Lima", empresa_cnpj: "12.345.678/0001-90", prof_city: "São Carlos", empresa_cidade: "Araraquara" };
  const pf = contractParty("pf", lead);
  assertEquals([pf.name, pf.document, pf.address.city, pf.missing.length], ["Ana Lima", "12345678901", "São Carlos", 0]);
  const pj = contractParty("pj", lead);
  assertEquals([pj.name, pj.document, pj.address.city, pj.missing.length], ["Clínica Lima LTDA", "12345678000190", "Araraquara", 0]);
});

Deno.test("contrato: documento incompleto aparece como pendência do tipo escolhido", () => {
  assertEquals(contractParty("pj", { nome: "Ana", pessoa_cpf: "12345678901" }).missing, ["Razão social", "CNPJ"]);
  assertEquals(contractParty("pf", { nome: "Ana", pessoa_cpf: "123" }).missing, ["CPF"]);
});

Deno.test("contrato: escolha do vendedor vence; sem escolha segue o faturamento do negócio", () => {
  assertEquals(defaultContractEntity("pf", "company"), "pf");
  assertEquals(defaultContractEntity(null, "company"), "pj");
  assertEquals(defaultContractEntity(null, null), "pf");
});

Deno.test("KOLs gravam primeiro no CRM do sistema; Vendas e Distribuição seguem confirmando no PipeRun", async () => {
  const { isCrmFirst } = await import("./rules.ts");
  for (const id of [107400, 109840, 109841, "107400"]) if (!isCrmFirst(id)) throw new Error(`esperado CRM primeiro: ${id}`);
  for (const id of [18784, 39047, null, undefined]) if (isCrmFirst(id)) throw new Error(`esperado PipeRun primeiro: ${id}`);
});

Deno.test("proposta: desconto da forma de pagamento incide sobre os itens e não sobre o frete", () => {
  const t = proposalTotals([{ name: "Scanner", quantity: 1, unit_price: 1000, list_price: 1000 }], 50, 10);
  assertEquals(t.payment_discount, 100);
  assertEquals(t.subtotal, 900);
  assertEquals(t.discount, 100);
  assertEquals(t.total, 950);
});

import { dashboardRange } from "./rules.ts";

Deno.test("dashboard: 'este mês' começa no dia 1 de São Paulo e termina agora, comparando com a mesma duração anterior", () => {
  const now = new Date("2026-12-09T05:13:00Z"); // 02:13 de 09/12 em São Paulo
  const r = dashboardRange("month", now);
  assertEquals(r.from, "2026-12-01T03:00:00.000Z");
  assertEquals(r.to, now.toISOString());
  assertEquals(new Date(r.from).getTime() - new Date(r.prevFrom).getTime(), now.getTime() - new Date(r.from).getTime());
  assertEquals(r.bucket, "day");
});

Deno.test("dashboard: à noite em São Paulo o mês ainda é o de lá, não o do UTC", () => {
  const r = dashboardRange("month", new Date("2026-12-01T01:00:00Z")); // 22:00 de 30/11 em São Paulo
  assertEquals(r.from, "2026-11-01T03:00:00.000Z");
});

Deno.test("dashboard: mês passado é o mês fechado inteiro; 7 dias inclui hoje; ano agrupa por mês", () => {
  const now = new Date("2026-12-09T05:13:00Z");
  const last = dashboardRange("last_month", now);
  assertEquals([last.from, last.to], ["2026-11-01T03:00:00.000Z", "2026-12-01T03:00:00.000Z"]);
  assertEquals(dashboardRange("7", now).from, "2026-12-03T03:00:00.000Z");
  assertEquals(dashboardRange("year", now).bucket, "month");
  assertEquals(dashboardRange("90", now).bucket, "week");
});

import { contactView, splitSellers } from "./rules.ts";

Deno.test("contato: cidade/UF do lead e endereço em texto ou da loja preenchem o cadastro vazio, sem trocar o que já existe", () => {
  const v = contactView({ pessoa_endereco: "R Embaútinga", cidade: "Itapoá", uf: "SC", prof_city: null, prof_state: "", lojaintegrada_cep: "89249000", empresa_endereco: null })!;
  assertEquals(v.pessoa_endereco, { street: "R Embaútinga", number: null, complement: null, district: null, postal_code: "89249000" });
  assertEquals([v.prof_city, v.prof_state, v.prof_cep], ["Itapoá", "SC", "89249000"]);
  const kept = contactView({ pessoa_endereco: { street: "Rua A", number: "10" }, prof_city: "São Carlos", cidade: "Itapoá", lojaintegrada_endereco: "Av. B", lojaintegrada_numero: "99" })!;
  assertEquals([kept.prof_city, (kept.pessoa_endereco as any).street, (kept.pessoa_endereco as any).number], ["São Carlos", "Rua A", "10"]);
  assertEquals(contractParty("pf", v).address.city, "Itapoá");
});

Deno.test("dashboard: ranking só com vendedores ativos; inativos somam num total único", () => {
  const r = splitSellers([
    { name: "Janaina Santos", won: 3, revenue: 900, lost: 2, lost_value: 50, created: 4 },
    { name: "Gabriella Ferreira", won: 0, revenue: 0, lost: 45, lost_value: 687700, created: 0 },
    { name: "Olavo Neto", won: 1, revenue: 100, lost: 17, lost_value: 600, created: 0 },
  ], ["Janaína Santos"]);
  assertEquals(r.active.map((s) => s.name), ["Janaina Santos"]);
  assertEquals(r.inactive, { sellers: 2, lost: 62, lost_value: 688300, won: 1, revenue: 100, created: 0 });
});

Deno.test("acesso ao CRM: administrador sempre, equipe só habilitada", async () => {
  const { crmAccess } = await import("./rules.ts");
  assertEquals(crmAccess(true, null), "ok");
  assertEquals(crmAccess(true, { crm_enabled: false }), "ok");
  assertEquals(crmAccess(false, { crm_enabled: true }), "ok");
  assertEquals(crmAccess(false, { crm_enabled: false }), "disabled");
  assertEquals(crmAccess(false, { crm_enabled: null }), "disabled");
  assertEquals(crmAccess(false, null), "none");
});

Deno.test("troca de funil: PipeRun confirma antes, exceto entre funis KOL; etapa de destino é a escolhida ou a primeira", async () => {
  const { pipelineMoveMode, targetStage } = await import("./rules.ts");
  assertEquals(pipelineMoveMode(18784, 18784), "same");
  assertEquals(pipelineMoveMode(18784, 72938), "piperun_first");
  assertEquals(pipelineMoveMode(18784, 107400), "piperun_first");
  assertEquals(pipelineMoveMode(109840, 18784), "piperun_first");
  assertEquals(pipelineMoveMode(107400, 109841), "crm_first");
  const stages = [{ id: "b", position: 2 }, { id: "a", position: 0 }, { id: "c", position: 5 }];
  assertEquals(targetStage(stages)?.id, "a");
  assertEquals(targetStage(stages, "c")?.id, "c");
  assertEquals(targetStage(stages, "de-outro-funil"), null);
  assertEquals(targetStage([]), null);
});

Deno.test("reabrir: só administrador, só negócio ganho e sem segundo negócio aberto em Vendas", () => {
  const base = { status: "ganha", isAdmin: true, pipelineId: 18784, otherOpenSalesDeals: 0 };
  assertEquals(reopenBlock(base), null);
  assertEquals(typeof reopenBlock({ ...base, isAdmin: false }), "string");
  assertEquals(typeof reopenBlock({ ...base, status: "perdida" }), "string");
  assertEquals(typeof reopenBlock({ ...base, status: "aberta" }), "string");
  assertEquals(typeof reopenBlock({ ...base, otherOpenSalesDeals: 1 }), "string");
  assertEquals(reopenBlock({ ...base, pipelineId: 107400, otherOpenSalesDeals: 1 }), null);
});
