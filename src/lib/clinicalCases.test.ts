import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ccCanTransition, ccConsolidateProducts, ccDatePrecision, ccDocumentedFollowup, ccElapsed, ccFollowupFolder, ccFormatDate,
  ccMetaDescription, ccNextStatuses, ccOptimizedFilename, ccProfessionalFolder, ccPublishBlockers, ccQuickMissing, ccSlug, ccVideoEmbed, ccVisibleSteps,
} from "./clinicalCases";

test("datas aceitam dia, mês/ano ou só ano e nunca são completadas", () => {
  assert.equal(ccDatePrecision("2027-01-15"), "dia");
  assert.equal(ccDatePrecision("2019-03"), "mes");
  assert.equal(ccDatePrecision("2015"), "ano");
  assert.equal(ccDatePrecision("2027-02-30"), null);
  assert.equal(ccDatePrecision("15/01/2027"), null);
  assert.equal(ccFormatDate("2019-03"), "março de 2019");
  assert.equal(ccFormatDate("2015"), "2015");
  assert.equal(ccFormatDate("2027-01-15"), "15/01/2027");
});

test("tempo decorrido segue as datas reais", () => {
  assert.equal(ccElapsed("2027-01-15", "2030-01-15"), "3 anos");
  assert.equal(ccElapsed("2027-01-15", "2027-07-15"), "6 meses");
  assert.equal(ccElapsed("2027-01-15", "2027-01-22"), "7 dias");
  assert.equal(ccElapsed("2027-01-15", "2028-07-14"), "1 ano e 5 meses");
  assert.equal(ccElapsed("2015", "2020"), "cerca de 5 anos");
  assert.equal(ccElapsed("2030-01-15", "2027-01-15"), "");
});

test("acompanhamento documentado vai só até a última avaliação", () => {
  // Executado há cinco anos, última avaliação aos seis meses → seis meses.
  const r = ccDocumentedFollowup({ execucao: "2022-01-10", conclusao: "2022-01-15" }, [{ evaluated_on: "2022-07-15" }, { evaluated_on: "2022-02-15" }]);
  assert.equal(r.label, "6 meses");
  assert.equal(r.last, "2022-07-15");
  assert.equal(ccDocumentedFollowup({ execucao: "2022-01-10" }, []).label, "");
});

test("nomes de arquivo e pastas seguem o padrão e não levam dados do paciente", () => {
  assert.equal(ccSlug("Reabilitação Estética — Dentes Anteriores"), "reabilitacao-estetica-dentes-anteriores");
  assert.equal(ccOptimizedFilename(["Reabilitação estética", "dentes anteriores", "antes"], "JPG"), "reabilitacao-estetica-dentes-anteriores-antes.jpg");
  assert.equal(ccOptimizedFilename(["Coroas Vitality", "acompanhamento 3 anos"], "webp", 2), "coroas-vitality-acompanhamento-3-anos-2.webp");
  assert.deepEqual(ccProfessionalFolder("Ana Souza", "51198037", "0248a7d0-7d46"), { name: "Ana Souza — 51198037", pending: false });
  assert.deepEqual(ccProfessionalFolder("Ana Souza", null, "0248a7d0-7d46"), { name: "Ana Souza — 0248a7d0", pending: true });
  assert.equal(ccFollowupFolder("2030-01-15", "2027-01-15"), "2030-01-15 — 3 anos");
});

test("aprovar e publicar são atos de administrador", () => {
  assert.deepEqual(ccNextStatuses("rascunho", false), ["submetido"]);
  assert.equal(ccCanTransition("em_revisao", "aprovado", false), false);
  assert.equal(ccCanTransition("em_revisao", "aprovado", true), true);
  assert.equal(ccCanTransition("aprovado", "publicado", false), false);
  assert.equal(ccCanTransition("rascunho", "publicado", true), false);
  assert.equal(ccCanTransition("publicado", "despublicado", true), true);
});

const full = {
  title: "Coroas anteriores", specialty: "Dentística", clinical_status: "concluido", dates: { execucao: "2027-01" },
  authors: [{ role: "autor_principal" }], media: [{ section: "inicial", is_primary: true }, { section: "resultado", is_primary: true }],
  authorizations: { paciente: true, veracidade: true, dados_pessoais: true, publicacao: true },
};

