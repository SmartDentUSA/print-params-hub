// SDR Adaptativo — o que o contato respondeu na conversa vira resposta do formulário oficial do produto.
// Só usa campos que já existem no formulário (nunca cria campo), só preenche o que está vazio e nunca passa pelo
// cadastro de formulários (`smart-ops-ingest-lead`), para não contar como nova conversão nem criar negócio.
// deno-lint-ignore-file no-explicit-any
import { CARD_COLUMNS, cardMissing, fieldVisible, normText, qualification, type FormField } from "./sdr-adaptive.ts";

/** Identificação do contato não é preenchida pela conversa: vem do WhatsApp e do cadastro. */
const IDENTITY = new Set(["nome", "email", "telefone_raw", "telefone_normalized"]);
export type ChatAnswer = { field: FormField; value: string };

/** Campos visíveis e ainda sem resposta que a conversa pode preencher. */
export function answerTargets(fields: FormField[], values: Record<string, string>): FormField[] {
  return [...fields].sort((a, b) => a.order_index - b.order_index)
    .filter((f) => !IDENTITY.has(f.db_column ?? "") && !["email", "phone"].includes(f.field_type) && !values[f.id] && fieldVisible(f, values));
}

/** Pedido ao modelo: só devolver o que o contato disse de forma explícita, com a opção exata quando o campo tem opções. */
export function extractionPrompt(targets: FormField[]): string {
  return [
    "Você lê uma conversa de WhatsApp entre um contato e um assistente e identifica o que o CONTATO informou sobre si.",
    "Responda SOMENTE com um JSON no formato {\"respostas\":[{\"n\":<número do campo>,\"valor\":\"<valor>\"}]}. Sem texto fora do JSON.",
    "Regras: inclua um campo só quando o contato disse aquilo de forma explícita na conversa; nunca deduza, nunca invente e nunca use o que o assistente disse. Quando o campo tiver opções, o valor deve ser EXATAMENTE uma das opções listadas; se nenhuma opção corresponder ao que foi dito, não inclua o campo. Sem nada a registrar, devolva {\"respostas\":[]}.",
    "Campos:",
    ...targets.map((f, i) => `${i + 1}. ${f.label.trim()}${f.options.length ? ` — opções: ${f.options.map((o) => String(o).trim()).join(" | ")}` : " — texto curto"}`),
  ].join("\n");
}

/** Confere a saída do modelo: campo precisa estar entre os pedidos; com opções, só vale a opção exata do formulário. */
export function validateAnswers(raw: string, targets: FormField[]): ChatAnswer[] {
  let data: any = null;
  try { data = JSON.parse(String(raw ?? "").replace(/^[^{]*/, "").replace(/[^}]*$/, "")); } catch { return []; }
  const out: ChatAnswer[] = [], seen = new Set<string>();
  for (const r of Array.isArray(data?.respostas) ? data.respostas : []) {
    const field = targets[Number(r?.n) - 1];
    const said = String(r?.valor ?? "").replace(/\s+/g, " ").trim();
    if (!field || !said || seen.has(field.id) || said.length > 200) continue;
    let value = said;
    if (field.options.length) {
      const opt = field.options.find((o) => normText(o) === normText(said));
      if (!opt) continue;
      value = String(opt).trim();
    }
    seen.add(field.id);
    out.push({ field, value });
  }
  return out;
}

/**
 * Lê a conversa, valida e grava: resposta do formulário (`smartops_form_field_responses`), coluna do cadastro quando o campo
 * tem coluna e ela está vazia, e uma linha na timeline. Qualquer falha aqui é só registrada: nunca impede o atendimento.
 */
