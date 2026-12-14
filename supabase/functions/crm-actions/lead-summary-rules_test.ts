import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { leadSummaryContext, normalizeLeadSummary } from "./lead-summary-rules.ts";

Deno.test("resumo usa todos os negócios do lead e ignora ruído de sincronização", () => {
  const { context, sources } = leadSummaryContext({
    lead: { nome: "Edna" }, today: "2026-12-14", invoices: [], tickets: [],
    deals: [{ deal_title: "A", status: "ganha" }, { deal_title: "B", status: "aberta" }, { deal_title: "C", status: "perdida" }],
    timeline: [{ event_type: "form_submitted" }, { event_type: "piperun_sync_snapshot" }, { event_type: "crm_note_added" }],
  });
  assertEquals(context.negocios.length, 3);
  assertEquals(context.linha_do_tempo.map((e) => e.event_type), ["form_submitted", "crm_note_added"]);
  assertEquals(sources, { negocios: 3, notas_fiscais: 0, chamados: 0, eventos: 2 });
});

Deno.test("resumo sem texto é recusado; listas são limitadas e limpas", () => {
  assertEquals(normalizeLeadSummary({ resumo: " ", pontos: ["x"] }), null);
  const s = normalizeLeadSummary({ resumo: "Cliente desde 2024.", pontos: ["a", "", "b", "c", "d", "e", "f"], instrucoes: ["1", "2", "3", "4", "5"], alertas: null });
  assertEquals(s, { resumo: "Cliente desde 2024.", pontos: ["a", "b", "c", "d", "e"], instrucoes: ["1", "2", "3", "4"], alertas: [] });
});
