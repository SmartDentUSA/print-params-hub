// Curso feito pelo próprio profissional (sem coparticipação Smart Dent): ao fim da conversa
// o contato mostrado é o do profissional, não o do vendedor.
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();

export type ProfessionalCourseRow = {
  title?: string | null;
  source_smartops_course_id?: string | null;
  whatsapp_ddi?: string | null;
  whatsapp_number?: string | null;
};
export type ProfessionalRow = {
  nome?: string | null;
  prof_display_name?: string | null;
  prof_photo_url?: string | null;
  prof_course_wa_ddi?: string | null;
  prof_course_wa_number?: string | null;
  prof_wa_ddi?: string | null;
  prof_wa_number?: string | null;
  telefone_normalized?: string | null;
};

/** DDI + número, sem repetir o DDI quando o número já veio completo. */
export function joinPhone(ddi: unknown, number: unknown): string {
  const n = digits(number);
  if (!n) return "";
  const d = digits(ddi) || "55";
  return n.length >= 12 && n.startsWith(d) ? n : `${d}${n}`;
}

export function professionalCourseText(name: string, title: string) {
  return `Olá ${name}, queria saber mais sobre este curso (${title})`;
}

/** Cartão do profissional; null quando o curso é em coparticipação ou falta nome/WhatsApp (segue o vendedor). */
export function professionalCourseCard(course: ProfessionalCourseRow | null, prof: ProfessionalRow | null) {
  if (!course || !prof || course.source_smartops_course_id) return null;
  const name = clean(prof.prof_display_name) || clean(prof.nome);
  const title = clean(course.title);
  const phone = joinPhone(course.whatsapp_ddi, course.whatsapp_number)
    || joinPhone(prof.prof_course_wa_ddi, prof.prof_course_wa_number)
    || joinPhone(prof.prof_wa_ddi, prof.prof_wa_number)
    || digits(prof.telefone_normalized);
  if (!name || !title || phone.length < 10) return null;
  return {
    kind: "professional" as const,
    seller_name: name,
    seller_first_name: name.split(" ")[0],
    photo_url: clean(prof.prof_photo_url) || null,
    deal_id: null,
    cta_label: `Falar com ${name}`,
    role_label: "Responsável pelo curso",
    wa_url: `https://wa.me/${phone}?text=${encodeURIComponent(professionalCourseText(name, title))}`,
  };
}
