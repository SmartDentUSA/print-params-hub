import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { relabelSpeakers, analysisDedupe, dueState, googleDocStamp, pickNotesDoc, sellerTasks, taskDueAt, normalizeCoverage, normalizeProcedures, PORTFOLIO_CATEGORIES, PROCEDURES } from "./rules.ts";

const START = "2026-11-10T21:27:00.000Z";
const END = "2026-11-10T22:27:00.000Z";

Deno.test("procura 15 min após o início; desiste 3 dias após o fim", () => {
  // Reunião feita antes do horário: até 12 h antes do início já confere os anexos do evento.
  assertEquals(dueState(START, END, new Date("2026-11-10T21:35:00Z")), "early");
  assertEquals(dueState(START, END, new Date("2026-11-10T10:00:00Z")), "early");
  assertEquals(dueState(START, END, new Date("2026-11-10T08:00:00Z")), "wait");
  assertEquals(dueState(START, END, new Date("2026-11-10T21:45:00Z")), "search");
  assertEquals(dueState(START, END, new Date("2026-11-14T22:40:00Z")), "give_up");
});

Deno.test("carimbo do nome do documento em Brasília", () => {
  assertEquals(googleDocStamp("2026-11-10T21:27:00.000Z"), "2026/11/10 18:27");
});

Deno.test("anexo do evento tem prioridade", () => {
  const r = pickNotesDoc({ attachments: [{ fileId: "A", title: "x - Anotações do Gemini", mimeType: "application/vnd.google-apps.document" }], folderDocs: [{ id: "B", name: "Apresentação Smart Dent · Danilo - Anotações do Gemini" }], eventSummary: "Apresentação Smart Dent · Danilo" });
  assertEquals(r?.id, "A");
});

Deno.test("na pasta, só aceita documento com o título do evento (nunca outra reunião)", () => {
  const docs = [
    { id: "X", name: "Reunião iniciada às 2026/11/10 18:30 GMT-03:00 - Anotações do Gemini" },
    { id: "Y", name: "Apresentação Smart Dent · Outro Cliente - 2026/11/10 18:27 - Anotações do Gemini" },
  ];
  assertEquals(pickNotesDoc({ attachments: [], folderDocs: docs, eventSummary: "Apresentação Smart Dent · Danilo Henrique" }), null);
  const ok = pickNotesDoc({ attachments: [], folderDocs: [...docs, { id: "Z", name: "Apresentação Smart Dent · Danilo Henrique · RMS - 2026/11/10 18:27 GMT-03:00 - Anotações do Gemini" }], eventSummary: "Apresentação Smart Dent · Danilo Henrique · RMS" });
  assertEquals(ok?.id, "Z");
});

Deno.test("só as tarefas do vendedor viram atividade, sem repetir", () => {
  const tasks = sellerTasks({ tarefas_sugeridas: [
    { titulo: "Enviar proposta", responsavel: "vendedor", prazo_dias: 2 },
    { titulo: "enviar  proposta", responsavel: "vendedor", prazo_dias: 0 },
    { titulo: "Conferir limite do cartão", responsavel: "lead", prazo_dias: 1 },
    { titulo: "Enviar casos impressos", responsavel: "vendedor", prazo_dias: 0 },
  ] });
  assertEquals(tasks.map((t) => t.titulo), ["Enviar proposta", "Enviar casos impressos"]);
});

Deno.test("tarefa só recebe prazo quando a reunião combinou um", () => {
  assertEquals(taskDueAt("2026-11-10T22:27:00.000Z", 2), "2026-11-12T22:27:00.000Z");
  assertEquals(taskDueAt("2026-11-10T22:27:00.000Z", 0), null);
  assertEquals(taskDueAt(null, 2), null);
});

Deno.test("cada reunião agendada no CRM tem a própria análise", () => {
  assertEquals(analysisDedupe({ deal_id: 123 }), "meetanalysis:123");
  assertEquals(analysisDedupe({ deal_id: 123, crm_activity_id: "a1" }), "meetanalysis:crm:a1");
});

Deno.test("fala da conta organizadora é atribuída ao vendedor responsável", () => {
  assertEquals(relabelSpeakers("Oraculo SmartDent: Alô\nOráculo Smartdent: oi", "Danilo Henrique"), "Danilo Henrique: Alô\nDanilo Henrique: oi");
  assertEquals(relabelSpeakers("Oraculo SmartDent: Alô", ""), "Oraculo SmartDent: Alô");
});

Deno.test("portfólio: sempre as 11 categorias na ordem; só conta o que o vendedor citou", () => {
  const out = normalizeCoverage([{ categoria: "resinas 3d", citou: true, produtos: ["Vitality"], evidencia: "falou da Vitality" }, { categoria: "Cimentos", citou: false, produtos: ["x"], evidencia: "y" }, { categoria: "Inventada", citou: true, produtos: [], evidencia: "" }]);
  assertEquals(out.map((c) => c.categoria), [...PORTFOLIO_CATEGORIES]);
  assertEquals(out.length, 11);
  assertEquals(out.filter((c) => c.citou).map((c) => [c.categoria, c.produtos]), [["Resinas 3D", ["Vitality"]]]);
  assertEquals(out.find((c) => c.categoria === "Cimentos"), { categoria: "Cimentos", citou: false, produtos: [], evidencia: "" });
});

Deno.test("procedimentos: sempre os 7 na ordem; sem informação vira não mencionado", () => {
  const out = normalizeProcedures([{ procedimento: "Guias cirurgicos", situacao: "faz", evidencia: "disse na reunião" }, { procedimento: "Inlay/Onlay", situacao: "talvez", evidencia: "?" }]);
  assertEquals(out.map((p) => p.procedimento), [...PROCEDURES]);
  assertEquals(out.find((p) => p.procedimento === "Guias cirúrgicos")?.situacao, "faz");
  assertEquals(out.find((p) => p.procedimento === "Inlay/Onlay"), { procedimento: "Inlay/Onlay", situacao: "nao_mencionado", evidencia: "" });
  assertEquals(normalizeProcedures(undefined).every((p) => p.situacao === "nao_mencionado"), true);
});
