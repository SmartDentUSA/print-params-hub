import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { afterDrain, afterLastPage, batchSize, initialState, MAX_RELISTS, nextQueueState, remoteRow } from "./logic.ts";

Deno.test("de dia a carga anda devagar e à noite mais rápido", () => {
  assertEquals(batchSize(new Date("2026-12-29T15:00:00Z")), 28); // 12h em São Paulo
  assertEquals(batchSize(new Date("2026-12-29T02:00:00Z")), 70); // 23h em São Paulo
  assertEquals(batchSize(new Date("2026-12-29T10:30:00Z")), 28); // 07h30 em São Paulo
});

Deno.test("situação do PipeRun vira aberta, ganha ou perdida", () => {
  assertEquals(remoteRow({ id: 10, status: 0, stage_id: 5 }), { id: "10", status: "aberta", stage_id: 5, owner_id: null, person_id: null, company_id: null, updated_at: null });
  assertEquals(remoteRow({ id: 13, status: 0, owner_id: "7", person_id: 8, company_id: 0, updated_at: "2026-01-01 10:00:00" }),
    { id: "13", status: "aberta", stage_id: null, owner_id: 7, person_id: 8, company_id: null, updated_at: "2026-01-01 10:00:00" });
  assertEquals(remoteRow({ id: "11", status: 1 })?.status, "ganha");
  assertEquals(remoteRow({ id: 12, status: 3 })?.status, "perdida");
  assertEquals(remoteRow({ id: "abc" }), null);
});

const now = new Date("2026-12-29T00:00:00Z");
const clean = { failures: 0, divergences: 0, files: 0 };
const drained = (pass: number) => ({ ...initialState(now), pass, listing_done: true, idx: 2, page: 9 });

Deno.test("fila vazia: confere uma segunda vez e só então encerra", () => {
  const first = afterDrain(drained(1), now, clean);
  assertEquals([first.pass, first.idx, first.page, first.listing_done, first.finished], [2, 0, 1, false, false]);
  assertEquals(afterDrain(drained(2), now, clean).finished, true);
});

Deno.test("falha, divergência, listagem incompleta ou anexo pendente bloqueiam o encerramento", () => {
  assertEquals(afterDrain(drained(1), now, { ...clean, failures: 1 }).pass, 1);
  for (const [check, blocked] of [[{ failures: 1 }, "falhas_na_carga"], [{ divergences: 1 }, "divergencias"], [{ files: 1 }, "anexos_pendentes"]] as const) {
    const s = afterDrain(drained(2), now, { ...clean, ...check });
    assertEquals([s.finished, s.blocked], [false, blocked]);
  }
  const gap = afterDrain({ ...drained(2), gaps: { "83896": 2 } }, now, clean);
  assertEquals([gap.finished, gap.blocked], [false, "listagem_incompleta"]);
  const solved = afterDrain({ ...drained(2), blocked: "falhas_na_carga" }, now, clean);
  assertEquals([solved.finished, solved.blocked], [true, null]);
});

Deno.test("limite 429 só adia; outras falhas contam até três", () => {
  assertEquals(nextQueueState(429, 3), { status: "pending", attempts: 2 });
  assertEquals(nextQueueState(500, 2), { status: "pending", attempts: 2 });
  assertEquals(nextQueueState(undefined, 3), { status: "failed", attempts: 3 });
});

Deno.test("listagem que não cobre o total relê o funil antes de fechar", () => {
  let s = { ...initialState(now), page: 97 };
  const again = afterLastPage(s, 83896, 19340, 19344);
  assertEquals([again.close, again.state.page, again.state.idx, again.state.relists], [false, 1, 0, 1]);
  const ok = afterLastPage({ ...again.state, page: 97 }, 83896, 19344, 19344);
  assertEquals([ok.close, ok.state.idx, ok.state.relists, ok.state.gaps], [true, 1, 0, { "83896": 0 }]);
  s = { ...s, relists: MAX_RELISTS };
  assertEquals(afterLastPage(s, 83896, 19340, 19344).state.gaps, { "83896": 4 });
});
