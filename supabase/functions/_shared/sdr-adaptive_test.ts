import { assertEquals } from "jsr:@std/assert@1";
import { adaptiveBlock, fieldValues, fieldVisible, matchProduct, qualification, trackInterest, type CatalogProduct, type FormField } from "./sdr-adaptive.ts";

const catalog: CatalogProduct[] = [
  { id: "chair", name: "CHAIRSIDE SMART A.I. PRO", category: "Soluções", aliases: [] },
  { id: "edge", name: "Impressora 3D Rayshape Edge Mini", category: "Impressoras 3D", aliases: ["Edge Mini"] },
  { id: "mars", name: "Impressora 3D Elegoo Mars 5 Ultra", category: "Impressoras 3D", aliases: [] },
  { id: "exo1", name: "exoplan - Software para planejamento de cirurgias guiadas", category: "Softwares", aliases: [] },
  { id: "exo2", name: "Ativação e Implantação exoplan RMS + Guide Creator", category: "Softwares", aliases: [] },
];
const field = (id: string, label: string, extra: Partial<FormField> = {}): FormField =>
  ({ id, label, field_type: "select", db_column: null, custom_field_name: null, options: [], required: true, order_index: 0, conditions: null, ...extra });

Deno.test("identifica o produto pelo nome comercial escrito na primeira mensagem", () => {
  const m = matchProduct("Olá, gostaria de receber mais informações sobre o CHAIRSIDE SMART A.I. PRO.", catalog);
  assertEquals(m.product?.id, "chair");
});
Deno.test("aceita apelido e variação de escrita, sem depender do nome inteiro", () => {
  assertEquals(matchProduct("vcs tem a edge mini?", catalog).product?.id, "edge");
  assertEquals(matchProduct("quanto custa a rayshape", catalog).product?.id, "edge");
});
Deno.test("palavra genérica de categoria não identifica produto", () => {
  const m = matchProduct("quero uma impressora 3d", catalog);
  assertEquals(m.product, null);
});
Deno.test("ambiguidade real devolve candidatos para confirmar com o contato", () => {
  const m = matchProduct("quero saber do exoplan", catalog);
  assertEquals(m.product, null);
  assertEquals(m.candidates.map((p) => p.id).sort(), ["exo1", "exo2"]);
});
Deno.test("interesse original é preservado e produtos citados depois viram adicionais", () => {
  const i = trackInterest(["quero o chairside smart ai pro", "tudo bem", "e a edge mini também"], catalog);
  assertEquals(i.original?.id, "chair");
  assertEquals(i.additional.map((p) => p.id), ["edge"]);
});
Deno.test("condições do formulário escondem e mostram campos pelas respostas anteriores", () => {
  const dep = field("b", "Qual scanner?", { conditions: { show_if: { logic: "AND", rules: [{ op: "is_not_empty", field_id: "a" }, { op: "not_in", field_id: "a", value: ["AINDA NÃO DIGITALIZO"] }] } } });
  assertEquals(fieldVisible(dep, {}), false);
  assertEquals(fieldVisible(dep, { a: "ainda não digitalizo" }), false);
  assertEquals(fieldVisible(dep, { a: "SIM, COM SCANNER PRÓPRIO" }), true);
});
Deno.test("cobertura usa o cadastro e respostas guardadas, e não pergunta o telefone no WhatsApp", () => {
  const fields = [
    field("n", "Nome completo", { db_column: "nome", order_index: 0 }),
    field("t", "Seu WhatsApp", { db_column: "telefone_raw", order_index: 1 }),
    field("a", "Qual sua área de atuação", { db_column: "area_atuacao", order_index: 2 }),
    field("p", "Perde pacientes por qual motivo", { order_index: 3 }),
    field("s", "Qual scanner?", { db_column: "equip_scanner", order_index: 4 }),
  ];
  const values = fieldValues(fields, { nome: "Ana", area_atuacao: "CLÍNICA OU CONSULTÓRIO", equip_scanner: null }, [{ field_id: "outro-form", field_label: "Perde pacientes por qual motivo", value: "PREÇO DO TRATAMENTO" }]);
  const q = qualification(fields, values);
  assertEquals(q.known.map((k) => k.label), ["Nome completo", "Qual sua área de atuação", "Perde pacientes por qual motivo"]);
  assertEquals(q.missing.map((f) => f.id), ["s"]);
  assertEquals(q.coverage, 75);
});
Deno.test("o bloco do prompt proíbe menus e não inventa produto quando nada foi identificado", () => {
  const text = adaptiveBlock({ interest: { original: null, additional: [], ambiguous: [] }, form: null, qualification: null, lead: { known: false, facts: [], history: [] }, knowledge: [] });
  assertEquals(text.includes("Não identificado no catálogo oficial"), true);
  assertEquals(text.includes("Conhecimento validado"), false);
});

Deno.test("produto-base vence os pacotes que levam o mesmo nome, mesmo escrito pela metade", () => {
  const cat: CatalogProduct[] = [
    { id: "base", name: "CHAIRSIDE SMART A.I. PRO", category: "Soluções", aliases: ["Chairside Smart AI Pro"] },
    { id: "dmc", name: "ChairSide Smart A.I. PRO + DMC", category: "Captura Digital", aliases: [] },
    { id: "medit", name: "ChairSide Smart A.I. PRO MEDIT", category: "Captura Digital", aliases: [] },
    { id: "i700", name: "ChairSide Smart A.I. PRO MEDIT i700w", category: "Captura Digital", aliases: [] },
  ];
  assertEquals(matchProduct("Quero saber mais sobre Smart AÍ pro", cat).product?.id, "base");
  assertEquals(matchProduct("quero o chairside com medit i700w", cat).product?.id, "i700");
});
Deno.test("a conversa segue o último produto citado, e o primeiro continua como interesse original", () => {
  const cat: CatalogProduct[] = [...catalog, { id: "cad", name: "DentalCAD - Software CAD da exocad", category: "CAD", aliases: [] }];
  const i = trackInterest(["Exocad", "Sim quero marcar", "Me fale do Chairside Smart AI Pro"], cat);
  assertEquals(i.original?.id, "cad");
  assertEquals(i.current?.id, "chair");
  assertEquals(adaptiveBlock({ interest: i, form: null, qualification: null, lead: { known: false, facts: [], history: [] }, knowledge: [] }).includes("Assunto da conversa agora: CHAIRSIDE SMART A.I. PRO"), true);
});
