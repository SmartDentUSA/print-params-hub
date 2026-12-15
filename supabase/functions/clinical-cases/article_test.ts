import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildArticleHtml } from "./article.ts";

const base = {
  c: { title: "Coroas anteriores", specialty: "Dentística", clinical_status: "concluido", dates: { execucao: "2027-01-10", conclusao: "2027-01-15" }, initial: { queixa: "Dentes <escurecidos>" }, planning: {}, result: { descricao: "Resultado estável." }, conclusion: {} },
  authors: [{ name: "Ana Souza", role: "autor_principal", cro: "12345", photo_url: null }],
  steps: [{ id: "s1", title: "Manufatura", products: [{ id: "p1", name: "Resina Vitality" }] }, { id: "s2", title: "Limpeza", products: [{ id: "p1", name: "Resina Vitality" }] }],
  followups: [
    { id: "f1", evaluated_on: "2027-07-15", editorial_status: "publicado", condition: "sem_alteracao", description: "Sem alterações.", aspects: { Brilho: { state: "sem_alteracao" }, Trincas: { state: "nao_avaliado" } }, events: [] },
    { id: "f2", evaluated_on: "2030-01-15", editorial_status: "rascunho", description: "Rascunho privado", aspects: {}, events: [] },
  ],
  media: [
    { id: "m1", section: "inicial", is_primary: true, position: 1, public_url: "https://x/antes.jpg", alt_text: "Antes", view_type: "principal" },
    { id: "m2", section: "resultado", is_primary: true, position: 1, public_url: "https://x/depois.jpg", alt_text: "Depois", view_type: "principal" },
  ],
};

Deno.test("artigo mostra só o que foi preenchido e aprovado", () => {
  const html = buildArticleHtml(base);
  assert(html.includes("Antes e depois"));
  assert(html.includes("Dentes &lt;escurecidos&gt;"), "texto do profissional é escapado");
  assert(!html.includes("<h2>Planejamento</h2>"), "seção vazia não aparece");
  assert(html.includes("15/07/2027 — 6 meses"));
  assert(html.includes("Acompanhamento documentado: 6 meses"), "período vai só até a última avaliação aprovada");
  assert(!html.includes("Rascunho privado"), "acompanhamento não aprovado fica fora");
  assert(html.includes("Brilho: Sem alteração observada") && !html.includes("Trincas"), "aspecto não avaliado não é publicado");
  assertEquals(html.split("Resina Vitality</li>").length - 1, 1, "produto consolidado sem repetição");
  assert(html.includes("Figura 1.") && html.includes("Figura 2."));
});

Deno.test("sem fotografia do depois não há comparação", () => {
  const html = buildArticleHtml({ ...base, media: [base.media[0]] });
  assert(!html.includes("Antes e depois"));
  assert(html.includes("Documentação inicial"));
});

Deno.test("step by step publica só o processo, sem status clínico nem aviso de resultado", () => {
  const html = buildArticleHtml({ ...base, c: { title: "Caracterização", mode: "step", clinical_status: "concluido", dates: {}, initial: {}, planning: {}, result: {}, conclusion: {} }, followups: [], media: [] });
  assert(html.includes("Etapa 01 — Manufatura"));
  assert(!html.includes("Concluído"));
  assert(!html.includes("Resultados individuais"));
  assert(html.includes("Step by step documentado"));
});

Deno.test("vídeos aparecem na etapa certa, com player só para endereço reconhecido", () => {
  const html = buildArticleHtml({ ...base, c: { ...base.c, mode: "step", videos: [
    { id: "v1", url: "https://youtu.be/dQw4w9WgXcQ", title: "Aplicação do <glaze>", section: "etapa", step_id: "s2" },
    { id: "v2", url: "https://www.instagram.com/reel/AbC123/", title: "Resultado", section: "resultado" },
    { id: "v3", url: "javascript:alert(1)", section: "resultado" },
    { id: "v4", url: "https://youtu.be/aaaaaaaaaaa", section: "etapa", step_id: "apagada" },
  ] }, media: [] });
  const s2 = html.slice(html.indexOf("Etapa 02"));
  assert(s2.includes('src="https://www.youtube.com/embed/dQw4w9WgXcQ"'));
  assert(html.includes("Aplicação do &lt;glaze&gt;"));
  assert(html.includes('href="https://www.instagram.com/reel/AbC123/"'));
  assert(!html.includes("javascript:") && !html.includes("aaaaaaaaaaa"));
});
