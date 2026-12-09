import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { briefingDedupe, claimable, eligible } from "./rules.ts";

const NOW = new Date("2026-12-09T19:00:00Z");

Deno.test("toda reunião agendada que ainda vai acontecer recebe briefing, com ou sem link do Meet", () => {
  assertEquals(eligible({ status: "created", scheduled_start: "2026-12-10T14:00:00Z" }, NOW), true);
  assertEquals(eligible({ status: "no_meet", start_at: "2026-12-09T18:00:00Z" }, NOW), true);
  assertEquals(eligible({ status: "created", scheduled_start: "2026-12-09T15:00:00Z" }, NOW), false);
  assertEquals(eligible({ status: "pending", scheduled_start: "2026-12-10T14:00:00Z" }, NOW), false);
  assertEquals(eligible({ status: "created" }, NOW), false);
});

Deno.test("um briefing por reunião; remarcar para outro dia gera um novo", () => {
  const row = { id: "r1", dedupe_hash: "meet:123" };
  assertEquals(briefingDedupe(row, { scheduled_start: "2026-12-10T14:00:00Z" }), "meetbrief:meet:123:2026-12-10");
  assertEquals(briefingDedupe(row, { scheduled_start: "2026-12-10T17:00:00Z" }), "meetbrief:meet:123:2026-12-10");
  assertEquals(briefingDedupe(row, { scheduled_start: "2026-12-15T14:00:00Z" }), "meetbrief:meet:123:2026-12-15");
});

Deno.test("briefing pronto nunca é refeito; travado ou com falha é retomado com limite", () => {
  assertEquals(claimable(null, NOW), true);
  assertEquals(claimable({ status: "done", updated_at: "2026-12-01T00:00:00Z" }, NOW), false);
  assertEquals(claimable({ status: "generating", updated_at: "2026-12-09T18:55:00Z" }, NOW), false);
  assertEquals(claimable({ status: "generating", updated_at: "2026-12-09T18:40:00Z" }, NOW), true);
  assertEquals(claimable({ status: "failed", attempts: 1, updated_at: "2026-12-09T18:40:00Z" }, NOW), true);
  assertEquals(claimable({ status: "failed", attempts: 3, updated_at: "2026-12-09T18:40:00Z" }, NOW), false);
});
