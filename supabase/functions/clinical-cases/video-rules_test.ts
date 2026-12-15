import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { validateVideoFile, professionalVideoFolder } from "./video-rules.ts";
Deno.test("arquivos MP4 MOV WebM são aceitos até o limite", () => {
  for (const mime of ["video/mp4", "video/quicktime", "video/webm"]) assertEquals(validateVideoFile(200 * 1024 * 1024, mime), null);
  assertEquals(validateVideoFile(200 * 1024 * 1024 + 1, "video/mp4"), "Envie um vídeo de até 200 MB.");
  assertEquals(validateVideoFile(0, "video/mp4"), "Envie um vídeo de até 200 MB.");
  assertEquals(validateVideoFile(10, "image/jpeg"), "Envie vídeo em MP4, MOV ou WebM.");
});
Deno.test("pasta identifica o profissional mesmo entre homônimos", () => {
  assertEquals(professionalVideoFolder(" Ana Souza ", "id-a"), "Ana Souza — id-a");
  assertEquals(professionalVideoFolder("Ana Souza", "id-b"), "Ana Souza — id-b");
});
