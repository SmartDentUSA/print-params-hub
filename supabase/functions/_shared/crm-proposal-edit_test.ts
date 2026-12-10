import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { canEditProposal, proposalEditLines, proposalEditReset, proposalRevisionToken } from "./crm-proposal-edit.ts";

Deno.test("editing preserves the shared proposal link", () => {
  assertEquals(proposalRevisionToken("a".repeat(64), () => "b".repeat(64)), "a".repeat(64));
  assertEquals(proposalRevisionToken(null, () => "b".repeat(64)), "b".repeat(64));
});

Deno.test("existing proposals can be edited except accepted or cancelled", () => {
  for (const status of ["emitida", "enviada", "visualizada", "alteracao_solicitada", "recusada"]) assertEquals(canEditProposal(status), true);
  for (const status of ["assinada", "cancelada", "unknown"]) assertEquals(canEditProposal(status), false);
});
Deno.test("editing restores saved quantities, variation and unit prices", () => {
  const [line] = proposalEditLines([{ name: "Resina — 250 g · A2", quantity: 3, unit_price: 450, list_price: 500, sku: "RV", group: null }], "Tabela original");
  assertEquals(line.quantity, 3); assertEquals(line.unit_price, 450); assertEquals(line.table_price, 500);
  assertEquals(line.variation, "250 g · A2"); assertEquals(line.source, "Tabela original");
  assertEquals(Math.round(line.table_price * (1 - line.discount_pct / 100) * 100) / 100, 450);
});
Deno.test("a revision requires a fresh client response and PDF", () => {
  const reset = proposalEditReset();
  assertEquals(reset.status, "emitida"); assertEquals(reset.file_id, null); assertEquals(reset.open_count, 0);
  assertEquals(reset.responded_at, null); assertEquals(reset.accepted_text_hash, null);
});