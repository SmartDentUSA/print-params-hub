import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { canAccessDeal, closeBlock, ownsDeal, piperunLocalDateTime, safeFileName } from "./rules.ts";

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
