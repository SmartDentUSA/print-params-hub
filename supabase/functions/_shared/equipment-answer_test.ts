import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { equipmentAnswerFields } from "./equipment-answer.ts";

Deno.test("raw PipeRun equipment answers are reduced to SIM/NÃO without losing the brand", () => {
  assertEquals(equipmentAnswerFields("tem_scanner", "SIM — Medit", {}), { tem_scanner: "SIM", scanner_marca: "Medit" });
  assertEquals(equipmentAnswerFields("tem_scanner", "SIM — Medit", { scanner_marca: "BLZ" }), { tem_scanner: "SIM" });
  assertEquals(equipmentAnswerFields("tem_impressora", "NÃO — Não digitaliza ainda", null), { tem_impressora: "NÃO" });
  assertEquals(equipmentAnswerFields("tem_impressora", "Não", { tem_impressora: "SIM" }), {});
  assertEquals(equipmentAnswerFields("tem_scanner", "SIM — Não digitaliza ainda", {}), {});
  assertEquals(equipmentAnswerFields("tem_scanner", "sem scanner ou não definido", {}), {});
  assertEquals(equipmentAnswerFields("tem_scanner", "SIM, COM SCANNER ALUGADO", { tem_scanner: "SIM" }), {});
});
