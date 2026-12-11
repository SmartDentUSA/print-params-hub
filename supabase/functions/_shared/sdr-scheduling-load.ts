// Smart Scheduling do SDR — leituras no banco e na agenda (somente leitura): compromissos reais do vendedor e grupo do produto.
// deno-lint-ignore-file no-explicit-any
import { COMMERCIAL_TYPES } from "./form-product.ts";
import { GROUP_URL_PREFIX } from "./crm-agent-playbooks.ts";
import { normText, trackInterest, type CatalogProduct } from "./sdr-adaptive.ts";
import { localParts, slotDate, type Busy } from "./smart-scheduling.ts";
import { eventBlocksSeller } from "./meeting-metadata.ts";

const CAL = "https://connector-gateway.lovable.dev/google_calendar/calendar/v3";
/** Reunião do CRM sem fim registrado ocupa este tempo na agenda. */
const DEFAULT_BLOCK_MIN = 60;
export type SchedSeller = { id: string; nome_completo: string; email: string | null; whatsapp_number: string | null; piperun_owner_id: string | null };
export type BusySources = { crm: number; timeline: number; calendar: number | null; holds: number; /** Eventos da agenda sem identificação de responsável: tratados como ocupado. */ calendar_undetermined: number };

/**
 * Compromissos do vendedor no período: reuniões abertas no CRM, reuniões da timeline (CRM e PipeRun/Blueprint) em que ele é o
 * vendedor, eventos da agenda oficial que o ocupam (`eventBlocksSeller`: identificadores do evento, depois convidados; evento
 * de dia inteiro bloqueia o dia) e horários em reserva por outras conversas do agente. O compromisso de outro vendedor não
 * ocupa este; evento sem como saber de quem é conta como ocupado.
 */
