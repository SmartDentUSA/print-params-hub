import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { afterDrain, batchSize, initialState, remoteRow } from "./logic.ts";

Deno.test("de dia a carga anda devagar e à noite mais rápido", () => {
  assertEquals(batchSize(new Date("2026-12-29T15:00:00Z")), 10); // 12h em São Paulo
  assertEquals(batchSize(new Date("2026-12-29T02:00:00Z")), 28); // 23h em São Paulo
  assertEquals(batchSize(new Date("2026-12-29T10:30:00Z")), 10); // 07h30 em São Paulo
});

Deno.test("situação do PipeRun vira aberta, ganha ou perdida", () => {
  assertEquals(remoteRow({ id: 10, status: 0, stage_id: 5 }), { id: "10", status: "aberta", stage_id: 5 });
  assertEquals(remoteRow({ id: "11", status: 1 })?.status, "ganha");
  assertEquals(remoteRow({ id: 12, status: 3 })?.status, "perdida");
  assertEquals(remoteRow({ id: "abc" }), null);
});

Deno.test("fila vazia: confere uma segunda vez e só então encerra", () => {
  const now = new Date("2026-12-29T00:00:00Z");
  const first = afterDrain({ ...initialState(now), listing_done: true, idx: 2, page: 9 }, now);
  assertEquals([first.pass, first.idx, first.page, first.listing_done, first.finished], [2, 0, 1, false, false]);
  assertEquals(afterDrain({ ...first, listing_done: true }, now).finished, true);
});

Deno.test("falha na carga nunca permite confirmar espelho completo", () => {
  const now = new Date("2026-12-29T00:00:00Z");
  const state = { ...initialState(now), pass: 2, listing_done: true };
  assertEquals(afterDrain(state, now, 1), state);
  assertEquals(afterDrain(state, now, 0).finished, true);
});
