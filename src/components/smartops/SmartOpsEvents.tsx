import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, Check, ChevronsUpDown, ExternalLink, CalendarDays, Monitor, Users } from "lucide-react";
import { Country } from "country-state-city";
import { cn } from "@/lib/utils";
import CoverImageUpload from "@/components/smartops/CoverImageUpload";
import { EventWebResearchButton, EventReferenceUploads, EventAboutByLanguage, EventCoverByLanguage } from "@/components/smartops/events/EventAIPanels";
import EventAudienceFields from "@/components/smartops/events/EventAudienceFields";
import { EventMarketingArtPanel, type EventMarketingAsset } from "@/components/smartops/events/EventMarketingArtPanel";
import EventSpeakersFields, { type EventSpeaker, type EventPartnerBrand } from "@/components/smartops/events/EventSpeakersFields";
import EventRafflesPanel from "@/components/smartops/events/EventRafflesPanel";
import EventInternalIndicators from "@/components/smartops/events/EventInternalIndicators";

import { CriarPastaEventoDriveButton } from "@/components/smartops/CriarPastaEventoDriveButton";
import { EventFieldCapturesButton } from "@/components/smartops/events/EventFieldCapturesButton";
import { EventInfrastructureButton } from "@/components/smartops/events/EventInfrastructurePanel";
import { EventTrackedLinksButton } from "@/components/smartops/events/EventTrackedLinksPanel";
import { BeyondDigitalAdminButton } from "@/components/smartops/events/BeyondDigitalAdmin";
import { getPublicOrigin } from "@/utils/publicOrigin";
import { normalizeSpeakerRules, type SpeakerRules } from "@/lib/eventSpeakerRules";
import { DEFAULT_EVENT_TYPE, EVENT_TYPE_OPTIONS, eventTypeLabel, normalizeEventType } from "@/lib/eventTypes";
import { mergeMetricFields, progressiveMetrics } from "@/lib/progressiveMetrics";
import { consolidateEventProducts, eventPromotionRevenue } from "@/lib/eventPromotionRevenue";

type EventRow = {
  id: string;
  name: string;
  short_name?: string | null;
  event_type: string | null;
  country: string | null;
  start_date: string | null;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  company_stand: string | null;
  website_url: string | null;
  cover_image_url: string | null;
  is_active: boolean;
  display_order: number;
  notes: string | null;
  about_event_pt: string | null;
  about_event_en: string | null;
  about_event_es: string | null;
  cover_image_pt: string | null;
  cover_image_en: string | null;
  cover_image_es: string | null;
  reference_image_url: string | null;
  event_logo_url: string | null;
  ai_image_prompt_pt: string | null;
  ai_image_prompt_en: string | null;
  ai_image_prompt_es: string | null;
  audience_areas: string[] | null;
  audience_specialties: string[] | null;
  audience_notes: string | null;
  speakers: EventSpeaker[] | null;
  speaker_rules: Partial<SpeakerRules> | null;
  days_count: number | null;
  drive_folder_url: string | null;
  partner_brands: EventPartnerBrand[] | null;
  instagram_handle: string | null;
  marketing_art_url: string | null;
  marketing_hero_url: string | null;
  marketing_assets: EventMarketingAsset[] | null;
};

type SellerStat = { seller: string; qtd: number; ganhos?: number; valor?: number };
type OriginStat = { origin: string; qtd: number; ganhos?: number; valor?: number };
type ChannelStat = { canal: string; campanhas: number; envios: number; abertos: number; cliques: number; leads: number; entregues: number; custo: number | null; convertidos: number; valor_convertido: number };
type StoreStat = { pedidos: number; valor_total: number; pedidos_cupom: number; valor_cupons: number; atualizado_em: string | null };
type ProductStat = { produto: string; qtd: number };
type AreaStat = { area: string; qtd: number };
type EspecialidadeStat = { especialidade: string; qtd: number };
type EventStats = {
  total_leads: number;
  by_seller: SellerStat[];
  by_origin: OriginStat[];
  by_product: ProductStat[];
  by_area: AreaStat[];
  by_especialidade: EspecialidadeStat[];
  tem_scanner_sim: number;
  tem_impressora_sim: number;
  imprime_placas_sim: number;
  imprime_modelos_sim: number;
  imprime_nanohibrida_sim: number;
  imprime_guias_sim: number;
  won_leads: number;
  won_deals: number;
  won_value: number;
  coupons_discount: number;
  coupons_freight: number;
  landing_pages: number;
  lp_views: number;
  lp_unique_visitors: number;
  coupons_used: number;
  coupons_used_list: { code: string; qtd: number }[];
  coupons_checked_at: string | null;
  coupon_revenue?: { code: string; pedidos: number; receita: number }[];
  top_products?: { nome: string; pedidos: number; quantidade: number; receita: number }[];
  previous_funnel?: { funil: string; leads: number }[];
  crm_products?: { nome: string; pedidos: number; quantidade: number; receita: number }[];
  channels?: ChannelStat[];
  store?: StoreStat;
};

const emptyStats: EventStats = {
  total_leads: 0,
  by_seller: [],
  by_origin: [],
  by_product: [],
  by_area: [],
  by_especialidade: [],
  tem_scanner_sim: 0,
  tem_impressora_sim: 0,
  imprime_placas_sim: 0,
  imprime_modelos_sim: 0,
  imprime_nanohibrida_sim: 0,
  imprime_guias_sim: 0,
  won_leads: 0,
  won_deals: 0,
  landing_pages: 0,
  lp_views: 0,
  lp_unique_visitors: 0,
  coupons_used: 0,
  coupons_used_list: [],
  coupons_checked_at: null,
  won_value: 0,
  coupons_discount: 0,
  coupons_freight: 0,
};

const brl = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const exactBrl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });


const ALL_COUNTRIES = Country.getAllCountries();


function emptyForm(): Partial<EventRow> {
  return {
    name: "",
    short_name: "",
    event_type: DEFAULT_EVENT_TYPE,
    country: "",
    start_date: "",
    end_date: "",
    start_time: "08:00",
    end_time: "19:00",
    location: "",
    company_stand: "",
    website_url: "",
    cover_image_url: "",
    is_active: true,
    display_order: 0,
    notes: "",
    about_event_pt: "",
    about_event_en: "",
    about_event_es: "",
    cover_image_pt: "",
    cover_image_en: "",
    cover_image_es: "",
    reference_image_url: "",
    event_logo_url: "",
    ai_image_prompt_pt: "",
    ai_image_prompt_en: "",
    ai_image_prompt_es: "",
    audience_areas: [],
    audience_specialties: [],
    audience_notes: "",
    speakers: [],
    days_count: 1,
    partner_brands: [],
    instagram_handle: "",
    marketing_art_url: "",
    marketing_hero_url: "",
    marketing_assets: [],
  };
}

