import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTranscript, searchNotes, searchSegments } from "./meetingReport.ts";

const DOC = `Resumo
Fluxo Digital: Apresentação destacou a impressora 3D (00:19:30).

Próximas etapas
[Lucas] Enviar casos: mandar o PDF.

Transcrição
00:00:00

Lucas Fontana: Boa tarde, doutora.
Amanda Sakamoto: Boa tarde! Hoje eu perco paciente por causa do prazo do laboratório.
e isso me preocupa.
00:05:12
Lucas Fontana: Entendi, vamos ver a impressão no consultório.`;

test("separa as anotações da transcrição e identifica quem falou", () => {
  const t = parseTranscript(DOC);
  assert.deepEqual(t.speakers, ["Lucas Fontana", "Amanda Sakamoto"]);
  assert.equal(t.segments.length, 3);
  assert.equal(t.segments[1].text, "Boa tarde! Hoje eu perco paciente por causa do prazo do laboratório. e isso me preocupa.");
  assert.equal(t.segments[2].time, "00:05:12");
  assert.ok(t.notes.startsWith("Resumo") && !t.notes.includes("Boa tarde"));
});

test("documento só com anotações não vira transcrição com falantes", () => {
  const t = parseTranscript("Resumo\nFluxo Digital: Apresentação destacou a impressora 3D (00:19:30).");
  assert.equal(t.segments.length, 0);
  assert.ok(t.notes.includes("Fluxo Digital"));
});

test("busca ignora acentos e maiúsculas e filtra por falante", () => {
  const { segments, notes } = parseTranscript(DOC);
  assert.equal(searchSegments(segments, "LABORATORIO").length, 1);
  assert.equal(searchSegments(segments, "", "Lucas Fontana").length, 2);
  assert.equal(searchSegments(segments, "impressao", "Amanda Sakamoto").length, 0);
  assert.deepEqual(searchNotes(notes, "pdf"), ["Próximas etapas\n[Lucas] Enviar casos: mandar o PDF."]);
});
