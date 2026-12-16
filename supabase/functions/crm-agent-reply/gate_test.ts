import { assertEquals } from "jsr:@std/assert@1";
import { doubtsPortfolio, EMAIL_ASK, EMAIL_ASK_AGAIN, emailAnswerPending, emailAsked, EMAIL_IDENTIFY, findEmail, identityAnswerPending, identityDue, identityMessage, phoneVariants, needsIdentityEmail, offCatalogMessage, teamGate } from "./logic.ts";
import { inCatalog, portfolioLines, type CatalogProduct } from "../_shared/sdr-adaptive.ts";

const catalog: CatalogProduct[] = [
  { id: "edge", name: "Impressora 3D Rayshape Edge Mini", category: "3. IMPRESSÃO 3D", aliases: ["Edge Mini"] },
  { id: "bite", name: "Resina 3D Smart Print Bio Bite Splint +Flex", category: "3. IMPRESSÃO 3D", aliases: [] },
  { id: "medit", name: "Scanner Intraoral MEDIT i600", category: "1. SCAN", aliases: [] },
];
const base = { catalogLoaded: true, productInCatalog: true, conversationHasCatalogProduct: true, replyDoubtsPortfolio: false, email: "a@b.com" };

Deno.test("produto que a Smart Dent não vende não vira lead nem negócio", () => {
  assertEquals(inCatalog("Alphacaine 2% - DFL", catalog), false);
  assertEquals(teamGate({ ...base, product: "Alphacaine 2% - DFL", productInCatalog: false, conversationHasCatalogProduct: false }), "off_catalog");
});

Deno.test("promessa de verificar se a gente comercializa, sem produto do catálogo na conversa, também não abre negócio", () => {
  const reply = "Amanda, vou encaminhar seu atendimento para um especialista verificar se a gente comercializa o Alphacaine 2% da DFL.";
  assertEquals(doubtsPortfolio(reply), true);
  assertEquals(teamGate({ ...base, product: null, conversationHasCatalogProduct: false, replyDoubtsPortfolio: true }), "off_catalog");
});

Deno.test("produto do catálogo sem e-mail: o SDR pede o e-mail antes de registrar", () => {
  assertEquals(inCatalog("edge mini", catalog), true);
  assertEquals(teamGate({ ...base, product: "Edge Mini", email: null }), "ask_email");
});

Deno.test("e-mail é obrigatório: mesmo já pedido, sem e-mail não registra e volta a pedir", () => {
  assertEquals(emailAsked(["Oi!", EMAIL_ASK]), true);
  assertEquals(teamGate({ ...base, product: "Edge Mini", email: null }), "ask_email");
  assertEquals(teamGate({ ...base, product: null, email: null, conversationHasCatalogProduct: false }), "ask_email");
  assertEquals(emailAnswerPending([{ role: "assistant", content: EMAIL_ASK_AGAIN }, { role: "user", content: "x@y.com" }]), true);
});

Deno.test("com e-mail conhecido registra direto; pedido genérico de vendedor continua virando lead", () => {
  assertEquals(teamGate({ ...base, product: "Edge Mini" }), "register");
  assertEquals(teamGate({ ...base, product: null, conversationHasCatalogProduct: false }), "register");
});

Deno.test("lê o e-mail escrito pelo contato e reconhece a resposta ao pedido", () => {
  assertEquals(findEmail(["oi", "é Amanda.Silva@Clinica.com.br.", "obrigada"]), "amanda.silva@clinica.com.br");
  assertEquals(findEmail(["não tenho"]), null);
  assertEquals(emailAnswerPending([{ role: "assistant", content: EMAIL_ASK }, { role: "user", content: "não tenho" }]), true);
  assertEquals(emailAnswerPending([{ role: "assistant", content: "Bom dia!" }, { role: "user", content: "oi" }]), false);
});

Deno.test("aviso de produto fora do portfólio apresenta o que a Smart Dent vende", () => {
  assertEquals(portfolioLines(catalog), ["impressão 3d", "scan"]);
  const text = offCatalogMessage("Amanda Souza", "Alphacaine 2% - DFL", portfolioLines(catalog));
  assertEquals(text.startsWith("Amanda, a Smart Dent não trabalha com Alphacaine 2% - DFL."), true);
  assertEquals(text.includes("impressão 3d, scan"), true);
});

Deno.test("contato fora da base de leads: o SDR pede o e-mail no início, uma vez só", () => {
  const base2 = { leadFound: false, email: null, emailAsked: false, reply: "Bom dia! Como posso ajudar?" };
  assertEquals(needsIdentityEmail(base2), true);
  assertEquals(needsIdentityEmail({ ...base2, leadFound: true }), false);
  assertEquals(needsIdentityEmail({ ...base2, email: "a@b.com" }), false);
  assertEquals(needsIdentityEmail({ ...base2, emailAsked: true }), false);
  assertEquals(needsIdentityEmail({ ...base2, reply: "Me passa seu e-mail?" }), false);
});

Deno.test("resposta ao pedido inicial de e-mail não dispara encaminhamento sozinha", () => {
  assertEquals(emailAnswerPending([{ role: "assistant", content: `Bom dia!\n\n${EMAIL_IDENTIFY}` }, { role: "user", content: "a@b.com" }]), false);
});

Deno.test("identificação pelo telefone: procura o cadastro com e sem 55, + e nono dígito", () => {
  const v = phoneVariants("5516992909800");
  for (const x of ["5516992909800", "+5516992909800", "16992909800", "551692909800", "+551692909800"]) assertEquals(v.includes(x), true);
  assertEquals(phoneVariants("551692909800").includes("+5516992909800"), true);
  assertEquals(phoneVariants("14155551234"), ["14155551234", "+14155551234"]);
  assertEquals(phoneVariants("123"), []);
});

Deno.test("antes de mais nada o SDR identifica o contato e confirma o e-mail", () => {
  assertEquals(identityDue({ firstReply: true, emailAsked: false }), true);
  assertEquals(identityDue({ firstReply: false, emailAsked: false }), false);
  assertEquals(identityDue({ firstReply: true, emailAsked: true }), false);
  const found = identityMessage({ name: "Amanda Souza", matches: 1, maskedEmail: "am***@g***.com", hints: [] });
  assertEquals(found.startsWith("Olá, Amanda! 👋"), true);
  assertEquals(found.includes("Seu e-mail continua sendo am***@g***.com?"), true);
  assertEquals(identityMessage({ name: null, matches: 1, maskedEmail: null, hints: [] }).includes("está sem e-mail"), true);
  assertEquals(identityMessage({ name: null, matches: 2, maskedEmail: null, hints: ["a***@g***.com"] }).includes("mais de um cadastro"), true);
  assertEquals(identityMessage({ name: "5516992909800", matches: 0, maskedEmail: null, hints: [] }), `Olá! 👋\n\n${EMAIL_IDENTIFY}`);
  for (const m of [found, identityMessage({ name: null, matches: 0, maskedEmail: null, hints: [] })]) {
    assertEquals(emailAsked([m]), true);
    assertEquals(identityAnswerPending([{ role: "assistant", content: m }, { role: "user", content: "sim" }]), true);
    assertEquals(emailAnswerPending([{ role: "assistant", content: m }, { role: "user", content: "a@b.com" }]), false);
  }
});
