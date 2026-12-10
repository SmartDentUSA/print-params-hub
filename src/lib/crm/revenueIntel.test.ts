import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { cleanTranscriptFile, findQuote, monthLabel } from "./revenueIntel.ts";

describe("Revenue Intelligence — importação", () => {
  test("legenda .vtt perde cabeçalho, numeração e tempos e mantém as falas", () => {
    assert.equal(cleanTranscriptFile("WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\nAna: Bom dia\n\n2\n00:00:05.000 --> 00:00:08.000\nCarlos: Olá"), "Ana: Bom dia\n\nCarlos: Olá");
  });
  test("texto comum não é alterado", () => assert.equal(cleanTranscriptFile("Ana: temos 3 impressoras\nCarlos: ok"), "Ana: temos 3 impressoras\nCarlos: ok"));
  test("fala citada é localizada na transcrição mesmo com final diferente; fala inexistente não", () => {
    const t = "00:10 Ana: Eu já tenho um scanner da Medit e mando tudo para o laboratório.";
    assert.equal(findQuote(t, "eu já tenho um scanner da Medit e mando para fora"), 11);
    assert.equal(findQuote(t, "Vou fechar a compra amanhã"), -1);
  });
  test("mês abreviado", () => assert.equal(monthLabel("2026-11"), "nov/26"));
});