test("publicação exige data de execução, antes para o depois e autorizações", () => {
  assert.deepEqual(ccPublishBlockers(full), []);
  assert.ok(ccPublishBlockers({ ...full, dates: {} }).some((m) => m.includes("data de execução")));
  // Caso ainda em planejamento não exige data de execução.
  assert.ok(!ccPublishBlockers({ ...full, clinical_status: "em_planejamento", dates: {} }).some((m) => m.includes("data de execução")));
  assert.ok(ccPublishBlockers({ ...full, media: [{ section: "resultado", is_primary: true }] }).some((m) => m.includes("fotografia principal inicial")));
  assert.ok(ccPublishBlockers({ ...full, authorizations: { ...full.authorizations, paciente: false } }).some((m) => m.includes("Autorização do paciente")));
});

test("caso rápido lista o que falta sem bloquear o rascunho", () => {
  assert.deepEqual(ccQuickMissing({}), ["Autor", "Título", "Especialidade", "Data de execução", "Queixa principal", "Condição inicial", "Fotografia inicial", "Resultado clínico", "Fotografia final"]);
  assert.deepEqual(ccQuickMissing({ ...full, initial: { queixa: "x", condicao: "y" }, result: { descricao: "z" } }), []);
});

test("produtos do caso não se repetem entre etapas", () => {
  const out = ccConsolidateProducts([
    { products: [{ id: "a", name: "Resina Vitality" }, { name: "Scanner Externo", external: true }] },
    { products: [{ id: "a", name: "Resina Vitality" }, { name: "scanner externo", external: true }, { id: "b", name: "NanoClean PoD" }] },
  ]);
  assert.deepEqual(out.map((p) => p.name), ["Resina Vitality", "Scanner Externo", "NanoClean PoD"]);
});

test("meta description é factual e curta", () => {
  const d = ccMetaDescription({ title: "Coroas anteriores", specialty: "Dentística", procedure: "coroas impressas em dentes anteriores" }, "3 anos");
  assert.ok(d.length <= 160);
  assert.ok(d.includes("Acompanhamento de 3 anos"));
  assert.ok(!ccMetaDescription({ title: "X", specialty: "Dentística" }).includes("Acompanhamento"));
});

test("step by step tem só autor, identificação e etapas, e publica sem dados de paciente", () => {
  assert.deepEqual(ccVisibleSteps("step").map((s) => `${s.n} ${s.label}`), ["01 Autor", "02 Identificação", "03 Step by step"]);
  assert.equal(ccVisibleSteps("completo").length, 9);
  assert.equal(ccVisibleSteps("rapido").some((s) => s.key === "acompanhamento"), false);
  const step = { mode: "step", title: "Caracterização", authors: [{ role: "autor_principal" }], steps: [{ title: "Acabamento e caracterização", description: "Aplicar o glaze." }], authorizations: { veracidade: true, publicacao: true } };
  assert.deepEqual(ccPublishBlockers(step), []);
  assert.ok(ccPublishBlockers({ ...step, steps: [{ title: "Limpeza", description: "" }] }).some((m) => m.includes("ao menos uma etapa")));
  assert.ok(ccPublishBlockers({ ...step, authorizations: { veracidade: true } }).some((m) => m.includes("publicação")));
});

test("vídeo entra por link https: reconhece o player e recusa endereço inválido", () => {
  assert.deepEqual(ccVideoEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10"), { provider: "YouTube", embed_url: "https://www.youtube.com/embed/dQw4w9WgXcQ" });
  assert.equal(ccVideoEmbed("https://youtu.be/dQw4w9WgXcQ")?.embed_url, "https://www.youtube.com/embed/dQw4w9WgXcQ");
  assert.equal(ccVideoEmbed("https://www.youtube.com/shorts/dQw4w9WgXcQ")?.embed_url, "https://www.youtube.com/embed/dQw4w9WgXcQ");
  assert.equal(ccVideoEmbed("https://vimeo.com/123456789")?.embed_url, "https://player.vimeo.com/video/123456789");
  assert.deepEqual(ccVideoEmbed("https://www.instagram.com/reel/AbC123/"), { provider: "Instagram", embed_url: null });
  assert.equal(ccVideoEmbed("javascript:alert(1)"), null);
  assert.equal(ccVideoEmbed("http://youtube.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(ccVideoEmbed("meu video"), null);
});

test("step by step com depois exige a fotografia do antes", () => {
  const step = { mode: "step", title: "Caracterização", authors: [{ role: "autor_principal" }], steps: [{ title: "Acabamento", description: "Glaze." }], authorizations: { veracidade: true, publicacao: true } };
  const after = { section: "resultado", is_primary: true, status: "completed" }, before = { section: "inicial", is_primary: true, status: "completed" };
  assert.ok(ccPublishBlockers({ ...step, media: [after] } as any).some((m) => m.includes("antes")));
  assert.deepEqual(ccPublishBlockers({ ...step, media: [after, before] } as any), []);
});
