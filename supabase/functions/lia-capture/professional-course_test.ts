import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { joinPhone, professionalCourseCard, professionalCourseText } from "./professional-course.ts";

const prof = { nome: "ARTIFICIO PROTESE LTDA", prof_display_name: "Franscisco Mello", telefone_normalized: "+5516981238134" };
const course = { title: "OPTICAL EXPECTATION", whatsapp_ddi: "55", whatsapp_number: "16981238134", source_smartops_course_id: null };

Deno.test("curso do profissional: botão e mensagem em nome do profissional", () => {
  const card = professionalCourseCard(course, prof)!;
  assertEquals(card.cta_label, "Falar com Franscisco Mello");
  assertEquals(card.seller_name, "Franscisco Mello");
  assertEquals(card.wa_url, `https://wa.me/5516981238134?text=${encodeURIComponent("Olá Franscisco Mello, queria saber mais sobre este curso (OPTICAL EXPECTATION)")}`);
  assertEquals(professionalCourseText("Ana", "Curso X"), "Olá Ana, queria saber mais sobre este curso (Curso X)");
});

Deno.test("curso em coparticipação segue com o vendedor", () => {
  assertEquals(professionalCourseCard({ ...course, source_smartops_course_id: "abc" }, prof), null);
});

Deno.test("sem WhatsApp do profissional segue com o vendedor", () => {
  assertEquals(professionalCourseCard({ title: "X" }, { prof_display_name: "Ana" }), null);
});

Deno.test("telefone não repete o DDI", () => {
  assertEquals(joinPhone("55", "5516981238134"), "5516981238134");
  assertEquals(joinPhone("", "16981238134"), "5516981238134");
});
