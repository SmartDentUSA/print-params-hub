import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { relabelSpeakers, analysisDedupe, dueState, googleDocStamp, pickNotesDoc, sellerTasks, taskDueAt } from "./rules.ts";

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
