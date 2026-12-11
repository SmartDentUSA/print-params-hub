import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { answerTargets, validateAnswers } from "./sdr-answers.ts";
import { adaptiveBlock, essentialMissing, pickRelevant, qualification, type FormField } from "./sdr-adaptive.ts";

const f = (id: string, label: string, o: Partial<FormField> = {}): FormField => ({ id, label, field_type: "select", db_column: null, custom_field_name: null, options: [], required: true, order_index: 0, conditions: null, ...o });
const fields = [
  f("n", "Nome completo", { field_type: "text", db_column: "nome", order_index: 0 }),
  f("a", "Qual sua área de atuação", { db_column: "area_atuacao", options: ["Clínica ou consultório", "Laboratório"], order_index: 1 }),
  f("s", "Atualmente, você digitaliza suas moldagens?", { db_column: "tem_scanner", options: ["Sim, com scanner intraoral", "Não"], order_index: 2 }),
  f("q", "Qual scanner?", { db_column: "equip_scanner", options: ["Medit i700", "Outro"], order_index: 3, conditions: { show_if: { rules: [{ op: "contains", field_id: "s", value: "Sim" }] } } }),
  f("c", "Qual equipamento de cura?", { required: false, order_index: 4 }),
];

Deno.test("respostas da conversa: só campos vazios e visíveis, nunca a identificação", () => {
  assertEquals(answerTargets(fields, {}).map((x) => x.id), ["a", "s", "c"]);
  assertEquals(answerTargets(fields, { a: "Laboratório", s: "Sim, com scanner intraoral" }).map((x) => x.id), ["q", "c"]);
});

Deno.test("respostas da conversa: com opções só vale a opção exata do formulário; fora da lista é descartado", () => {
  const targets = answerTargets(fields, {});
  const raw = 'ok {"respostas":[{"n":1,"valor":"laboratorio"},{"n":2,"valor":"tenho um scanner"},{"n":3,"valor":"Uso uma Wash and Cure"},{"n":9,"valor":"x"}]}';
  assertEquals(validateAnswers(raw, targets).map((a) => [a.field.id, a.value]), [["a", "Laboratório"], ["c", "Uso uma Wash and Cure"]]);
  assertEquals(validateAnswers("não é json", targets), []);
});

Deno.test("demonstração só depois do perfil essencial, mesmo que um fluxo comece por ela", () => {
  const ctx = (values: Record<string, string>) => ({ interest: { original: null, additional: [], ambiguous: [] }, form: { name: "F" }, qualification: qualification(fields, values), lead: { known: true, facts: [], history: [] }, knowledge: [] });
  assertEquals(essentialMissing(qualification(fields, {})).map((x) => x.id), ["a", "s"]);
  assertEquals(adaptiveBlock(ctx({})).includes("Demonstração: ainda não ofereça"), true);
  const done = { a: "Laboratório", s: "Não" };
  assertEquals(essentialMissing(qualification(fields, done)), []);
  assertEquals(adaptiveBlock(ctx(done)).includes("Demonstração: liberada"), true);
});

Deno.test("conhecimento do catálogo: entram os trechos ligados à pergunta, na ordem do cadastro", () => {
  const items = ["Benefício: fluxo rápido", "Pergunta comum: Qual a garantia? — 12 meses", "Pergunta comum: Precisa de computador? — Sim", "Pergunta comum: Como funciona a garantia estendida? — Opcional"];
  assertEquals(pickRelevant(items, "qual é a garantia do equipamento", 2), [items[1], items[3]]);
  assertEquals(pickRelevant(items, "", 2), [items[0], items[1]]);
});
