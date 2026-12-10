import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { cleanTranscriptFile } from "./revenueIntel.ts";

describe("Revenue Intelligence — importação", () => {
  test("legenda .vtt perde cabeçalho, numeração e tempos e mantém as falas", () => {
    assert.equal(cleanTranscriptFile("WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\nAna: Bom dia\n\n2\n00:00:05.000 --> 00:00:08.000\nCarlos: Olá"), "Ana: Bom dia\n\nCarlos: Olá");
  });
  test("texto comum não é alterado", () => assert.equal(cleanTranscriptFile("Ana: temos 3 impressoras\nCarlos: ok"), "Ana: temos 3 impressoras\nCarlos: ok"));
});
