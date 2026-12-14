import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { csSignalsIndex } from "./cs-signals.ts";

Deno.test("card de CS: mostra a inscrição e o NPS mais recentes do lead; sem registro fica vazio", () => {
  const signals = csSignalsIndex(
    [
      { lead_id: "a", status: "finalizado", enrolled_at: "2026-10-01T10:00:00Z", turma_snapshot: { start_date: "2026-10-20" } },
      { lead_id: "a", status: "agendado", enrolled_at: "2026-12-11T10:00:00Z", turma_snapshot: { start_date: "2027-01-25" } },
      { lead_id: "b", status: "finalizado", enrolled_at: "2026-09-01T10:00:00Z" },
      { lead_id: null, status: "agendado", enrolled_at: "2026-12-01T10:00:00Z" },
    ],
    [
      { lead_id: "a", score_recomendacao: 7, created_at: "2026-10-25T10:00:00Z" },
      { lead_id: "a", score_recomendacao: 10, created_at: "2026-11-25T10:00:00Z" },
    ],
    ["a", "b", "c"],
  );
  assertEquals(signals("a"), { treinamento_aplicavel: true, treinamento: { status: "agendado", date: "2027-01-25" }, nps: { score: 10, date: "2026-11-25T10:00:00Z" } });
  assertEquals(signals("b"), { treinamento_aplicavel: true, treinamento: { status: "finalizado", date: "2026-09-01T10:00:00Z" }, nps: null });
  assertEquals(signals("c"), { treinamento_aplicavel: true, treinamento: null, nps: null });
  assertEquals(signals(null), { treinamento_aplicavel: false, treinamento: null, nps: null });
});

Deno.test("card de CS: treinamentos só para leads de soluções e equipamentos", () => {
  const signals = csSignalsIndex([{ lead_id: "insumo", status: "finalizado", enrolled_at: "2026-10-01T10:00:00Z" }], [], ["equip"]);
  assertEquals(signals("insumo").treinamento_aplicavel, false);
  assertEquals(signals("insumo").treinamento, null);
  assertEquals(signals("equip"), { treinamento_aplicavel: true, treinamento: null, nps: null });
});