export async function loadSellerBusy(sb: any, seller: SchedSeller, from: Date, to: Date, keys: { lovable: string; calendar: string }, ignoreOfferId?: string | null): Promise<{ busy: Busy[]; sources: BusySources; /** A agenda do Google não pôde ser lida: os horários NÃO podem ser tratados como livres. */ calendarFailed: boolean }> {
  const busy: Busy[] = [];
  const sources: BusySources = { crm: 0, timeline: 0, calendar: null, holds: 0, calendar_undetermined: 0 };
  const fromIso = from.toISOString(), toIso = to.toISOString();
  const [acts, tl, holds] = await Promise.all([
    sb.from("crm_activities").select("due_at").eq("kind", "reuniao").eq("assigned_team_member_id", seller.id).is("done_at", null).is("cancelled_at", null).gte("due_at", fromIso).lte("due_at", toIso).limit(500),
    sb.from("lead_activity_log").select("event_data").eq("event_type", "reuniao_agendada").eq("event_data->>seller_team_member_id", seller.id).gte("event_timestamp", fromIso).lte("event_timestamp", toIso).limit(500),
    sb.from("crm_agent_meeting_offers").select("id, booked_start").eq("seller_team_member_id", seller.id).in("status", ["booking", "booked"]).gte("booked_start", fromIso).lte("booked_start", toIso).limit(500),
  ]);
  if (acts.error) throw new Error(`agenda_crm: ${acts.error.message}`);
  for (const a of acts.data ?? []) { const s = new Date(a.due_at); busy.push({ start: s.toISOString(), end: new Date(s.getTime() + DEFAULT_BLOCK_MIN * 60_000).toISOString() }); sources.crm++; }
  for (const r of tl.data ?? []) {
    const s = r.event_data?.scheduled_start, e = r.event_data?.scheduled_end;
    if (s && e && String(r.event_data?.status ?? "") !== "cancelled") { busy.push({ start: String(s), end: String(e) }); sources.timeline++; }
  }
  for (const h of holds.data ?? []) {
    if (h.id === ignoreOfferId || !h.booked_start) continue;
    const s = new Date(h.booked_start); busy.push({ start: s.toISOString(), end: new Date(s.getTime() + 30 * 60_000).toISOString() }); sources.holds++;
  }
  if (keys.lovable && keys.calendar) {
    try {
      const { data: team } = await sb.from("team_members").select("email").eq("ativo", true).limit(500);
      const teamEmails = (team ?? []).map((t: any) => String(t.email ?? "")).filter(Boolean);
      const q = new URLSearchParams({ timeMin: fromIso, timeMax: toIso, singleEvents: "true", orderBy: "startTime", maxResults: "500" });
      const r = await fetch(`${CAL}/calendars/primary/events?${q}`, { headers: { Authorization: `Bearer ${keys.lovable}`, "X-Connection-Api-Key": keys.calendar }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) {
        const data = await r.json();
        sources.calendar = 0;
        for (const ev of data?.items ?? []) {
          const blocking = eventBlocksSeller(ev, seller, teamEmails);
          if (blocking === "free") continue;
          if (ev.start?.dateTime && ev.end?.dateTime) busy.push({ start: new Date(ev.start.dateTime).toISOString(), end: new Date(ev.end.dateTime).toISOString() });
          // Dia inteiro (fim exclusivo): bloqueia do início do primeiro dia ao início do dia final, no horário de São Paulo.
          else if (ev.start?.date && ev.end?.date) busy.push({ start: slotDate(ev.start.date, 0).toISOString(), end: slotDate(ev.end.date, 0).toISOString() });
          else continue;
          sources.calendar++;
          if (blocking === "undetermined") sources.calendar_undetermined++;
        }
      } else console.warn("[sdr-scheduling] agenda", r.status, (await r.text()).slice(0, 200));
    } catch (e) { console.warn("[sdr-scheduling] agenda", (e as Error)?.message ?? e); }
  }
  return { busy, sources, calendarFailed: sources.calendar === null };
}

/** Horários oferecidos há pouco pelo agente na agenda deste vendedor (evitados na opção de flexibilidade). */
export async function recentOffered(sb: any, sellerId: string, hours = 24): Promise<string[]> {
  const { data } = await sb.from("crm_agent_meeting_offers").select("options").eq("seller_team_member_id", sellerId).gte("consulted_at", new Date(Date.now() - hours * 3600_000).toISOString()).limit(100);
  return (data ?? []).flatMap((r: any) => (Array.isArray(r.options) ? r.options : []).map((o: any) => String(o.start)));
}

/** Produto do catálogo oficial e o formulário próprio dele (para a ficha da reunião). Sem correspondência, null. */
export async function loadProductRef(sb: any, productText: string | null): Promise<{ id: string; name: string; form_id: string | null; form_name: string | null } | null> {
  if (!productText?.trim()) return null;
  const { data: cat } = await sb.from("system_a_catalog").select("id, name, product_category").eq("active", true).eq("approved", true).in("category", COMMERCIAL_TYPES).limit(2000);
  const catalog: CatalogProduct[] = (cat ?? []).filter((p: any) => p.name).map((p: any) => ({ id: p.id, name: String(p.name).trim(), category: p.product_category ?? null, aliases: [] }));
  const product = catalog.find((p) => normText(p.name) === normText(productText)) ?? trackInterest([productText], catalog).original;
  if (!product) return null;
  const { data: forms } = await sb.from("smartops_forms").select("id, name, created_at").eq("product_catalog_id", product.id).eq("active", true).order("created_at").limit(50);
  const form = (forms ?? []).find((f: any) => /^#\s*-\s*FORMS\s*-/i.test(f.name)) ?? forms?.[0] ?? null;
  return { id: product.id, name: product.name, form_id: form?.id ?? null, form_name: form?.name ?? null };
}

/** Convite do grupo cadastrado no formulário oficial do produto (formulário próprio "# - FORMS -" primeiro). Sem cadastro, nada. */
export async function loadProductGroup(sb: any, productText: string | null): Promise<{ product: string; link: string; form: string } | null> {
  if (!productText?.trim()) return null;
  const { data: cat } = await sb.from("system_a_catalog").select("id, name, product_category").eq("active", true).eq("approved", true).in("category", COMMERCIAL_TYPES).limit(2000);
  const catalog: CatalogProduct[] = (cat ?? []).filter((p: any) => p.name).map((p: any) => ({ id: p.id, name: String(p.name).trim(), category: p.product_category ?? null, aliases: [] }));
  const exact = catalog.find((p) => normText(p.name) === normText(productText));
  const product = exact ?? trackInterest([productText], catalog).original;
  if (!product) return null;
  const { data: forms } = await sb.from("smartops_forms").select("name, success_redirect_url, created_at").eq("product_catalog_id", product.id).eq("active", true).ilike("success_redirect_url", `${GROUP_URL_PREFIX}%`).order("created_at").limit(50);
  const form = (forms ?? []).find((f: any) => /^#\s*-\s*FORMS\s*-/i.test(f.name)) ?? forms?.[0];
  return form?.success_redirect_url ? { product: product.name, link: String(form.success_redirect_url).trim(), form: form.name } : null;
}

/** Janela de consulta da agenda a partir de agora. */
export function searchWindow(now: Date, days = 30): { from: Date; to: Date } {
  const { key } = localParts(now);
  return { from: slotDate(key, 0), to: new Date(now.getTime() + days * 86_400_000) };
}
