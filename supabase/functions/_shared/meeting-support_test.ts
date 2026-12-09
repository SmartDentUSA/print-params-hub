import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { httpUrl, plain, personCity, productTokens, sameProduct, socialUrl, waDigits } from "./meeting-support.ts";
import { findCity } from "./geo-br.ts";

Deno.test("a cidade usada é a da pessoa, nunca a da empresa", async () => {
  const r = await personCity({ cidade: "Limeira", uf: "SP", empresa_cidade: "Curitiba", empresa_nome: "DHRM EDITORA LTDA" }, () => Promise.resolve(null));
  assertEquals([r?.city.nome, r?.city.uf, r?.fonte], ["Limeira", "SP", "cadastro"]);
});

Deno.test("sem cidade no cadastro, o CEP da pessoa define a cidade; sem nada, não há região", async () => {
  const r = await personCity({ prof_cep: "13480-000", empresa_cidade: "Curitiba" }, () => Promise.resolve(findCity("Limeira", "SP")));
  assertEquals([r?.city.nome, r?.fonte], ["Limeira", "cep"]);
  assertEquals(await personCity({ empresa_cidade: "Curitiba" }, () => Promise.resolve(null)), null);
});

Deno.test("mesmo produto de interesse compara as palavras do produto com o que o cliente comprou", () => {
  const t = productTokens("46011942 · Scanner Intraoral BLZ INO200");
  assertEquals(t, ["scanner", "intraoral", "ino200"]);
  assertEquals(sameProduct(t, "SCANNER INTRAORAL BLZ INO200 + notebook"), true);
  assertEquals(sameProduct(t, "Resina 3D Smart Print Bio Vitality"), false);
  assertEquals(sameProduct([], "qualquer coisa"), false);
});

Deno.test("links e WhatsApp dos profissionais só saem quando válidos", () => {
  assertEquals(socialUrl("@dr.davidferreiraa", "https://www.instagram.com/"), "https://www.instagram.com/dr.davidferreiraa");
  assertEquals(socialUrl("https://www.youtube.com/@OPONTODECONTATO", "https://www.youtube.com/@"), "https://www.youtube.com/@OPONTODECONTATO");
  assertEquals(socialUrl("", "https://www.instagram.com/"), "");
  assertEquals(httpUrl("clinica.com.br"), "https://clinica.com.br/");
  assertEquals(httpUrl("https://a.co/x/https://b.co/y.pdf"), "");
  assertEquals(waDigits("(19) 99999-0000"), "5519999990000");
  assertEquals(waDigits("5511972558589"), "5511972558589");
  assertEquals(waDigits("123"), "");
  assertEquals(plain('["TÉCNICO EM PRÓTESE ODONTOLÓGICA"]'), "TÉCNICO EM PRÓTESE ODONTOLÓGICA");
  assertEquals(plain("CLÍNICO GERAL"), "CLÍNICO GERAL");
});
