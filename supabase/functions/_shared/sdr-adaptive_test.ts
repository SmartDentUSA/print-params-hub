import { assert, assertEquals } from "jsr:@std/assert@1";
import { adaptiveBlock, fieldValues, fieldVisible, matchProduct, pageLines, qualification, trackInterest, type CatalogProduct, type FormField } from "./sdr-adaptive.ts";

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
Deno.test("Custo pronto prevalece sobre respostas antigas que negam saber o preço", () => {
  const text = adaptiveBlock({ interest: { original: catalog[0], additional: [], ambiguous: [] }, form: null, qualification: null, lead: { known: false, facts: [], history: [] }, knowledge: [], prices: ["Custo de material já calculado: Resina — R$ 1.925,00 ÷ 66 = aproximadamente R$ 29,17 por peça."] });
  assert(text.includes("R$ 29,17 por peça"));
  assert(text.includes("prevalecem sobre mensagens antigas"));
  assert(text.includes("não apenas a fórmula"));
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

Deno.test("mapa de dores e objeções: só o produto em conversa, sem nomes, contando reuniões distintas", async () => {
  const { meetingInsights, adaptiveBlock } = await import("./sdr-adaptive.ts");
  const catalog = [
    { id: "edge", name: "Impressora 3D Rayshape Edge Mini", category: "Impressoras", aliases: ["Edge Mini"] },
    { id: "blz", name: "Scanner Intraoral BLZ INO200", category: "Scanners", aliases: ["BLZ"] },
  ];
  const meeting = (id: string, extra: Record<string, unknown> = {}) => ({ id, review_status: "pendente", metadata: {}, analysis: {
    interesse_original: "Impressora 3D Rayshape Edge Mini, conhecida por anúncio", cliente_nome: "Pedro Machado", participantes: [{ nome: "Pedro Machado" }],
    comprador: { dores: [{ tipo: "financeira", texto: "Pedro Machado precisa preservar caixa e ver se o equipamento se paga." }] },
    objecoes: [
      { especifica: "Abertura do sistema de resinas", tipo: "objecao", produto: "Rayshape Edge Mini", intensidade: "alta", sdr: "antecipavel", argumento_vendedor: "ARGUMENTO NÃO VALIDADO" },
      { especifica: "Abertura do sistema de resinas", tipo: "objecao", produto: "Rayshape Edge Mini" },
      { especifica: "Transporte entre duas clínicas", tipo: "duvida", produto: "Scanner BLZ" },
    ], ...extra } });
  const rows = [meeting("a"), meeting("b"), { ...meeting("h"), metadata: { homologacao: { ativo: true } } }, { ...meeting("r"), review_status: "reprovada" }];
  const out = meetingInsights(rows, catalog[0], catalog)!;
  assertEquals(out.reunioes, 2);
  assertEquals(out.escopo, "produto");
  assertEquals(out.objecoes.length, 1);
  assert(out.objecoes[0].startsWith("Abertura do sistema de resinas (objeção, em 2 reuniões; pesa na decisão; dá para antecipar no WhatsApp"));
  assert(out.dores[0].startsWith("o cliente precisa preservar caixa"));
  const block = adaptiveBlock({ interest: { original: catalog[0], additional: [], ambiguous: [] }, form: null, qualification: null, lead: { known: false, facts: [], history: [] }, knowledge: [], insights: out });
  assert(block.includes("Dores e objeções vistas nas reuniões analisadas"));
  assertEquals(/Pedro|Machado|ARGUMENTO|Transporte/.test(block), false);
  // Scanner: só a objeção dele; a dor da reunião da impressora não é atribuída ao scanner.
  const blz = meetingInsights(rows, catalog[1], catalog)!;
  assertEquals(blz.dores.length, 0);
  assertEquals(blz.objecoes.length, 1);
  // Produto sem reunião e sem categoria em comum: nada.
  assertEquals(meetingInsights(rows, { id: "x", name: "Resina Vitality", category: "Resinas", aliases: [] }, [...catalog, { id: "x", name: "Resina Vitality", category: "Resinas", aliases: [] }]), null);
});

Deno.test("conteúdo publicado entra como posição da Smart Dent, sem ressalvas de imparcialidade", () => {
  const text = adaptiveBlock({ interest: { original: null, additional: [], ambiguous: [] }, form: null, qualification: null, lead: { known: false, facts: [], history: [] },
    knowledge: ["Artigo publicado (conteúdo oficial da Smart Dent): Edge Mini — 30 a 35 facetas em 12 minutos."] });
  assertEquals(text.includes("## Postura: você é a Smart Dent"), true);
  assertEquals(text.includes("## Conteúdo oficial publicado pela Smart Dent"), true);
  assertEquals(text.includes("30 a 35 facetas em 12 minutos"), true);
  for (const hedge of ["não amplia autorização", "referência, não validação", "Não conclua que a FDA", "não afirme compatibilidade de Anycubic W2"]) assertEquals(text.includes(hedge), false);
  assertEquals(text.includes("o que não está escrito em nenhum bloco acima você não afirma"), true);
});

Deno.test("Rendimento cadastrado entra na orientação do SDR antes de cálculos genéricos", () => {
  const text = adaptiveBlock({ interest: { original: null, additional: [], ambiguous: [] }, form: null, qualification: null,
    lead: { known: false, facts: [], history: [] }, knowledge: [
      "Rendimento por frasco (catálogo Smart Dent): Smart Print Bio Bite Splint +Flex — 1000 g — Placas miorrelaxantes: aproximadamente 66 unidades por frasco.",
    ] });
  assertEquals(text.includes("## Rendimento aproximado por frasco — dados dos cards do catálogo"), true);
  assertEquals(text.includes("1000 g — Placas miorrelaxantes: aproximadamente 66"), true);
  assertEquals(text.includes("1 kg equivale a 1000 g"), true);
  assertEquals(text.includes("não peça ao contato consumo em gramas por peça quando a linha já responde"), true);
  assertEquals(text.includes("Não confunda rendimento do frasco com quantidade por plataforma"), true);
});

Deno.test("Frases de depoimentos não viram afirmações técnicas nem promessa para outro lead", () => {
  const text = adaptiveBlock({ interest: { original: null, additional: [], ambiguous: [] }, form: null, qualification: null,
    lead: { known: false, facts: [], history: [] }, knowledge: ["Depoimento publicado (Edge Mini; Dra. Ana): Ganhei autonomia no meu fluxo digital."] });
  assert(text.includes("## Frases de impacto de depoimentos publicados"));
  assert(text.includes("Ganhei autonomia no meu fluxo digital."));
  assert(text.includes("não como promessa de resultado igual para todos nem validação clínica/regulatória"));
  assert(text.includes("nunca inventar ou combinar falas"));
  assertEquals(text.includes("## Conhecimento validado sobre o produto"), false);
});

Deno.test("landing page vira linhas de texto, sem preço, condições nem links", () => {
  const lines = pageLines({
    hero: { title: "Chairside Smart A.I. Pro", sub: "Escaneamento, desenho com IA e impressão 3D dentro da clínica.", image_url: "https://x/y.png" },
    faq: { title: "Perguntas frequentes", items: [{ q: "É só um scanner?", a: "Não. É um conjunto de captura, CAD e impressão." }] },
    price: { value: "R$ 99.000,00 à vista no boleto" }, conditions: { text: "Parcelamento em até 12x sem juros no cartão" },
  });
  assertEquals(lines, ["Escaneamento, desenho com IA e impressão 3D dentro da clínica.", "É só um scanner? — Não. É um conjunto de captura, CAD e impressão."]);
});

Deno.test("transcrição do áudio da landing page entra inteira, em trechos de até 400 caracteres", () => {
  const texto = Array.from({ length: 12 }, (_, i) => `Ponto ${i + 1}: o DentalCAD tem módulos para coroas, pontes e protocolos sobre implante.`).join(" ");
  const lines = pageLines({ hero: { audio: { url: "https://x/lp-audio/a.mp3", label: "Ouvir", transcript: texto } } });
  assert(lines.length >= 2);
  assert(lines.every((l) => l.length <= 400));
  assertEquals(lines.join(" "), texto);
});
