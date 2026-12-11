// Fotografia das respostas do formulário oficial do produto, lida no momento do agendamento (somente leitura).
// Usa as estruturas existentes: smartops_forms, smartops_form_fields e smartops_form_field_responses.
// deno-lint-ignore-file no-explicit-any
import { COMMERCIAL_TYPES } from "./form-product.ts";
import { formSnapshot, type FormSnapshot } from "./meeting-metadata.ts";
import { loadForm } from "./sdr-adaptive-load.ts";
import { normText, type FormAnswer, type FormField } from "./sdr-adaptive.ts";

async function fieldsOf(sb: any, formId: string): Promise<{ id: string; name: string; fields: FormField[] } | null> {
  const { data: form } = await sb.from("smartops_forms").select("id, name").eq("id", formId).maybeSingle();
  if (!form) return null;
  const { data: rows } = await sb.from("smartops_form_fields").select("id, label, field_type, db_column, custom_field_name, options, required, order_index, conditions").eq("form_id", formId).order("order_index").limit(200);
  return { id: form.id, name: form.name, fields: (rows ?? []).map((r: any) => ({ ...r, label: String(r.label ?? ""), options: Array.isArray(r.options) ? r.options.map(String) : [], required: !!r.required, order_index: Number(r.order_index ?? 0) })) };
}

/** Formulário do produto: o informado, o do produto do catálogo ou o do produto de interesse (nome exato do catálogo). Sem correspondência exata não há fotografia. */
export async function loadFormSnapshot(sb: any, i: { formId?: string | null; productId?: string | null; productName?: string | null; lead: Record<string, unknown> | null; at: string }): Promise<FormSnapshot | null> {
  if (!i.lead?.id) return null;
  let form = i.formId ? await fieldsOf(sb, i.formId) : null;
  let productId = i.productId ?? null;
  if (!form && !productId && i.productName) {
    const { data } = await sb.from("system_a_catalog").select("id, name").eq("active", true).eq("approved", true).in("category", COMMERCIAL_TYPES).ilike("name", String(i.productName).trim().replace(/[%_]/g, " ")).limit(5);
    productId = (data ?? []).find((p: any) => normText(p.name) === normText(i.productName))?.id ?? null;
  }
  if (!form && productId) form = await loadForm(sb, productId);
  if (!form?.fields.length) return null;
  const { data: answers } = await sb.from("smartops_form_field_responses").select("field_id, field_label, value, created_at").eq("lead_id", i.lead.id).lte("created_at", i.at).order("created_at").limit(1000);
  return formSnapshot({ form, fields: form.fields, lead: i.lead, answers: (answers ?? []) as FormAnswer[], at: i.at });
}
