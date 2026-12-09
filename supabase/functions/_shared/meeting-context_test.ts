import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { compactTimeline, formEventLine, proposalEventLine, instagramUrl, leadFacts, normCity, pickLocal, recentSellers } from "./meeting-context.ts";

Deno.test("cidade com estado entre parênteses é a mesma cidade", () => {
  assertEquals(normCity("BAURU (SP)"), normCity("Bauru"));
});

Deno.test("referências só da mesma cidade e depois do mesmo estado, nunca de outro estado", () => {
  const items = [{ n: "a", c: "Salvador", u: "BA" }, { n: "b", c: "Campinas", u: "SP" }, { n: "c", c: "BAURU (SP)", u: "SP" }];
  assertEquals(pickLocal(items, "Bauru", "SP", (x) => ({ city: x.c, uf: x.u })).map((x) => x.n), ["c", "b"]);
  assertEquals(pickLocal(items, "", "", (x) => ({ city: x.c, uf: x.u })), []);
});

Deno.test("últimos vendedores: mais recente primeiro, sem repetir e sem nomes numéricos", () => {
  assertEquals(recentSellers([{ name: "Ana", at: "2025-01-10" }, { name: "104356", at: "2026-05-01" }, { name: "Bruno", at: "2026-03-01" }, { name: "ana", at: "2026-04-02" }]),
    [{ nome: "ana", ultimo_contato: "2026-04-02" }, { nome: "Bruno", ultimo_contato: "2026-03-01" }]);
});

Deno.test("linha do tempo sem ruído de sincronização e com repetições agrupadas", () => {
  const out = compactTimeline([
    { event_type: "crm_deal_snapshot", event_timestamp: "2026-12-01T10:00:00Z" },
    { event_type: "astron_course_progress", entity_name: "Curso X", event_timestamp: "2026-12-01T09:00:00Z" },
    { event_type: "astron_course_progress", entity_name: "Curso X", event_timestamp: "2026-12-01T08:00:00Z" },
    { event_type: "form_response", entity_name: "Scanner", event_timestamp: "2025-11-01T08:00:00Z", snippet: "Quero um scanner" },
  ]);
  assertEquals(out, ["2026-12-01 · astron_course_progress · Curso X (×2)", "2025-11-01 · form_response · Scanner · Quero um scanner"]);
});

Deno.test("cadastro leva respostas de formulário e equipamentos preenchidos, sem campos vazios nem técnicos", () => {
  assertEquals(leadFacts({ nome: "Maria", tem_scanner: "Sim", sdr_perde_pacientes: "Sim", sdr_scanner_bancada_ip_hash: "x", equip_impressora: "", piperun_deals_history: [{}], email: null }),
    { nome: "Maria", tem_scanner: "Sim", sdr_perde_pacientes: "Sim" });
});

Deno.test("instagram vira endereço só quando o usuário é válido", () => {
  assertEquals(instagramUrl("@duggarcia"), "https://www.instagram.com/duggarcia");
  assertEquals(instagramUrl("https://instagram.com/dr.x/?hl=pt"), "https://www.instagram.com/dr.x");
  assertEquals(instagramUrl("não tem"), "");
});

Deno.test("formulário anterior leva o nome do formulário e cada resposta", () => {
  assertEquals(formEventLine("2026-12-01T17:59:43Z", { form_name: "Indicação", utm_campaign: "abc", responses: [{ label: "Possui scanner?", value: "Não" }, { label: "Vazio", value: "" }] }),
    "2026-12-01 · Indicação · campanha: abc · Possui scanner?: Não");
  assertEquals(formEventLine("2026-12-01", { label: "x" }), "");
});

Deno.test("proposta enviada leva itens, quantidade, valor e link", () => {
  assertEquals(proposalEventLine("2026-04-01T15:53:58Z", "Proposta 1", { funil: "Funil de vendas", link: "https://x/p.pdf", items: [{ quantity: 1, value: 49990, item: { name: "Scanner BLZ INO200" } }] }),
    "2026-04-01 · Proposta 1 · funil Funil de vendas · 1× Scanner BLZ INO200 (R$ 49990) · https://x/p.pdf");
});
