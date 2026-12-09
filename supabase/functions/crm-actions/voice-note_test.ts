import { assertEquals } from "jsr:@std/assert@1";
import { voiceNoteExtension, voiceNoteProblem } from "./voice-note.ts";

Deno.test("nota por voz: aceita gravação do navegador de até 5 minutos", () => {
  assertEquals(voiceNoteProblem({ bytes: 200_000, seconds: 40, mime: "audio/webm;codecs=opus" }), null);
  assertEquals(voiceNoteProblem({ bytes: 200_000, seconds: 300, mime: "audio/mp4" }), null);
});
Deno.test("nota por voz: recusa mais de 5 minutos, gravação vazia e arquivo que não é áudio", () => {
  assertEquals(voiceNoteProblem({ bytes: 200_000, seconds: 301, mime: "audio/webm" }), "A nota por voz pode ter no máximo 5 minutos.");
  assertEquals(voiceNoteProblem({ bytes: 200, seconds: 3, mime: "audio/webm" }), "A gravação ficou curta demais. Grave novamente.");
  assertEquals(voiceNoteProblem({ bytes: 200_000, seconds: 10, mime: "video/mp4" }), "Formato de áudio não aceito. Grave pelo botão do microfone.");
});
Deno.test("nota por voz: extensão conforme o formato", () => {
  assertEquals(voiceNoteExtension("audio/webm"), "webm");
  assertEquals(voiceNoteExtension("audio/mp4"), "m4a");
});