function fmtRange(start?: string | null, end?: string | null) {
  if (!start && !end) return "—";
  const fmt = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
  if (start && end && start !== end) return `${fmt(start)} → ${fmt(end)}`;
  const date = start || end;
  return date ? fmt(date) : "—";
}

export function SmartOpsEvents() {
  const [rows, setRows] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<EventRow> | null>(null);
  const [saving, setSaving] = useState(false);
  const [countryOpen, setCountryOpen] = useState(false);

  const [stats, setStats] = useState<Record<string, EventStats>>({});
  const statsRun = useRef(0);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [storeLoading, setStoreLoading] = useState(false);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [leadReady, setLeadReady] = useState<Record<string, boolean>>({});
  const [viewsReady, setViewsReady] = useState(false);
  const [channelsError, setChannelsError] = useState(false);
  const [storeError, setStoreError] = useState(false);

  // Repete uma vez quando o banco recusa/expira, para um card não aparecer zerado por falha momentânea.
  async function rpcRetry(fn: string, args: Record<string, unknown>) {
    let r = await (supabase as any).rpc(fn, args);
    if (r.error) {
      console.error(fn, r.error);
      await new Promise((ok) => setTimeout(ok, 800));
      r = await (supabase as any).rpc(fn, args);
      if (r.error) console.error(fn, "retry", r.error);
    }
    return r;
  }

  async function loadStats(eventIds: string[] = []) {
    const run = ++statsRun.current;
    setChannelsLoading(true); setStoreLoading(true); setLeadsLoading(true);
    setChannelsError(false); setStoreError(false);

    const fields: Record<string, (keyof EventStats)[]> = {
      leads: ["total_leads", "by_seller", "by_origin", "by_product", "by_area", "by_especialidade", "tem_scanner_sim", "tem_impressora_sim", "imprime_placas_sim", "imprime_modelos_sim", "imprime_nanohibrida_sim", "imprime_guias_sim", "won_leads", "won_deals", "won_value"],
      channels: ["channels"], store: ["store"], breakdown: ["coupon_revenue", "top_products"],
      crm: ["crm_products"], funnel: ["previous_funnel"], views: ["landing_pages", "lp_views", "lp_unique_visitors"],
      coupons: ["coupons_discount", "coupons_freight", "coupons_used", "coupons_used_list", "coupons_checked_at"],
    };

    const publish = (group: string, result: { data?: any[]; error?: unknown }, leadEventId?: string) => {
      if (run !== statsRun.current) return;
      if (group === "channels") { setChannelsLoading(false); setChannelsError(Boolean(result.error)); }
      if (group === "store") { setStoreLoading(false); setStoreError(Boolean(result.error)); }
      if (result.error) return;
      if (group === "views") setViewsReady(true);
      if (group === "leads" && leadEventId) setLeadReady((previous) => ({ ...previous, [leadEventId]: true }));
      const leadStats = group === "leads" ? result.data : [];
      const chStats = group === "channels" ? result.data : [];
      const storeResult = { data: group === "store" ? result.data : [] };
      const breakdownResult = { data: group === "breakdown" ? result.data : [] };
      const crmProductsResult = { data: group === "crm" ? result.data : [] };
      const prevFunnelResult = { data: group === "funnel" ? result.data : [] };
      const lpViews = group === "views" ? result.data : [];
      const tables = group === "coupons" ? result.data : [];
    const map: Record<string, EventStats> = {};
    for (const s of (leadStats || []) as any[]) {
      map[s.event_id] = {
        total_leads: Number(s.total_leads) || 0,
        by_seller: (s.by_seller || []) as SellerStat[],
        by_origin: (s.by_origin || []) as OriginStat[],
        by_product: (s.by_product || []) as ProductStat[],
        by_area: (s.by_area || []) as AreaStat[],
        by_especialidade: (s.by_especialidade || []) as EspecialidadeStat[],
        tem_scanner_sim: Number(s.tem_scanner_sim) || 0,
        tem_impressora_sim: Number(s.tem_impressora_sim) || 0,
        imprime_placas_sim: Number(s.imprime_placas_sim) || 0,
        imprime_modelos_sim: Number(s.imprime_modelos_sim) || 0,
        imprime_nanohibrida_sim: Number(s.imprime_nanohibrida_sim) || 0,
        imprime_guias_sim: Number(s.imprime_guias_sim) || 0,
        won_leads: Number(s.won_leads) || 0,
        won_deals: Number(s.won_deals) || 0,
        won_value: Number(s.won_value) || 0,
        coupons_discount: 0,
        coupons_freight: 0,
        landing_pages: 0,
        lp_views: 0,
        lp_unique_visitors: 0,
        coupons_used: 0,
        coupons_used_list: [],
        coupons_checked_at: null,
      };
    }
    for (const c of (chStats || []) as any[]) {
      const cur = map[c.event_id] || { ...emptyStats };
      cur.channels = [...(cur.channels || []), {
        canal: c.canal, campanhas: Number(c.campanhas) || 0, envios: Number(c.envios) || 0,
        abertos: Number(c.abertos) || 0, cliques: Number(c.cliques) || 0, leads: Number(c.leads) || 0,
        entregues: Number(c.entregues) || 0, custo: c.custo == null ? null : Number(c.custo),
        convertidos: Number(c.convertidos) || 0, valor_convertido: Number(c.valor_convertido) || 0,
      }];
      map[c.event_id] = cur;
    }
    for (const s of (storeResult.data || []) as any[]) {
      const cur = map[s.event_id] || { ...emptyStats };
      cur.store = {
        pedidos: Number(s.pedidos) || 0, valor_total: Number(s.valor_total) || 0,
        pedidos_cupom: Number(s.pedidos_cupom) || 0, valor_cupons: Number(s.valor_cupons) || 0,
        atualizado_em: s.atualizado_em || null,
      };
      map[s.event_id] = cur;
    }
    for (const b of (breakdownResult.data || []) as any[]) {
      const cur = map[b.event_id] || { ...emptyStats };
      if (b.tipo === "cupom") cur.coupon_revenue = [...(cur.coupon_revenue || []), { code: String(b.rotulo), pedidos: Number(b.pedidos) || 0, receita: Number(b.receita) || 0 }].sort((x, y) => y.receita - x.receita);
      else cur.top_products = [...(cur.top_products || []), { nome: String(b.rotulo), pedidos: Number(b.pedidos) || 0, quantidade: Number(b.quantidade) || 0, receita: Number(b.receita) || 0 }].sort((x, y) => y.receita - x.receita);
      map[b.event_id] = cur;
    }
    for (const b of (crmProductsResult.data || []) as any[]) {
      const cur = map[b.event_id] || { ...emptyStats };
      cur.crm_products = [...(cur.crm_products || []), { nome: String(b.nome), pedidos: Number(b.negocios) || 0, quantidade: Number(b.quantidade) || 0, receita: Number(b.receita) || 0 }].sort((x, y) => y.receita - x.receita);
      map[b.event_id] = cur;
    }
    for (const b of (prevFunnelResult.data || []) as any[]) {
      const cur = map[b.event_id] || { ...emptyStats };
      cur.previous_funnel = [...(cur.previous_funnel || []), { funil: String(b.funil), leads: Number(b.leads) || 0 }].sort((x, y) => y.leads - x.leads);
      map[b.event_id] = cur;
    }
    for (const v of (lpViews || []) as any[]) {
      const cur = map[v.event_id] || { ...emptyStats };
      cur.landing_pages = Number(v.landing_pages) || 0;
      cur.lp_views = Number(v.lp_views) || 0;
      cur.lp_unique_visitors = Number(v.lp_unique_visitors) || 0;
      map[v.event_id] = cur;
    }
    for (const t of (tables || []) as any[]) {
      const cur = map[t.event_id] || { ...emptyStats };
      for (const c of (t.promotional_coupons || []) as any[]) {
        if (c.free_shipping) cur.coupons_freight += 1;
        else cur.coupons_discount += 1;
        const used = Number(c.li_used_count) || 0;
        if (used > 0) {
          cur.coupons_used += used;
          cur.coupons_used_list = [...cur.coupons_used_list, { code: String(c.code), qtd: used }];
        }
        if (c.li_usage_checked_at && (!cur.coupons_checked_at || c.li_usage_checked_at > cur.coupons_checked_at)) {
          cur.coupons_checked_at = c.li_usage_checked_at;
        }
      }
      cur.coupons_used_list = [...cur.coupons_used_list].sort((a, b) => b.qtd - a.qtd);
      map[t.event_id] = cur;
    }

      setStats((previous) => {
        const updated = { ...previous };
        // Replace only this calculation's fields; a refresh must not append duplicate products/channels.
        for (const id of group === "leads" ? (leadEventId ? [leadEventId] : Object.keys(map)) : eventIds) {
          const patch = map[id] || { ...emptyStats };
          updated[id] = mergeMetricFields(previous[id] || { ...emptyStats }, patch, fields[group] || []);
        }
        return updated;
      });
    };
    const tasks = [
      { group: "views", query: () => rpcRetry("fn_event_landing_views", { p_event_id: null }) },
      { group: "channels", query: () => rpcRetry("fn_event_campaign_metrics", { p_event_id: null }) },
      { group: "store", query: () => rpcRetry("fn_event_store_stats", { p_event_id: null }) },
      { group: "coupons", query: async () => await (supabase as any).from("promotional_tables")
        .select("id, event_id, promotional_coupons(id, code, free_shipping, li_used_count, li_usage_checked_at)")
        .not("event_id", "is", null) },
      { group: "breakdown", query: () => rpcRetry("fn_event_store_breakdown", { p_event_id: null }) },
      { group: "crm", query: () => rpcRetry("fn_event_crm_products", { p_event_id: null }) },
      { group: "funnel", query: () => rpcRetry("fn_event_previous_funnel", { p_event_id: null }) },
    ];
    // Separate bounded queues: publish each event and each metric as soon as it finishes.
    const leadWork = progressiveMetrics(eventIds.map((id) => () => rpcRetry("fn_event_lead_stats", { p_event_id: id })),
      (result, index) => publish("leads", result, eventIds[index]), (error) => console.error("Indicadores de leads", error), 2)
      .finally(() => { if (run === statsRun.current) setLeadsLoading(false); });
    const detailWork = progressiveMetrics(tasks.map((task) => task.query),
      (result, index) => publish(tasks[index].group, result),
      (error, index) => { console.error(tasks[index].group, error); publish(tasks[index].group, { error }); }, 3);
    await Promise.all([leadWork, detailWork]);
  }

  async function load() {
    setLoading(true);
    const { data, error } = await supabase
      .from("smartops_events")
      .select("*")
      .order("display_order", { ascending: true })
      .order("start_date", { ascending: true, nullsFirst: false });
    if (error) toast.error(error.message);
    setRows((data || []) as unknown as EventRow[]);
    setLoading(false);
    loadStats(((data || []) as any[]).map((r) => r.id)).catch((error) => {
      console.error("Indicadores do evento", error);
      setChannelsError(true);
      setStoreError(true);
      setChannelsLoading(false); setStoreLoading(false); setLeadsLoading(false);
    });
  }

  useEffect(() => { load(); return () => { statsRun.current++; }; }, []);


  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return rows;
    return rows.filter((r) =>
      [r.name, r.country, r.location, r.company_stand].filter(Boolean).some((v) => String(v).toLowerCase().includes(s))
    );
  }, [rows, q]);

  function openNew() {
    setEditing(emptyForm());
    setOpen(true);
  }

  function openEdit(row: EventRow) {
    setEditing({ ...row });
    setOpen(true);
  }

  async function handleSave() {
    if (!editing?.name?.trim()) {
      toast.error("Nome do evento é obrigatório");
      return;
    }
    setSaving(true);
    try {
      const payload: any = {
        name: editing.name.trim(),
        short_name: (editing.short_name || "").trim() || null,
        event_type: normalizeEventType(editing.event_type),
        country: editing.country || null,
        start_date: editing.start_date || null,
        end_date: editing.end_date || null,
        start_time: (editing.start_time || "08:00").slice(0, 5),
        end_time: (editing.end_time || "19:00").slice(0, 5),
        location: editing.location || null,
        company_stand: editing.company_stand || null,
        website_url: editing.website_url || null,
        cover_image_url: editing.cover_image_url || null,
        is_active: editing.is_active ?? true,
        display_order: editing.display_order ?? 0,
        notes: editing.notes || null,
        about_event_pt: editing.about_event_pt || null,
        about_event_en: editing.about_event_en || null,
        about_event_es: editing.about_event_es || null,
        cover_image_pt: editing.cover_image_pt || null,
        cover_image_en: editing.cover_image_en || null,
        cover_image_es: editing.cover_image_es || null,
        reference_image_url: editing.reference_image_url || null,
        event_logo_url: editing.event_logo_url || null,
        ai_image_prompt_pt: editing.ai_image_prompt_pt || null,
        ai_image_prompt_en: editing.ai_image_prompt_en || null,
        ai_image_prompt_es: editing.ai_image_prompt_es || null,
        audience_areas: editing.audience_areas ?? [],
        audience_specialties: editing.audience_specialties ?? [],
        audience_notes: editing.audience_notes || null,
        speakers: (editing.speakers ?? []).filter((s) => (s?.name || "").trim() || (s?.theme || "").trim()),
        speaker_rules: normalizeSpeakerRules(editing.speaker_rules),
        partner_brands: (editing.partner_brands ?? []).filter((b) => (b?.name || "").trim() || (b?.instagram || "").trim()),
        instagram_handle: editing.instagram_handle || null,
        days_count: Math.max(1, Math.min(10, Number(editing.days_count) || 1)),
        marketing_art_url: editing.marketing_art_url || null,
        marketing_hero_url: editing.marketing_hero_url || null,
      };
      if (editing.id) {
        const { error } = await supabase.from("smartops_events").update(payload).eq("id", editing.id);
        if (error) throw error;
        toast.success("Evento atualizado");
      } else {
        const { data: inserted, error } = await supabase.from("smartops_events").insert(payload).select("id").single();
        if (error) throw error;
        // Mantém o diálogo aberto com o id real para permitir gerar IA na sequência.
        if (inserted?.id) setEditing((cur) => cur ? { ...cur, id: inserted.id } as any : cur);
        toast.success("Evento criado");
      }
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Falha ao salvar");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(row: EventRow) {
    if (!confirm(`Excluir evento "${row.name}"?`)) return;
    const { error } = await supabase.from("smartops_events").delete().eq("id", row.id);
    if (error) return toast.error(error.message);
    toast.success("Evento excluído");
    await load();
  }

  async function toggleActive(row: EventRow) {
    const { error } = await supabase.from("smartops_events").update({ is_active: !row.is_active }).eq("id", row.id);
    if (error) return toast.error(error.message);
    await load();
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2"><CalendarDays className="w-5 h-5" /> Eventos</CardTitle>
            <p className="text-sm text-muted-foreground mt-1">Feiras e congressos, eventos presenciais com parceiros e campanhas promocionais.</p>
          </div>
          <Button onClick={openNew}><Plus className="w-4 h-4 mr-1" /> Novo evento</Button>
        </CardHeader>
        <CardContent>
          <Input
            placeholder="Buscar por nome, país, localização..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="mb-4 max-w-md"
          />
          {loading ? (
            <div className="text-sm text-muted-foreground py-8 text-center">Carregando...</div>
          ) : filtered.length === 0 ? (
            <div className="text-sm text-muted-foreground py-8 text-center">Nenhum evento cadastrado.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
              {filtered.map((r) => {
                const st = stats[r.id];
                const sellers = st?.by_seller ?? [];
                const origins = st?.by_origin ?? [];
                const produtos = st?.by_product ?? [];
                const areas = st?.by_area ?? [];
                const especialidades = st?.by_especialidade ?? [];
                const perfil: { label: string; qtd: number }[] = st
                  ? [
                      { label: "Tem scanner", qtd: st.tem_scanner_sim },
                      { label: "Tem impressora", qtd: st.tem_impressora_sim },
                      { label: "Imprime placa", qtd: st.imprime_placas_sim },
                      { label: "Imprime modelo", qtd: st.imprime_modelos_sim },
                      { label: "Imprime nanohíbrida", qtd: st.imprime_nanohibrida_sim },
                      { label: "Imprime guias", qtd: st.imprime_guias_sim },
                    ]
                  : [];
                return (
                  <div key={r.id} className="rounded-lg border bg-card overflow-hidden flex flex-col">
                    <div className="aspect-video bg-muted">
                      {r.cover_image_url ? (
                        <img src={r.cover_image_url} alt={r.name} className="w-full h-full object-cover" loading="lazy" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                          <CalendarDays className="w-8 h-8" />
                        </div>
                      )}
                    </div>
                    <div className="p-3 flex flex-col gap-2 flex-1">
                      <div className="font-semibold leading-tight">{r.name}</div>
                      <div className="text-xs text-muted-foreground">{fmtRange(r.start_date, r.end_date)}</div>
                      <div className="text-xs text-muted-foreground">
                        {[r.location, r.country].filter(Boolean).join(" — ") || "—"}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant="outline">{eventTypeLabel(r.event_type)}</Badge>
                        {r.company_stand && <Badge variant="secondary">Estande {r.company_stand}</Badge>}
                        {!!st?.coupons_discount && <Badge variant="outline">{st.coupons_discount} cupons desconto</Badge>}
                        {!!st?.coupons_freight && <Badge variant="outline">{st.coupons_freight} cupons frete</Badge>}
                      </div>

                      <details className="group rounded-md border">
                        <summary className="cursor-pointer select-none px-2 py-1.5 text-xs font-medium flex items-center justify-between">Ver indicadores<span className="transition-transform group-open:rotate-180">▾</span></summary>
                        <div className="p-2 flex flex-col gap-2">
                      {r.event_type === "campanha_promocional" && (
                        <div className="border-y border-border py-3">
                          <div className="text-[11px] uppercase text-muted-foreground">Faturamento total da promoção</div>
                          {(!leadReady[r.id] && leadsLoading) || (storeLoading && !st?.store) ? (
                            <p className="text-sm text-muted-foreground">Carregando faturamento…</p>
                          ) : !leadReady[r.id] || !st || storeError || !st.store ? (
                            <p className="text-xs text-muted-foreground">Total indisponível: aguardando os valores de conversão e da loja.</p>
                          ) : (
                            <>
                              <div className="text-2xl font-bold tabular-nums break-words">
                                {exactBrl(eventPromotionRevenue(st.won_value, st.store.valor_total))}
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                CRM {exactBrl(st.won_value)} · Loja {exactBrl(st.store.valor_total)}
                              </div>
                            </>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-md bg-muted/50 p-2">
                          <div className="text-[11px] uppercase text-muted-foreground">Visualizações das LPs</div>
                          <div className="text-2xl font-bold leading-none">{viewsReady ? (st?.lp_views ?? 0).toLocaleString("pt-BR") : "—"}</div>
                          <div className="text-[10px] text-muted-foreground">
                            {!viewsReady ? "Carregando…" : st?.landing_pages
                              ? `${(st.lp_unique_visitors ?? 0).toLocaleString("pt-BR")} visitantes · ${st.landing_pages} landing page${st.landing_pages === 1 ? "" : "s"}`
                              : "Nenhuma landing page publicada"}
                          </div>
                        </div>
                        <div className="rounded-md bg-muted/50 p-2">
                          <div className="text-[11px] uppercase text-muted-foreground">Valor convertido</div>
                          <div className="text-xl font-bold leading-none">{leadReady[r.id] ? brl(st?.won_value ?? 0) : "—"}</div>
                          <div className="text-[10px] text-muted-foreground">{!leadReady[r.id] ? (leadsLoading ? "Carregando…" : "Não foi possível carregar") : `${st?.won_deals ?? 0} negócios ganhos`}</div>
                        </div>
                        <div className="rounded-md bg-muted/50 p-2">
                          <div className="text-[11px] uppercase text-muted-foreground">Leads gerados</div>
                          <div className="text-2xl font-bold leading-none">{leadReady[r.id] ? st?.total_leads ?? 0 : "—"}</div>
                        </div>
                        <div className="rounded-md bg-muted/50 p-2">
                          <div className="text-[11px] uppercase text-muted-foreground">Convertidos</div>
                          <div className="text-2xl font-bold leading-none">
                            {leadReady[r.id] ? st?.won_leads ?? 0 : "—"}
                            <span className="text-xs font-medium text-muted-foreground ml-1">
                              {st?.total_leads
                                ? `(${Math.round(((st.won_leads || 0) / st.total_leads) * 100)}%)`
                                : ""}
                            </span>
                          </div>
                          <div className="text-[10px] text-muted-foreground">leads que compraram</div>
                        </div>
                      </div>

                      {r.event_type === "campanha_promocional" && (channelsLoading || channelsError) && (
                        <p className="text-xs text-muted-foreground">{channelsLoading ? "Carregando envios…" : "Não foi possível carregar os envios. Atualize a página para tentar novamente."}</p>
                      )}
                      {!!st?.channels?.length && (
                        <div className="rounded-md border bg-muted/20 p-2">
                          <div className="text-[11px] uppercase text-muted-foreground mb-1.5">
                            Total de envios · {st.channels.reduce((a, c) => a + c.envios, 0).toLocaleString("pt-BR")}
                          </div>
                          <div className="space-y-2">
                            {[...st.channels].sort((a, b) => (a.canal === "email" ? -1 : 1) - (b.canal === "email" ? -1 : 1)).map((c) => {
                              const pct = (n: number) => (c.envios ? ` (${Math.round((n / c.envios) * 100)}%)` : "");
                              const cells = [
                                { l: "Envios", v: c.envios, p: "" },
                                { l: "Abertos", v: c.abertos, p: pct(c.abertos) },
                                { l: c.canal === "email" ? "Cliques" : "Interações", v: c.cliques, p: pct(c.cliques) },
                                { l: "Leads", v: c.leads, p: pct(c.leads) },
                              ];
                              return (
                                <div key={c.canal}>
                                  <div className="text-xs font-semibold mb-1">{c.canal === "email" ? "E-mails" : c.canal === "sms" ? "SMS" : c.canal === "push" ? "Push" : ["evolution", "whatsapp"].includes(c.canal) ? "WhatsApp Evolution" : "WhatsApp API"}</div>
                                  <div className="grid grid-cols-4 gap-1">
                                    {cells.map((x) => (
                                      <div key={x.l} className="rounded bg-muted/50 px-1.5 py-1">
                                        <div className="text-[9px] uppercase text-muted-foreground">{x.l}</div>
                                        <div className="text-sm font-bold tabular-nums leading-tight">{x.v.toLocaleString("pt-BR")}</div>
                                        {x.p && <div className="text-[9px] text-muted-foreground">{x.p.trim()}</div>}
                                      </div>
                                    ))}
                                  </div>
                                  <div className="grid grid-cols-2 gap-2 mt-2 text-xs">
                                    <div>
                                      <div className="text-[10px] uppercase text-muted-foreground">Custo do envio</div>
                                      <div className="font-semibold tabular-nums">{c.custo == null ? "Não informado" : exactBrl(c.custo)}</div>
                                      {c.canal === "whatsapp_oficial" && <div className="text-[10px] text-muted-foreground">{c.entregues.toLocaleString("pt-BR")} mensagens entregues</div>}
                                    </div>
                                    <div>
                                      <div className="text-[10px] uppercase text-muted-foreground">Conversão em vendas</div>
                                      <div className="font-semibold tabular-nums">{exactBrl(c.valor_convertido)}</div>
                                      <div className="text-[10px] text-muted-foreground">{c.convertidos} leads que compraram{c.leads ? ` (${Math.round(c.convertidos / c.leads * 100)}%)` : ""}</div>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <div className="mt-3 border-t border-border pt-2">
                            <div className="text-[10px] uppercase text-muted-foreground">Custo total registrado</div>
                            <div className="text-base font-semibold tabular-nums">{st.channels.every((c) => c.custo == null) ? "Não informado" : exactBrl(st.channels.reduce((sum, c) => sum + (c.custo ?? 0), 0))}</div>
                            {st.channels.some((c) => c.custo == null) && <div className="text-[10px] text-muted-foreground">Total incompleto: há canais sem custo informado.</div>}
                          </div>
                        </div>
                      )}

                      {r.event_type === "campanha_promocional" && !channelsLoading && !channelsError && !st?.channels?.length && (
                        <p className="text-xs text-muted-foreground">Nenhum disparo vinculado à campanha.</p>
                      )}

                      {r.event_type === "campanha_promocional" && (
                        <div className="border-t border-border pt-2">
                          <div className="text-[11px] uppercase text-muted-foreground mb-1">Vendas no site · período da campanha</div>
                          {storeLoading && !st?.store ? <p className="text-xs text-muted-foreground">Carregando vendas…</p> : storeError || !st?.store ? (
                            <p className="text-xs text-muted-foreground">Não foi possível carregar as vendas da loja.</p>
                          ) : (
                            <>
                              <div className="text-xl font-bold tabular-nums">{exactBrl(st.store.valor_total)}</div>
                              <div className="text-xs text-muted-foreground">{st.store.pedidos} pedidos pagos registrados · cancelados excluídos</div>
                              <div className="mt-2 text-[10px] uppercase text-muted-foreground">Vendas com cupons da campanha</div>
                              <div className="text-sm font-semibold tabular-nums">{exactBrl(st.store.valor_cupons)}</div>
                              <div className="text-[10px] text-muted-foreground">{st.store.pedidos_cupom} pedidos pagos com cupom · valor dos pedidos, não do desconto</div>
                              <div className="text-[10px] text-muted-foreground mt-1">{st.store.atualizado_em ? `Último registro da loja: ${new Date(st.store.atualizado_em).toLocaleString("pt-BR")}` : "Sem pedidos pagos registrados neste período."}</div>
                            </>
                          )}
                        </div>
                      )}

                      {r.event_type === "campanha_promocional" && (() => {
                        const lista = (titulo: string, itens: { nome: string; quantidade: number; receita: number }[], nota: string) => itens.length ? (
                          <div className="rounded-md border bg-muted/20 p-2">
                            <div className="text-[11px] uppercase text-muted-foreground mb-1.5">{titulo} · {itens.length} produto{itens.length === 1 ? "" : "s"}</div>
                            <ul className="space-y-1">
                              {itens.map((p) => (
                                <li key={p.nome} className="flex items-start justify-between gap-2 text-xs border-b border-border/60 pb-1 last:border-0 last:pb-0">
                                  <span className="leading-snug break-words">{p.nome}</span>
                                  <span className="shrink-0 text-right tabular-nums">
                                    <span className="font-semibold">{exactBrl(p.receita)}</span>
                                    <span className="block text-[10px] text-muted-foreground">{p.quantidade.toLocaleString("pt-BR")} un.</span>
                                  </span>
                                </li>
                              ))}
                            </ul>
                            <div className="mt-2 border-t border-border/60 pt-2 text-xs font-semibold tabular-nums">
                              Total: {itens.reduce((sum, p) => sum + p.quantidade, 0).toLocaleString("pt-BR")} un. · {exactBrl(itens.reduce((sum, p) => sum + p.receita, 0))}
                            </div>
                            <div className="text-[10px] text-muted-foreground mt-1">{nota}</div>
                          </div>
                        ) : null;
                        const loja = st?.top_products ?? [];
                        const crm = st?.crm_products ?? [];
                        const total = consolidateEventProducts(crm, loja);
                        return (
                          <>
                            {lista("Produtos mais vendidos · CRM", crm, "Itens dos negócios ganhos · receita rateada pelo valor do negócio")}
                            {lista("Produtos mais vendidos · E-commerce", loja, "Pedidos pagos na loja · receita pelo valor pago, rateada entre os itens")}
                            {lista("Total consolidado · CRM + E-commerce", total, "Soma por produto dos itens do CRM e da loja")}
                          </>
                        );
                      })()}

                      {origins.length > 0 && (
                        <div className="rounded-md border bg-muted/20 p-2">
                          <div className="text-[11px] uppercase text-muted-foreground mb-1.5">Tipos de formulário · leads por origem</div>
                          <div className="space-y-1.5">
                            {origins.map((o) => (
                              <details key={o.origin} className="rounded-md border border-border/60 bg-card/40 px-2 py-1.5">
                                <summary className="cursor-pointer select-none flex items-start justify-between gap-2 text-xs">
                                  <span className="leading-snug break-words">{o.origin}</span>
                                  <span className="shrink-0 font-semibold tabular-nums">{o.qtd} lead{o.qtd === 1 ? "" : "s"} ▾</span>
                                </summary>
                                <dl className="mt-2 grid grid-cols-2 gap-2 border-t border-border/60 pt-2 text-xs">
                                  <div>
                                    <dt className="text-[10px] uppercase text-muted-foreground">Negócios ganhos</dt>
                                    <dd className="font-semibold tabular-nums">{Number(o.ganhos) || 0}</dd>
                                  </div>
                                  <div>
                                    <dt className="text-[10px] uppercase text-muted-foreground">Valor convertido</dt>
                                    <dd className="font-semibold tabular-nums">{brl(Number(o.valor) || 0)}</dd>
                                  </div>
                                </dl>
                              </details>
                            ))}
                          </div>
                        </div>
                      )}

                      {!!(st?.coupons_discount || st?.coupons_freight) && (
                        <div>
                          <div className="text-[11px] uppercase text-muted-foreground mb-1">Cupons utilizados na loja</div>
                          <div className="text-sm font-semibold">
                            {st?.coupons_used ?? 0} uso{st?.coupons_used === 1 ? "" : "s"}
                            <span className="text-[10px] font-normal text-muted-foreground ml-1">
                              de {(st?.coupons_discount ?? 0) + (st?.coupons_freight ?? 0)} cupons
                            </span>
                          </div>
                          {!!st?.coupons_used_list.length && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {st.coupons_used_list.slice(0, 8).map((c) => (
                                <Badge key={c.code} variant="secondary" className="text-[10px] font-normal">{c.code} · {c.qtd}</Badge>
                              ))}
                            </div>
                          )}
                          {!!st?.coupon_revenue?.length && (
                            <ul className="mt-2 space-y-0.5">
                              <li className="text-[10px] uppercase text-muted-foreground">Receita por cupom · pedidos pagos</li>
                              {st.coupon_revenue.map((c) => (
                                <li key={c.code} className="flex justify-between gap-2 text-xs">
                                  <span>{c.code} <span className="text-muted-foreground">· {c.pedidos} pedido{c.pedidos === 1 ? "" : "s"}</span></span>
                                  <span className="font-semibold tabular-nums">{exactBrl(c.receita)}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          <div className="text-[10px] text-muted-foreground mt-0.5">
                            {st?.coupons_checked_at
                              ? `Loja Integrada · atualizado ${new Date(st.coupons_checked_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} (08h, 12h e 17h30)`
                              : "Aguardando a primeira leitura da loja (08h, 12h e 17h30)"}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="text-[11px] uppercase text-muted-foreground mb-1">
                          {r.event_type === "campanha_promocional" ? "Leads por vendedor no CRM" : "Leads por vendedor no estande"}
                        </div>
                        {sellers.length === 0 ? (
                          <p className="text-xs text-muted-foreground">Nenhum lead registrado.</p>
                        ) : (
                          <ul className="space-y-0.5">
                            {sellers.map((s) => (
                              <li key={s.seller} className="flex justify-between gap-2 text-xs">
                                <span className="truncate">{s.seller}</span>
                                <span className="font-semibold tabular-nums text-right">
                                  {s.qtd} lead{s.qtd === 1 ? "" : "s"}
                                  {!!s.ganhos && (
                                    <span className="text-[10px] font-medium text-primary ml-1">
                                      · {s.ganhos} ganho{s.ganhos > 1 ? "s" : ""}
                                      {` (${Math.round(((s.ganhos || 0) / s.qtd) * 100)}%)`}
                                    </span>
                                  )}
                                  {!!s.valor && s.valor > 0 && (
                                    <span className="block text-[10px] font-medium text-muted-foreground">
                                      {brl(s.valor)}
                                    </span>
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>


                      <div>
                        <div className="text-[11px] uppercase text-muted-foreground mb-1">Principais categorias de interesse</div>
                        {produtos.length === 0 ? (
                          <p className="text-xs text-muted-foreground">Nenhum produto informado.</p>
                        ) : (
                          <ul className="space-y-1">
                            {produtos.slice(0, 10).map((p) => (
                              <li key={p.produto} className="flex items-start gap-2 text-xs border-b border-border/60 pb-1 last:border-0 last:pb-0">
                                <span className="shrink-0 w-8 text-right font-semibold tabular-nums">{p.qtd}</span>
                                <span className="leading-snug break-words">{p.produto}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {!!st?.previous_funnel?.length && (
                        <div>
                          <div className="text-[11px] uppercase text-muted-foreground mb-1">Leads gerados · funil anterior à conversão</div>
                          <ul className="space-y-1">
                            {st.previous_funnel.map((x) => (
                              <li key={x.funil} className="flex items-start gap-2 text-xs border-b border-border/60 pb-1 last:border-0 last:pb-0">
                                <span className="shrink-0 w-8 text-right font-semibold tabular-nums">{x.leads}</span>
                                <span className="leading-snug break-words">{x.funil}</span>
                              </li>
                            ))}
                          </ul>
                          <div className="text-[10px] text-muted-foreground mt-1">Funil do último negócio do lead criado antes da campanha (negócios da própria campanha não contam)</div>
                        </div>
                      )}

                      <div>
                        <div className="text-[11px] uppercase text-muted-foreground mb-1">Área de atuação</div>
                        {areas.length === 0 ? (
                          <p className="text-xs text-muted-foreground">Não informado.</p>
                        ) : (
                          <ul className="space-y-1">
                            {areas.slice(0, 10).map((x) => (
                              <li key={x.area} className="flex items-start gap-2 text-xs border-b border-border/60 pb-1 last:border-0 last:pb-0">
                                <span className="shrink-0 w-8 text-right font-semibold tabular-nums">{x.qtd}</span>
                                <span className="leading-snug break-words">{x.area}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div>
                        <div className="text-[11px] uppercase text-muted-foreground mb-1">Especialidade</div>
                        {especialidades.length === 0 ? (
                          <p className="text-xs text-muted-foreground">Não informado.</p>
                        ) : (
                          <ul className="space-y-1">
                            {especialidades.slice(0, 10).map((x) => (
                              <li key={x.especialidade} className="flex items-start gap-2 text-xs border-b border-border/60 pb-1 last:border-0 last:pb-0">
                                <span className="shrink-0 w-8 text-right font-semibold tabular-nums">{x.qtd}</span>
                                <span className="leading-snug break-words">{x.especialidade}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div>
                        <div className="text-[11px] uppercase text-muted-foreground mb-1">Perfil de impressão</div>
                        {perfil.every((p) => p.qtd === 0) ? (
                          <p className="text-xs text-muted-foreground">Nenhum lead com esse perfil.</p>
                        ) : (
                          <ul className="space-y-0.5">
                            {perfil.map((p) => (
                              <li key={p.label} className="flex justify-between gap-2 text-xs">
                                <span className="truncate">{p.label}</span>
                                <span className="font-semibold tabular-nums">{p.qtd}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                        </div>
                      </details>
                      <div className="mt-auto flex items-center justify-between gap-1 pt-2 border-t">
                        <div className="flex items-center gap-1">
                          <Switch checked={r.is_active} onCheckedChange={() => toggleActive(r)} />
                          {r.website_url && (
                            <a href={r.website_url} target="_blank" rel="noopener" className="text-primary" title="Site do evento">
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5">
                          <Button
                            size="sm"
                            variant="ghost"
                            title="Autoagendamento dos KOLs (link para o grupo de WhatsApp)"
                            onClick={() => {
                              const url = `${getPublicOrigin()}/agenda-kol/${r.id}`;
                              navigator.clipboard?.writeText(url);
                              toast.success("Link de autoagendamento copiado", { description: url });
                              window.open(url, "_blank", "noopener");
                            }}
                          >
                            <Users className="w-4 h-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            title="Copiar link da TV (agenda de demonstrações)"
                            onClick={() => {
                              const url = `${getPublicOrigin()}/agenda-tv/${r.id}`;
                              navigator.clipboard?.writeText(url);
                              toast.success("Link da TV copiado", { description: url });
                              window.open(url, "_blank", "noopener");
                            }}
                          >
                            <Monitor className="w-4 h-4" />
                          </Button>
                          <EventInfrastructureButton eventId={r.id} eventName={r.name} />
                          <EventTrackedLinksButton eventId={r.id} eventName={r.name} />
                          <BeyondDigitalAdminButton eventId={r.id} eventName={r.name} />
                          <EventFieldCapturesButton eventId={r.id} />
                          <CriarPastaEventoDriveButton eventId={r.id} folderUrl={r.drive_folder_url} />
                          <Button size="sm" variant="ghost" onClick={() => openEdit(r)}><Pencil className="w-4 h-4" /></Button>
                          <Button size="sm" variant="ghost" onClick={() => handleDelete(r)}><Trash2 className="w-4 h-4 text-destructive" /></Button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setEditing(null); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing?.id ? "Editar evento" : "Novo evento"}</DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="space-y-4">
              <EventInternalIndicators
                speakers={(editing.speakers as EventSpeaker[]) || []}
                areas={editing.audience_areas || []}
                specialties={editing.audience_specialties || []}
              />
              <div>
                <Label>Nome do evento *</Label>
                <Input value={editing.name || ""} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="event-short-name">Nome abreviado</Label>
                <Input id="event-short-name" maxLength={40} value={editing.short_name || ""} onChange={(e) => setEditing({ ...editing, short_name: e.target.value })} placeholder="Ex.: CIOSP 2027" />
                <p className="text-xs text-muted-foreground mt-1">Usado no nome dos formulários criados com o evento. Sem ele, vale o nome completo.</p>
              </div>
              <div>
                <Label>Tipo de evento</Label>
                <Select value={normalizeEventType(editing.event_type)} onValueChange={(v) => setEditing({ ...editing, event_type: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {EVENT_TYPE_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {EVENT_TYPE_OPTIONS.find((o) => o.value === normalizeEventType(editing.event_type))?.hint} A IA dos posts usa esta narrativa.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>País</Label>
                  <Popover open={countryOpen} onOpenChange={setCountryOpen}>
                    <PopoverTrigger asChild>
                      <Button variant="outline" role="combobox" className="w-full justify-between font-normal">
                        {editing.country || "Selecione..."}
                        <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[300px] p-0 bg-popover z-50">
                      <Command>
                        <CommandInput placeholder="Buscar país..." />
                        <CommandList>
                          <CommandEmpty>Não encontrado.</CommandEmpty>
                          <CommandGroup>
                            {ALL_COUNTRIES.map((c) => (
                              <CommandItem
                                key={c.isoCode}
                                value={c.name}
                                onSelect={() => { setEditing({ ...editing, country: c.name }); setCountryOpen(false); }}
                              >
                                <Check className={cn("mr-2 h-4 w-4", editing.country === c.name ? "opacity-100" : "opacity-0")} />
                                {c.name}
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                </div>
                <div>
                  <Label>Localização (cidade / venue)</Label>
                  <Input value={editing.location || ""} onChange={(e) => setEditing({ ...editing, location: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Data de início</Label>
                  <Input type="date" value={editing.start_date || ""} onChange={(e) => setEditing({ ...editing, start_date: e.target.value })} />
                </div>
                <div>
                  <Label>Hora de início (por dia)</Label>
                  <Input
                    type="time"
                    step={3600}
                    value={(editing.start_time || "08:00").slice(0, 5)}
                    onChange={(e) => setEditing({ ...editing, start_time: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Data de fim</Label>
                  <Input type="date" value={editing.end_date || ""} onChange={(e) => setEditing({ ...editing, end_date: e.target.value })} />
                </div>
                <div>
                  <Label>Hora de fim (por dia)</Label>
                  <Input
                    type="time"
                    step={3600}
                    value={(editing.end_time || "19:00").slice(0, 5)}
                    onChange={(e) => setEditing({ ...editing, end_time: e.target.value })}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                A hora de início e fim define a grade de horários liberada na página de agendamento dos KOLs.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Quantidade de dias do evento</Label>
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    value={editing.days_count ?? 1}
                    onChange={(e) => setEditing({ ...editing, days_count: Number(e.target.value) })}
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    Define quantas pastas "Dia X" serão criadas no Google Drive.
                  </p>
                </div>
                {editing.id && (
                  <div>
                    <Label>Pasta do evento no Google Drive</Label>
                    <div className="mt-1">
                      <CriarPastaEventoDriveButton
                        eventId={editing.id}
                        folderUrl={editing.drive_folder_url}
                        onCreated={(url) => setEditing((cur) => (cur ? { ...cur, drive_folder_url: url } : cur))}
                      />
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Salve o evento antes: as subpastas seguem palestrantes e dias cadastrados.
                    </p>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Stand da empresa</Label>
                  <Input value={editing.company_stand || ""} onChange={(e) => setEditing({ ...editing, company_stand: e.target.value })} placeholder="Ex: Stand A12" />
                </div>
                <div>
                  <Label>Site do evento</Label>
                  <div className="flex items-center gap-2">
                    <Input type="url" value={editing.website_url || ""} onChange={(e) => setEditing({ ...editing, website_url: e.target.value })} placeholder="https://..." />
                    <EventWebResearchButton
                      websiteUrl={editing.website_url || ""}
                      onResult={(ex, meta) => {
                        setEditing((cur) => cur ? {
                          ...cur,
                          name: cur.name || ex?.name || meta?.title || "",
                          start_date: cur.start_date || ex?.start_date || "",
                          end_date: cur.end_date || ex?.end_date || "",
                          location: cur.location || ex?.venue || ex?.location || "",
                          country: cur.country || ex?.country || "",
                          about_event_pt: cur.about_event_pt || ex?.description_pt || "",
                          reference_image_url: cur.reference_image_url || ex?.hero_image_url || meta?.ogImage || "",
                          event_logo_url: cur.event_logo_url || ex?.logo_url || "",
                        } : cur);
                      }}
                    />
                  </div>
                </div>
              </div>

              <EventAudienceFields
                areas={(editing.audience_areas as string[]) || []}
                specialties={(editing.audience_specialties as string[]) || []}
                notes={editing.audience_notes}
                onChange={(patch) => setEditing({ ...editing, ...patch } as any)}
              />

              <EventSpeakersFields
                speakers={(editing.speakers as EventSpeaker[]) || []}
                rules={normalizeSpeakerRules(editing.speaker_rules)}
                partnerBrands={(editing.partner_brands as EventPartnerBrand[]) || []}
                instagramHandle={editing.instagram_handle}
                onChange={(patch) => setEditing((cur) => (cur ? ({ ...cur, ...patch } as any) : cur))}
              />

              {editing.id && (
                <EventRafflesPanel eventId={editing.id} eventName={editing.name || ""} />
              )}



              <div className="space-y-2 border rounded-md p-3">
                <Label className="text-sm font-semibold">Sobre o evento (por idioma)</Label>
                <p className="text-[11px] text-muted-foreground">Usado em Artigos — Ciência & Tecnologia. Sem preços.</p>
                <EventAboutByLanguage
                  eventId={editing.id}
                  values={{ pt: editing.about_event_pt, en: editing.about_event_en, es: editing.about_event_es }}
                  onChange={(lang, v) => setEditing({ ...editing, [`about_event_${lang}`]: v } as any)}
                />
              </div>

              <div className="space-y-2 border rounded-md p-3">
                <Label className="text-sm font-semibold">Mídia de referência (alimenta a IA)</Label>
                <EventReferenceUploads
                  eventId={editing.id}
                  referenceImageUrl={editing.reference_image_url}
                  eventLogoUrl={editing.event_logo_url}
                  onChange={(patch) => setEditing({ ...editing, ...patch } as any)}
                />
              </div>

              <div className="space-y-2 border rounded-md p-3">
                <Label className="text-sm font-semibold">Capa do evento por idioma (16:9 / 1200×675 / ≤5 MB)</Label>
                <p className="text-[11px] text-muted-foreground">A base de conhecimento troca a capa automaticamente conforme o idioma escolhido pelo usuário.</p>
                <EventCoverByLanguage
                  eventId={editing.id}
                  covers={{ pt: editing.cover_image_pt, en: editing.cover_image_en, es: editing.cover_image_es }}
                  referenceImageUrl={editing.reference_image_url}
                  eventLogoUrl={editing.event_logo_url}
                  onCoverChange={(lang, url) => setEditing((cur) => cur ? {
                    ...cur,
                    [`cover_image_${lang}`]: url,
                    ...(lang === "pt" ? { cover_image_url: url || cur.cover_image_url } : {}),
                  } as any : cur)}
                />
                <details className="pt-2">
                  <summary className="text-xs text-muted-foreground cursor-pointer">Capa legada (fallback único)</summary>
                  <div className="pt-2">
                    <CoverImageUpload value={editing.cover_image_url || ""} onChange={(url) => setEditing({ ...editing, cover_image_url: url })} />
                  </div>
                </details>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Ordem de exibição</Label>
                  <Input type="number" value={editing.display_order ?? 0} onChange={(e) => setEditing({ ...editing, display_order: Number(e.target.value) || 0 })} />
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <Switch checked={editing.is_active ?? true} onCheckedChange={(v) => setEditing({ ...editing, is_active: v })} />
                  <Label>Ativo (visível no site)</Label>
                  {editing.id && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const url = `${getPublicOrigin()}/agenda-kol/${editing.id}`;
                        navigator.clipboard?.writeText(url);
                        toast.success("Link de autoagendamento copiado", { description: url });
                        window.open(url, "_blank", "noopener");
                      }}
                    >
                      <Users className="w-4 h-4 mr-1" /> Autoagendamento KOLs
                    </Button>
                  )}
                </div>
              </div>
              <EventMarketingArtPanel
                eventId={editing.id}
                artUrl={editing.marketing_art_url}
                heroUrl={editing.marketing_hero_url}
                assets={(editing.marketing_assets as EventMarketingAsset[]) || []}
                onChange={(patch) => setEditing((cur) => (cur ? ({ ...cur, ...patch } as any) : cur))}
              />

              <div>
                <Label>Notas internas</Label>
                <Textarea value={editing.notes || ""} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} rows={3} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setOpen(false); setEditing(null); }}>Fechar</Button>
            <Button onClick={handleSave} disabled={saving}>{saving ? "Salvando..." : "Salvar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default SmartOpsEvents;