export async function saveChatAnswers(sb: any, o: {
  lead: Record<string, unknown> | null; form: { id: string; name: string; fields: FormField[] } | null; values: Record<string, string>;
  history: { role: string; content: string }[]; aiText(instructions: string, input: unknown[]): Promise<string>; key: string; agent: string; profileOnly?: boolean;
}): Promise<{ saved: { label: string; value: string }[] }> {
  const leadId = o.lead?.id ? String(o.lead.id) : null;
  if (!leadId || !o.form) return { saved: [] };
  const targets = answerTargets(o.form.fields, o.values).slice(0, 14);
  if (!targets.length || !o.history.some((m) => m.role === "user")) return { saved: [] };
  const talk = o.history.slice(-30).map((m) => `${m.role === "user" ? "Contato" : "Assistente"}: ${m.content}`).join("\n").slice(-12_000);
  const answers = validateAnswers(await o.aiText(extractionPrompt(targets), [{ role: "user", content: talk }]), targets);
  const saved: { label: string; value: string }[] = [], filled = new Set<string>();
  for (const a of answers) {
    // Perguntas do card sem formulário do produto: só o cadastro é preenchido, sem resposta atribuída a um formulário que o lead não respondeu.
    if (!o.profileOnly) {
      const { error } = await sb.from("smartops_form_field_responses").insert({ form_id: o.form.id, field_id: a.field.id, lead_id: leadId, value: a.value, field_label: a.field.label.trim() });
      if (error) { console.error("[sdr-answers] resposta", a.field.label, error.message); continue; }
    }
    saved.push({ label: a.field.label.trim(), value: a.value });
    const col = a.field.db_column;
    const current = col ? o.lead![col] : null;
    if (col && !filled.has(col) && (current == null || String(current).trim() === "")) {
      filled.add(col);
      const up = await sb.from("lia_attendances").update({ [col]: a.value }).eq("id", leadId).is("merged_into", null).is(col, null);
      if (up.error) console.error("[sdr-answers] cadastro", col, up.error.message);
    }
  }
  if (saved.length) {
    const { error } = await sb.from("lead_activity_log").insert({
      lead_id: leadId, event_type: "sdr_chat_answers", event_timestamp: new Date().toISOString(), source_channel: "crm_agente", dedupe_hash: `sdr:answers:${o.key}`,
      event_data: { answers: saved.map((s) => `${s.label}: ${s.value}`), form: o.profileOnly ? "Dados do cadastro" : o.form.name, agent: o.agent },
    });
    if (error && error.code !== "23505") console.error("[sdr-answers] timeline", error.message);
  }
  return { saved };
}

/** Perguntas do card ainda sem resposta depois de somar o que o contato disse na conversa; `extra` leva essas respostas ao cadastro pela coluna. */
export function applyCardAnswers(fields: FormField[], values: Record<string, string>, answers: ChatAnswer[]): { missing: FormField[]; extra: Record<string, string> } {
  const merged = { ...values }, extra: Record<string, string> = {};
  for (const a of answers) {
    if (!merged[a.field.id]) merged[a.field.id] = a.value;
    const col = a.field.db_column;
    if (col && CARD_COLUMNS.has(col) && !extra[col]) extra[col] = a.value;
  }
  return { missing: cardMissing(qualification(fields, merged)), extra };
}
/** Estado do card nesta conversa: o que falta perguntar e o que o contato já respondeu (lido uma vez pela IA, com as opções exatas do formulário). */
export async function cardProfile(o: {
  form: { fields: FormField[] }; values: Record<string, string>; history: { role: string; content: string }[];
  aiText(instructions: string, input: unknown[]): Promise<string>;
}): Promise<{ missing: FormField[]; extra: Record<string, string> }> {
  if (!cardMissing(qualification(o.form.fields, o.values)).length) return { missing: [], extra: {} };
  // Todas as perguntas do card sem valor, mesmo as que só aparecem depois de outra resposta: uma leitura só.
  const targets = [...o.form.fields].sort((a, b) => a.order_index - b.order_index).filter((f) => CARD_COLUMNS.has(f.db_column ?? "") && !o.values[f.id]);
  const talk = o.history.slice(-30).map((m) => `${m.role === "user" ? "Contato" : "Assistente"}: ${m.content}`).join("\n").slice(-12_000);
  let answers: ChatAnswer[] = [];
  try { answers = validateAnswers(await o.aiText(extractionPrompt(targets), [{ role: "user", content: talk }]), targets); }
  catch (e) { console.error("[sdr-answers] leitura do card", e); }
  return applyCardAnswers(o.form.fields, o.values, answers);
}
