import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parseAssignResult, pickSeller } from "./assignment-run.ts";

const now = Date.parse("2026-12-16T03:37:20Z");
const staleLead = { proprietario_lead_crm: "Evandro Silva", piperun_owner_id: "77312" };
const run = (o: Record<string, unknown>) => ({ started_at: "2026-12-16T03:37:12Z", finished_at: null, owner_name: null, owner_id: null, deal_id: null, ...o });

Deno.test("while the distribution of this conversion runs, no seller is shown", () => {
  assertEquals(pickSeller({ now, run: run({}), vendasDeal: { owner_id: 77312, owner_name: "Thiago Godoy", piperun_deal_id: "65733869" }, lead: staleLead }), { wait: true });
});

Deno.test("the confirmed seller of the conversion wins over the stale lead owner", () => {
  const done = run({ finished_at: "2026-12-16T03:37:14Z", owner_name: "Daniel Ferreira", owner_id: "102594", deal_id: "66526219" });
  assertEquals(pickSeller({ now, run: done, vendasDeal: null, lead: staleLead }),
    { wait: false, ownerId: "102594", ownerName: "Daniel Ferreira", dealId: "66526219" });
});

Deno.test("without a confirmed result, the open Vendas deal owner is used", () => {
  const done = run({ finished_at: "2026-12-16T03:37:14Z" });
  assertEquals(pickSeller({ now, run: done, vendasDeal: { owner_id: 102594, owner_name: "Daniel Ferreira", piperun_deal_id: "1" }, lead: staleLead }),
    { wait: false, ownerId: "102594", ownerName: "Daniel Ferreira", dealId: "1" });
});

Deno.test("a stuck distribution stops blocking after the wait limit", () => {
  const late = now + 130_000;
  assertEquals(pickSeller({ now: late, run: run({}), vendasDeal: null, lead: staleLead }),
    { wait: false, ownerId: null, ownerName: "Evandro Silva", dealId: null });
});

Deno.test("lead fallback uses the name before the code and ignores numeric names", () => {
  assertEquals(pickSeller({ now, run: null, vendasDeal: null, lead: { proprietario_lead_crm: "77312", piperun_owner_id: "77312" } }),
    { wait: false, ownerId: "77312", ownerName: null, dealId: null });
  assertEquals(pickSeller({ now, run: null, vendasDeal: null, lead: { proprietario_lead_crm: null, piperun_owner_id: null } }), null);
});

Deno.test("only a successful distribution confirms a seller", () => {
  assertEquals(parseAssignResult(200, { success: true, flow: "reconversion_early_stage_new_vendas", owner: "Daniel Ferreira", owner_id: 102594, piperun_id: 66526219 }),
    { flow: "reconversion_early_stage_new_vendas", owner_name: "Daniel Ferreira", owner_id: "102594", deal_id: "66526219" });
  assertEquals(parseAssignResult(200, { success: true, flow: "vendas_immutability_skip", piperun_id: "5", owner_preserved: "Ana Lima" }).owner_name, "Ana Lima");
  assertEquals(parseAssignResult(200, { success: false, skipped: true, reason: "crm_person_creation_failed" }),
    { flow: "crm_person_creation_failed", owner_name: null, owner_id: null, deal_id: null });
  assertEquals(parseAssignResult(500, { error: "x" }).owner_id, null);
});
