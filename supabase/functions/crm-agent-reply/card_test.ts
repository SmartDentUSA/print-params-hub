import { assertEquals } from "jsr:@std/assert@1";
import { CARD_HANDOFF, cardAskMessage, cardHandoffPending, nextCardQuestion } from "./logic.ts";
import { applyCardAnswers } from "../_shared/sdr-answers.ts";
import { cardMissing, qualification, type FormField } from "../_shared/sdr-adaptive.ts";

const field = (id: string, label: string, db_column: string, extra: Partial<FormField> = {}): FormField =>
  ({ id, label, field_type: "select", db_column, custom_field_name: null, options: [], required: true, order_index: 0, conditions: null, ...extra });
const fields: FormField[] = [
  field("area", "Qual sua área de atuação", "area_atuacao", { order_index: 1, options: ["CLÍNICA OU CONSULTÓRIO", "LABORATÓRIO DE PRÓTESE"] }),
  field("esp", "Qual sua especialidade?", "especialidade", { order_index: 2, options: ["CLÍNICO GERAL", "PROTESISTA"] }),
  field("scan", "Atualmente, você digitaliza suas moldagens?", "tem_scanner", { order_index: 3, options: ["AINDA NÃO DIGITALIZO AS MOLDAGENS", "SIM, COM SCANNER INTRA ORAL PRÓPRIO"] }),
  field("qual", "Qual scanner?", "equip_scanner", { order_index: 4, conditions: { show_if: { logic: "AND", rules: [{ op: "equals", field_id: "scan", value: "SIM, COM SCANNER INTRA ORAL PRÓPRIO" }] } } }),
  field("imp", "Qual impressora você utiliza?", "impressora_modelo", { order_index: 5 }),
  field("obs", "Observações", "observacoes", { order_index: 6 }),
];

Deno.test("card vazio: faltam área, especialidade, scanner e impressora; campos fora do card não bloqueiam", () => {
  assertEquals(cardMissing(qualification(fields, {})).map((f) => f.id), ["area", "esp", "scan", "imp"]);
});

Deno.test("respostas da conversa completam o card e vão para o cadastro pela coluna", () => {
  const r = applyCardAnswers(fields, { area: "CLÍNICA OU CONSULTÓRIO" }, [
    { field: fields[1], value: "CLÍNICO GERAL" }, { field: fields[2], value: "AINDA NÃO DIGITALIZO AS MOLDAGENS" }, { field: fields[4], value: "ELEGOO" },
  ]);
  assertEquals(r.missing, []);
  assertEquals(r.extra, { especialidade: "CLÍNICO GERAL", tem_scanner: "AINDA NÃO DIGITALIZO AS MOLDAGENS", impressora_modelo: "ELEGOO" });
});

Deno.test("quem tem scanner próprio ainda precisa dizer qual", () => {
  const r = applyCardAnswers(fields, { area: "x", esp: "y", imp: "z" }, [{ field: fields[2], value: "SIM, COM SCANNER INTRA ORAL PRÓPRIO" }]);
  assertEquals(r.missing.map((f) => f.id), ["qual"]);
});

Deno.test("pergunta do card usa o texto do formulário e não se repete mais de duas vezes", () => {
  assertEquals(nextCardQuestion(["Qual sua área de atuação", "Qual sua especialidade?"], []), "Qual sua área de atuação?");
  const asked = [cardAskMessage("handoff", "Qual sua área de atuação?"), cardAskMessage("handoff", "Qual sua área de atuação?")];
  assertEquals(nextCardQuestion(["Qual sua área de atuação", "Qual sua especialidade?"], asked), "Qual sua especialidade?");
  assertEquals(nextCardQuestion([], asked), null);
});

Deno.test("encaminhamento retido pelo card é retomado só enquanto não foi registrado", () => {
  assertEquals(cardHandoffPending([`${CARD_HANDOFF}\n\nQual sua área de atuação?`, "Qual sua especialidade?"]), true);
  assertEquals(cardHandoffPending([cardAskMessage("coupon", "Qual sua área de atuação?")]), false);
  assertEquals(cardHandoffPending([cardAskMessage("handoff", "x?"), "Seu atendimento foi registrado ✅ Quem vai te atender é Evandro."]), false);
});
