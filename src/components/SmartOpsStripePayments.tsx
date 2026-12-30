import { useEffect, useMemo, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { LeadDetailPanel } from "./smartops/LeadDetailPanel";
import "@/styles/intelligence-dark.css";
import { CreditCard, Search, RefreshCw, Loader2, ExternalLink } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { resolveCatalogProduct, rmsFamily, familyLeadKey } from "@/lib/stripeRmsProducts";
import { StripeBiPanel } from "./smartops/StripeBiPanel";
import { monthRange, sourceLabel, type BiOverview, type UnitFacts } from "@/lib/stripeBi";

interface PaymentUnit {
  id: string;
  lead_id: string | null;
  stripe_event_id: string | null;
  stripe_checkout_id: string | null;
  stripe_customer_id: string | null;
  unit_index: number;
  unit_total: number | null;
  product_name: string | null;
  paid_at: string | null;
  id_dongle: string | null;
  stripe_seller_id: string | null;
  id_smartdent: string | null;
  numero_rms: string | null;
  verificado: boolean | null;
  hw_suficiente: boolean | null;
  versoes_piratas: boolean | null;
  ativo: boolean | null;
  pre_ativacao_data: string | null;
  pre_ativacao_status: string | null;
  ativacao_data: string | null;
  ativacao_status: string | null;
  mensalidade_data: string | null;
  mensalidade_status: string | null;
  charge_kind: string | null;
  data_venda: string | null;
  data_venda_fonte: string | null;
  vendedor_informado: string | null;
  vendedor_fonte: string | null;
  instalacao_data: string | null;
  instalacao_fonte: string | null;
}

type ChargeKind = "ativacao" | "mensalidade";

interface Subscription {
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  lead_id: string | null;
  status: string | null;
  product: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean | null;
  canceled_at: string | null;
  created_at: string;
}

interface LeadRow {
  id: string;
  nome: string | null;
  email: string | null;
  telefone_normalized: string | null;
}

interface Vendedor {
  codigo: string;
  nome_omie: string | null;
  nome_piperun: string | null;
  ativo: boolean | null;
}

interface Row {
  key: string;
  unit_id: string;
  lead_id: string | null;
  unit_index: number;
  unit_count: number;
  nome: string;
  email: string;
  telefone: string;
  payment_at: string; // ISO
  produto: string;
  valor: number;
  vendedor: string;
  stripe_seller_id: string | null;
  id_dongle: string | null;
  id_smartdent: string | null;
  numero_rms: string | null;
  verificado: boolean | null;
  hw_suficiente: boolean | null;
  versoes_piratas: boolean | null;
  ativo: boolean | null;
  pre_ativacao_at: string | null;
  pre_ativacao_status: string | null;
  ativacao_at: string | null;
  ativacao_status: string | null;
  mensalidade_first_due: string | null;
  mensalidade_status: string | null;
  charge_kind: ChargeKind;
  subscription_status: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean | null;
  data_venda: string | null;
  data_venda_fonte: string | null;
  vendedor_informado: string | null;
  vendedor_fonte: string | null;
  instalacao_data: string | null;
  instalacao_fonte: string | null;
}

const fmtBRL = (v: number) =>
  (v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2 });

const fmtDateTime = (iso: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

const fmtDate = (iso: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("pt-BR");
};

const PRE_STATUSES = ["Pendente", "Agendada", "Concluída", "Bloqueada"];
const ATIV_STATUSES = ["Pendente", "Em andamento", "Concluída", "Cancelada"];
const MENS_STATUSES = ["A vencer", "Paga", "Vencida", "Cancelada", "Trial"];

function productLabel(raw: string | null | undefined, chargeKind?: string | null): string {
  return resolveCatalogProduct(raw, chargeKind)?.name || raw || "—";
}

// A cobrança de "Ativação e Implantação Inicial" NUNCA é mensalidade.
// Primeiro vem a ativação (pagamento único), só depois a mensalidade (assinatura).
function isAtivacaoCharge(text: string | null | undefined): boolean {
  const t = (text || "").toLowerCase();
  if (!t) return false;
  return t.includes("ativa") || t.includes("implanta") || t.includes("setup");
}

function deriveMensalidadeLabel(sub: { status: string | null; current_period_end: string | null; cancel_at_period_end: boolean | null } | null): string | null {
  if (!sub || !sub.status) return null;
  const s = sub.status.toLowerCase();
  if (s === "trialing") return "Trial";
  if (s === "canceled" || s === "unpaid" || sub.cancel_at_period_end) {
    return s === "canceled" ? "Cancelada" : "Vencida";
  }
  if (s === "past_due") return "Vencida";
  if (s === "active" && sub.current_period_end) {
    const days = Math.round((new Date(sub.current_period_end).getTime() - Date.now()) / 86400000);
    if (days < 0) return "Vencida";
    if (days <= 7) return `Vence em ${days}d`;
    return "Ativa";
  }
  if (s === "active") return "Ativa";
  return sub.status;
}

function statusColor(s: string | null): string {
  if (!s) return "bg-slate-500/10 text-slate-400 border-slate-500/30";
  const l = s.toLowerCase();
  if (l.includes("conclu") || l === "paga" || l === "ativa") return "bg-emerald-500/10 text-success border-emerald-500/30";
  if (l.includes("vencid") || l === "cancelada" || l === "bloqueada") return "bg-red-500/10 text-destructive border-red-500/30";
  if (l.includes("vence") || l === "a vencer" || l === "agendada" || l === "em andamento") return "bg-amber-500/10 text-warning border-amber-500/30";
  if (l === "trial") return "bg-sky-500/10 text-sky-400 border-sky-500/30";
  return "bg-slate-500/10 text-slate-400 border-slate-500/30";
}

export function SmartOpsStripePayments() {
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "ativa" | "vencida" | "cancelada" | "trial">("all");
  const [kindFilter, setKindFilter] = useState<"ativacao" | "mensalidade" | "all">("ativacao");
  const [selectedLead, setSelectedLead] = useState<{ id: string; nome: string } | null>(null);
  const [vendedores, setVendedores] = useState<Vendedor[]>([]);
  const [invoicePaidByLead, setInvoicePaidByLead] = useState<Map<string, number>>(new Map());
  const [firstSubInvoiceByLead, setFirstSubInvoiceByLead] = useState<Map<string, Date>>(new Map());
  // BI: valor baixado (cobrança paga) e fatos derivados por unidade — só administradores
  const [bi, setBi] = useState<BiOverview | null>(null);
  const [biLoading, setBiLoading] = useState(true);
  const [biDenied, setBiDenied] = useState(false);
  const [biMonth, setBiMonth] = useState("all");
  const [factsByUnit, setFactsByUnit] = useState<Map<string, UnitFacts>>(new Map());

  const loadBi = useCallback(async (month: string) => {
    setBiLoading(true);
    const { from, to } = monthRange(month);
    const [ov, uf] = await Promise.all([
      (supabase as any).rpc("stripe_bi_overview", { p_from: from, p_to: to }),
      (supabase as any).rpc("stripe_bi_units"),
    ]);
    if (ov.error) {
      setBi(null);
      setBiDenied(ov.error.code === "42501");
      if (ov.error.code !== "42501") console.error("[SmartOpsStripePayments] indicadores", ov.error);
    } else {
      setBiDenied(false);
      setBi(ov.data as BiOverview);
    }
    const map = new Map<string, UnitFacts>();
    for (const f of ((uf.data as UnitFacts[] | null) ?? [])) map.set(f.unit_id, f);
    setFactsByUnit(map);
    setBiLoading(false);
  }, []);

  useEffect(() => { loadBi(biMonth); }, [loadBi, biMonth]);

  const load = useCallback(async (silent = false) => {
    silent ? setRefreshing(true) : setLoading(true);
    try {
      const [unitsRes, subRes, vendRes] = await Promise.all([
        supabase
          .from("stripe_payment_units")
          .select("*")
          .order("paid_at", { ascending: true })
          .limit(2000),
        supabase
          .from("stripe_subscriptions")
          .select("stripe_customer_id, stripe_subscription_id, lead_id, status, product, current_period_end, cancel_at_period_end, canceled_at, created_at")
          .order("created_at", { ascending: false })
          .limit(500),
        supabase
          .from("omie_vendedores")
          .select("codigo, nome_omie, nome_piperun, ativo")
          .eq("ativo", true)
          .order("nome_omie"),
      ]);

      if (unitsRes.error) throw unitsRes.error;
      if (subRes.error) throw subRes.error;
      if (vendRes.error) throw vendRes.error;

      const units = (unitsRes.data as PaymentUnit[]) ?? [];
      const subs = (subRes.data as Subscription[]) ?? [];
      setVendedores((vendRes.data as Vendedor[]) ?? []);

      // Count units per checkout for the "(1/N)" label
      const unitCountByCheckout = new Map<string, number>();
      for (const u of units) {
        const k = u.stripe_checkout_id ?? u.id;
        unitCountByCheckout.set(k, (unitCountByCheckout.get(k) ?? 0) + 1);
      }

      const leadIds = Array.from(new Set(units.map(u => u.lead_id).filter(Boolean))) as string[];

      const leadsRes = leadIds.length
        ? await supabase
            .from("lia_attendances")
            .select("id, nome, email, telefone_normalized")
            .in("id", leadIds)
            .is("merged_into", null)
        : { data: [] as LeadRow[], error: null };
      if ((leadsRes as any).error) throw (leadsRes as any).error;
      const leadMap = new Map<string, LeadRow>();
      for (const l of ((leadsRes as any).data as LeadRow[]) ?? []) leadMap.set(l.id, l);

      // Deal fallback for seller
      const dealsRes = leadIds.length
        ? await supabase
            .from("deals")
            .select("lead_id, owner_name, updated_at")
            .in("lead_id", leadIds)
            .order("updated_at", { ascending: false })
        : { data: [] as any[], error: null };
      const dealOwnerByLead = new Map<string, string>();
      for (const d of ((dealsRes as any).data as any[]) ?? []) {
        if (d.lead_id && d.owner_name && !dealOwnerByLead.has(d.lead_id)) {
          dealOwnerByLead.set(d.lead_id, d.owner_name);
        }
      }

      // Aggregate paid invoices from lead_activity_log for the mensalidades KPI
      const invoicePaid = new Map<string, number>();
      const firstSubInvoice = new Map<string, Date>();
      if (leadIds.length) {
        const { data: invRows } = await supabase
          .from("lead_activity_log")
          .select("lead_id, value_numeric, event_data, event_timestamp")
          .in("lead_id", leadIds)
          .eq("event_type", "stripe_invoice_paid");
        for (const r of (invRows as any[]) ?? []) {
          if (!r?.lead_id) continue;
          const ed = r.event_data ?? {};
          const subscription = subs.find(s => s.stripe_subscription_id === ed.stripe_subscription_id);
          const productText = [ed.product_name, ed.description, ...(ed.products ?? []).map((p: { name?: string }) => p.name)].filter(Boolean).join(" ") || subscription?.product;
          const family = rmsFamily(productText);
          if (!family) continue;
          const invoiceKey = familyLeadKey(family, r.lead_id);
          const isSubscription =
            !!ed.stripe_subscription_id ||
            String(ed.mode ?? "").toLowerCase() === "subscription" ||
            !!ed.parent?.subscription_details?.subscription;
          if (!isSubscription) continue;
          // Exclui explicitamente a cobrança de ativação/implantação inicial
          if (isAtivacaoCharge(ed.description) || isAtivacaoCharge(ed.product_name)) continue;
          const v = Number(r.value_numeric ?? 0);
          if (isFinite(v)) {
            invoicePaid.set(invoiceKey, (invoicePaid.get(invoiceKey) ?? 0) + v);
          }
          if (r.event_timestamp) {
            const d = new Date(r.event_timestamp);
            if (!isNaN(d.getTime())) {
              const prev = firstSubInvoice.get(invoiceKey);
              if (!prev || d.getTime() < prev.getTime()) {
                firstSubInvoice.set(invoiceKey, d);
              }
            }
          }
        }
      }
      setInvoicePaidByLead(invoicePaid);
      setFirstSubInvoiceByLead(firstSubInvoice);

      // Subscriptions map by customer e por lead (o Stripe cria um customer novo
      // por checkout, então o customer da ativação ≠ o da mensalidade)
      const subByCustomer = new Map<string, Subscription>();
      const subByLead = new Map<string, Subscription>();
      for (const s of subs) {
        if (s.stripe_customer_id && !subByCustomer.has(s.stripe_customer_id)) {
          subByCustomer.set(s.stripe_customer_id, s);
        }
        if (s.lead_id) {
          const family = rmsFamily(s.product);
          if (!family) continue;
          const key = familyLeadKey(family, s.lead_id);
          const prev = subByLead.get(key);
          const rank = (x?: Subscription) => (x?.status === "active" || x?.status === "trialing" ? 2 : x ? 1 : 0);
          if (!prev || rank(s) > rank(prev)) subByLead.set(key, s);
        }
      }

      const vendMap = new Map<string, string>();
      for (const v of (vendRes.data as Vendedor[]) ?? []) {
        vendMap.set(v.codigo, v.nome_omie || v.nome_piperun || v.codigo);
      }

      const built: Row[] = units.map(u => {
        const lead = u.lead_id ? leadMap.get(u.lead_id) : undefined;
        const family = rmsFamily(u.product_name);
        const customerSub = u.stripe_customer_id ? subByCustomer.get(u.stripe_customer_id) : undefined;
        const sub = (customerSub && rmsFamily(customerSub.product) === family ? customerSub : undefined) ??
          (u.lead_id && family ? subByLead.get(familyLeadKey(family, u.lead_id)) : undefined);
        const sellerCode = u.stripe_seller_id ?? null;
        const vendedorLabel = sellerCode
          ? vendMap.get(sellerCode) || sellerCode
          : (u.lead_id ? dealOwnerByLead.get(u.lead_id) : "") || "";
        const cKey = u.stripe_checkout_id ?? u.id;
        return {
          key: u.id,
          unit_id: u.id,
          lead_id: u.lead_id,
          unit_index: u.unit_index,
          unit_count: unitCountByCheckout.get(cKey) ?? 1,
          nome: lead?.nome || "—",
          email: lead?.email || "",
          telefone: lead?.telefone_normalized || "",
          payment_at: u.paid_at ?? "",
          produto: u.product_name || sub?.product || "—",
          valor: Number(u.unit_total ?? 0),
          vendedor: vendedorLabel,
          stripe_seller_id: sellerCode,
          id_dongle: u.id_dongle ?? null,
          id_smartdent: (u as any).id_smartdent ?? null,
          numero_rms: (u as any).numero_rms ?? null,
          verificado: (u as any).verificado ?? null,
          hw_suficiente: (u as any).hw_suficiente ?? null,
          versoes_piratas: (u as any).versoes_piratas ?? null,
          ativo: (u as any).ativo ?? null,
          pre_ativacao_at: u.pre_ativacao_data,
          pre_ativacao_status: u.pre_ativacao_status,
          ativacao_at: u.ativacao_data,
          ativacao_status: u.ativacao_status,
          mensalidade_first_due: u.mensalidade_data,
          mensalidade_status:
            u.mensalidade_status ||
            deriveMensalidadeLabel(sub ?? null) ||
            ((u.lead_id && (invoicePaid.get(familyLeadKey(family, u.lead_id)) ?? 0) > 0) ? "Paga" : null),
          charge_kind: ((u as any).charge_kind === "mensalidade" ? "mensalidade" : "ativacao") as ChargeKind,
          subscription_status: sub?.status ?? null,
          current_period_end: sub?.current_period_end ?? null,
          cancel_at_period_end: sub?.cancel_at_period_end ?? null,
          data_venda: u.data_venda ?? null,
          data_venda_fonte: u.data_venda_fonte ?? null,
          vendedor_informado: u.vendedor_informado ?? null,
          vendedor_fonte: u.vendedor_fonte ?? null,
          instalacao_data: u.instalacao_data ?? null,
          instalacao_fonte: u.instalacao_fonte ?? null,
        };
      });

      setRows(built);
    } catch (err: any) {
      console.error("[SmartOpsStripePayments] load error", err);
      toast({ title: "Erro ao carregar pagamentos", description: err?.message ?? String(err), variant: "destructive" });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const searchFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => {
      if (statusFilter !== "all") {
        const s = (r.mensalidade_status || "").toLowerCase();
        if (statusFilter === "ativa" && !(s === "ativa" || s.startsWith("vence em"))) return false;
        if (statusFilter === "vencida" && !s.includes("vencid")) return false;
        if (statusFilter === "cancelada" && s !== "cancelada") return false;
        if (statusFilter === "trial" && s !== "trial") return false;
      }
      if (!q) return true;
      return (
        r.nome.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.telefone.toLowerCase().includes(q) ||
        r.produto.toLowerCase().includes(q) ||
        (r.numero_rms || "").toLowerCase().includes(q) ||
        (r.id_dongle || "").toLowerCase().includes(q) ||
        (r.id_smartdent || "").toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  const filtered = useMemo(
    () => (kindFilter === "all" ? searchFiltered : searchFiltered.filter(r => r.charge_kind === kindFilter)),
    [searchFiltered, kindFilter],
  );

  async function updateUnit(unitId: string, patch: Partial<PaymentUnit>) {
    const { error } = await supabase.from("stripe_payment_units").update(patch).eq("id", unitId);
    if (error) {
      toast({ title: "Falha ao salvar", description: error.message, variant: "destructive" });
      return false;
    }
    setRows(prev => prev.map(r => {
      if (r.unit_id !== unitId) return r;
      const next: any = { ...r };
      if ("stripe_seller_id" in patch) next.stripe_seller_id = patch.stripe_seller_id ?? null;
      if ("id_dongle" in patch) next.id_dongle = patch.id_dongle ?? null;
      if ("id_smartdent" in patch) next.id_smartdent = (patch as any).id_smartdent ?? null;
      if ("numero_rms" in patch) next.numero_rms = (patch as any).numero_rms ?? null;
      if ("verificado" in patch) next.verificado = (patch as any).verificado ?? null;
      if ("hw_suficiente" in patch) next.hw_suficiente = (patch as any).hw_suficiente ?? null;
      if ("versoes_piratas" in patch) next.versoes_piratas = (patch as any).versoes_piratas ?? null;
      if ("ativo" in patch) next.ativo = (patch as any).ativo ?? null;
      if ("pre_ativacao_data" in patch) next.pre_ativacao_at = patch.pre_ativacao_data ?? null;
      if ("pre_ativacao_status" in patch) next.pre_ativacao_status = patch.pre_ativacao_status ?? null;
      if ("ativacao_data" in patch) next.ativacao_at = patch.ativacao_data ?? null;
      if ("ativacao_status" in patch) next.ativacao_status = patch.ativacao_status ?? null;
      if ("mensalidade_data" in patch) next.mensalidade_first_due = patch.mensalidade_data ?? null;
      if ("mensalidade_status" in patch) next.mensalidade_status = patch.mensalidade_status ?? null;
      if ("data_venda" in patch) { next.data_venda = patch.data_venda ?? null; next.data_venda_fonte = patch.data_venda_fonte ?? null; }
      if ("instalacao_data" in patch) { next.instalacao_data = patch.instalacao_data ?? null; next.instalacao_fonte = patch.instalacao_fonte ?? null; }
      return next;
    }));
    return true;
  }

  const total = filtered.reduce((s, r) => s + (r.valor || 0), 0);

  // Group rows by checkout so multi-unit purchases render as a single card
  // (shared client/product/seller cells) with one sub-row per unit for the
  // per-unit fields (ID Dongle, pré-ativação, ativação, mensalidade).
  const groups = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const r of filtered) {
      const gk = r.unit_id && r.unit_count > 1
        ? `co:${r.key.split(":")[0]}` // fallback
        : r.key;
      // Prefer grouping by unit_count>1 using a stable key from unit itself
      const key = r.unit_count > 1
        ? `${r.lead_id ?? "nolead"}|${r.payment_at}|${r.produto}|${r.valor}`
        : r.key;
      const arr = map.get(key) ?? [];
      arr.push(r);
      map.set(key, arr);
    }
    // sort units inside each group
    for (const arr of map.values()) arr.sort((a, b) => a.unit_index - b.unit_index);
    // return groups ordered by first row's payment date (already sorted desc in filtered)
    return Array.from(map.entries()).map(([k, units]) => ({ key: k, units }));
  }, [filtered]);

  const isDoneStatus = (s: string | null | undefined) => {
    const l = (s || "").toLowerCase();
    return l === "paga" || l === "ativa" || l.includes("conclu");
  };
  const isFailedStatus = (s: string | null | undefined) => {
    const l = (s || "").toLowerCase();
    return l.includes("vencid") || l === "cancelada" || l === "bloqueada";
  };

  const kpisByFamily = useMemo(() => (["dentalcad", "exoplan"] as const).map(family => {
    let subsAtivas = 0;
    let subsFalhas = 0;
    let preAtivPend = 0;
    let ativPend = 0;
    let semDongle = 0;
    let ativas = 0;
    let mens0a10 = 0;
    let mens11a20 = 0;
    let mens21a30 = 0;
    let mensNaoPaga = 0;
    const now = Date.now();
    const DAY = 86400000;
    // Ativações: somente unidades de RMS (cobranças de ativação). Cobranças
    // recorrentes (mensalidade) nunca contam como unidade vendida.
    const familyRows = searchFiltered.filter(r => rmsFamily(r.produto) === family);
    const ativUnits = familyRows.filter(r => r.charge_kind !== "mensalidade");
    const ativacoesPagas = ativUnits.reduce((s, r) => s + (r.valor || 0), 0);
    const pagamentosAtiv = new Set(ativUnits.map(r => `${r.lead_id ?? "nolead"}|${r.payment_at}`)).size;

    for (const r of ativUnits) {
      const ativDone = isDoneStatus(r.ativacao_status);
      if (ativDone) ativas += 1; else ativPend += 1;
      if (!isDoneStatus(r.pre_ativacao_status)) preAtivPend += 1;
      if (!r.id_dongle || !r.id_dongle.trim()) semDongle += 1;
    }

    // Mensalidades — por cliente (lead), nunca por unidade
    const leadsInView = new Set<string>();
    for (const r of familyRows) if (r.lead_id) leadsInView.add(r.lead_id);
    const subStatusByLead = new Map<string, string>();
    for (const r of rows.filter(r => rmsFamily(r.produto) === family)) if (r.lead_id && r.subscription_status) subStatusByLead.set(r.lead_id, r.subscription_status.toLowerCase());
    let mensalidadesPagas = 0;
    let primeirasMensalidadesClientes = 0;
    for (const lid of leadsInView) {
      const v = invoicePaidByLead.get(familyLeadKey(family, lid)) ?? 0;
      if (v > 0) {
        mensalidadesPagas += v;
        primeirasMensalidadesClientes += 1;
      }
      const ss = subStatusByLead.get(lid) ?? "";
      if (ss === "active" || ss === "trialing") subsAtivas += 1;
      if (ss === "past_due" || ss === "canceled" || ss === "unpaid") subsFalhas += 1;
      const first = firstSubInvoiceByLead.get(familyLeadKey(family, lid));
      if (first) {
        const diff = Math.floor((now - first.getTime()) / DAY);
        if (diff >= 0 && diff <= 10) mens0a10 += 1;
        else if (diff <= 20) mens11a20 += 1;
        else if (diff <= 30) mens21a30 += 1;
        else mensNaoPaga += 1;
      }
    }
    const ticketMedio = pagamentosAtiv > 0 ? ativacoesPagas / pagamentosAtiv : 0;
    return {
      pagamentos: pagamentosAtiv,
      unidades: ativUnits.length,
      ticketMedio,
      ativacoesPagas,
      mensalidadesPagas,
      primeirasMensalidadesClientes,
      subsAtivas,
      subsFalhas,
      preAtivPend,
      ativPend,
      semDongle,
      ativas,
      mens0a10,
      mens11a20,
      mens21a30,
      mensNaoPaga,
    };
  }), [rows, searchFiltered, invoicePaidByLead, firstSubInvoiceByLead]);

  if (loading) {
    return (
      <div className="io-dark min-h-[400px] flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="io-dark p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-primary" />
          <h1 className="text-xl font-semibold">Stripe / Pagamentos - RMS</h1>
        </div>
        <div className="flex-1" />
        <div className="relative">
          <Search className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Buscar nome, e-mail, telefone…"
            className="pl-8 w-72"
          />
        </div>
        <select
          value={kindFilter}
          onChange={e => setKindFilter(e.target.value as any)}
          className="h-9 rounded-md border border-border bg-background px-2 text-sm"
        >
          <option value="ativacao">Ativações (unidades RMS)</option>
          <option value="mensalidade">Mensalidades (assinatura)</option>
          <option value="all">Ativações + mensalidades</option>
        </select>
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value as any)}
          className="h-9 rounded-md border border-border bg-background px-2 text-sm"
        >
          <option value="all">Todos os status</option>
          <option value="ativa">Ativa</option>
          <option value="vencida">Vencida</option>
          <option value="cancelada">Cancelada</option>
          <option value="trial">Trial</option>
        </select>
        <Button variant="outline" size="sm" onClick={() => { load(true); loadBi(biMonth); }} disabled={refreshing}>
          <RefreshCw className={`w-4 h-4 mr-1 ${refreshing ? "animate-spin" : ""}`} />
          Atualizar
        </Button>
      </div>

      <StripeBiPanel overview={bi} loading={biLoading} denied={biDenied} month={biMonth} onMonth={setBiMonth} />

      <div className="text-[11px] text-muted-foreground">Acompanhamento das licenças (contagens e valor de tabela das unidades). Os valores pagos estão no quadro acima.</div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {kpisByFamily.map((kpis, familyIndex) => <div key={familyIndex} className="contents">
        <Card className="p-3">
          <div className="flex items-center gap-2 mb-2">
            <CreditCard className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-semibold uppercase tracking-wide">{familyIndex === 0 ? "Ativações" : "Ativação e Implantação exoplan RMS + Guide Creator"}</h2>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {[
              { label: "Pagamentos", value: String(kpis.pagamentos), tone: "text-foreground" },
              { label: "Unidades vendidas", value: String(kpis.unidades), tone: "text-foreground" },
              { label: "Valor de tabela (unidades)", value: fmtBRL(kpis.ativacoesPagas), tone: "text-foreground" },
              { label: "Tabela média por pagamento", value: fmtBRL(kpis.ticketMedio), tone: "text-foreground" },
              { label: "Ativas", value: String(kpis.ativas), tone: "text-success" },
              { label: "Pré-ativações pendentes", value: String(kpis.preAtivPend), tone: "text-warning" },
              { label: "Ativações pendentes", value: String(kpis.ativPend), tone: "text-warning" },
              { label: "Dongles sem ID", value: String(kpis.semDongle), tone: "text-warning" },
            ].map(k => (
              <div key={k.label} className="rounded-md border border-border bg-background/40 p-2">
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{k.label}</div>
                <div className={`text-lg font-semibold ${k.tone}`}>{k.value}</div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-3">
          <div className="flex items-center gap-2 mb-2">
            <RefreshCw className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-semibold uppercase tracking-wide">{familyIndex === 0 ? "Mensalidades" : "Mensalidade exoplan RMS + Guide Creator"}</h2>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {[
              { label: "Clientes com mensalidade paga", value: String(kpis.primeirasMensalidadesClientes), tone: "text-success" },
              { label: "Mensalidades no histórico dos leads", value: fmtBRL(kpis.mensalidadesPagas), tone: "text-foreground" },
              { label: "Assinaturas ativas", value: String(kpis.subsAtivas), tone: "text-success" },
              { label: "Vencidas / Canceladas", value: String(kpis.subsFalhas), tone: "text-destructive" },
              { label: "0–10 dias", value: String(kpis.mens0a10), tone: "text-success" },
              { label: "11–20 dias", value: String(kpis.mens11a20), tone: "text-warning" },
              { label: "21–30 dias", value: String(kpis.mens21a30), tone: "text-warning" },
              { label: "> 30 dias — Não paga", value: String(kpis.mensNaoPaga), tone: "text-destructive" },
            ].map(k => (
              <div key={k.label} className="rounded-md border border-border bg-background/40 p-2">
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{k.label}</div>
                <div className={`text-lg font-semibold ${k.tone}`}>{k.value}</div>
              </div>
            ))}
          </div>
        </Card>
        </div>)}
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="text-left p-2">#</th>
                <th className="text-left p-2">Cliente</th>
                <th className="text-left p-2">E-mail</th>
                <th className="text-left p-2">Celular</th>
                <th className="text-left p-2">Data pagamento</th>
                <th className="text-left p-2">Data da venda</th>
                <th className="text-left p-2">Produto</th>
                <th className="text-right p-2">Valor</th>
                <th className="text-left p-2">Vendedor</th>
                <th className="text-left p-2">ID Sistema</th>
                <th className="text-left p-2">ID Smart Dent</th>
                <th className="text-left p-2">Nº RMS</th>
                <th className="text-left p-2">ID Dongle</th>
                <th className="text-left p-2">Checks</th>
                <th className="text-left p-2">Pré-ativação</th>
                <th className="text-left p-2">Status Pré</th>
                <th className="text-left p-2">Ativação</th>
                <th className="text-left p-2">Status Ativação</th>
                <th className="text-left p-2">Instalação</th>
                <th className="text-left p-2">1ª Mensalidade</th>
                <th className="text-left p-2">Status Mensalidade</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g, gi) => g.units.map((r, ui) => {
                const isFirst = ui === 0;
                const span = g.units.length;
                return (
                <tr key={r.key} className={`hover:bg-muted/20 ${isFirst ? "border-t-2 border-border" : "border-t border-dashed border-border/50"}`}>
                  {isFirst && (
                    <td rowSpan={span} className="p-2 text-xs text-muted-foreground whitespace-nowrap align-top">
                      {gi + 1}{span > 1 ? ` · ${span} unid.` : ""}
                    </td>
                  )}
                  {isFirst && <td rowSpan={span} className="p-2 font-medium align-top">{r.nome}</td>}
                  {isFirst && <td rowSpan={span} className="p-2 text-muted-foreground align-top">{r.email || "—"}</td>}
                  {isFirst && <td rowSpan={span} className="p-2 text-muted-foreground align-top">{r.telefone || "—"}</td>}
                  {isFirst && (
                    <td rowSpan={span} className="p-2 whitespace-nowrap align-top">
                      {fmtDateTime(r.payment_at)}
                      {r.charge_kind === "mensalidade" && !factsByUnit.get(r.unit_id)?.paid_at && factsByUnit.size > 0 && (
                        <div className="text-[10px] text-muted-foreground">registro de cadastro, sem cobrança vinculada</div>
                      )}
                    </td>
                  )}
                  <td className="p-2 align-top">
                    <input
                      type="date"
                      value={r.data_venda ?? ""}
                      onChange={e => updateUnit(r.unit_id, { data_venda: e.target.value || null, data_venda_fonte: e.target.value ? "edicao_manual" : null })}
                      title={sourceLabel(r.data_venda_fonte) ?? "Sem data de venda informada"}
                      className="h-7 rounded border border-border bg-background px-1 text-xs"
                    />
                    {r.data_venda_fonte && <div className="text-[10px] text-muted-foreground max-w-[150px] whitespace-normal">{sourceLabel(r.data_venda_fonte)}</div>}
                  </td>
                  {isFirst && (
                    <td rowSpan={span} className="p-2 text-xs align-top">
                      {productLabel(r.produto, r.charge_kind)}
                      {(() => {
                        const cat = resolveCatalogProduct(r.produto, r.charge_kind);
                        if (!cat?.slug) return null;
                        return (
                          <a
                            href={`/${cat.slug}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block font-mono text-[10px] text-muted-foreground hover:text-primary hover:underline"
                          >
                            /{cat.slug}
                          </a>
                        );
                      })()}
                      <div className="mt-1">
                        <Badge
                          variant="outline"
                          className={r.charge_kind === "mensalidade"
                            ? "bg-sky-500/10 text-sky-400 border-sky-500/30"
                            : "bg-emerald-500/10 text-success border-emerald-500/30"}
                        >
                          {r.charge_kind === "mensalidade" ? "Mensalidade" : "Ativação"}
                        </Badge>
                      </div>
                    </td>
                  )}
                  {isFirst && (
                    <td rowSpan={span} className="p-2 text-right whitespace-nowrap align-top">
                      {fmtBRL(g.units.reduce((s, u) => s + (u.valor || 0), 0))}
                      {span > 1 && (
                        <div className="text-[10px] text-muted-foreground">{span}× {fmtBRL(r.valor)}</div>
                      )}
                      {(() => {
                        const paid = g.units.map(u => factsByUnit.get(u.unit_id)?.pago_unidade).filter((v): v is number => typeof v === "number");
                        if (paid.length === 0) return null;
                        const disc = g.units.reduce((s, u) => s + (factsByUnit.get(u.unit_id)?.desconto_unidade ?? 0), 0);
                        return (
                          <div className="text-[10px] text-muted-foreground" title="Valor efetivamente pago na Stripe; o valor acima é o de tabela">
                            pago {fmtBRL(paid.reduce((s, v) => s + v, 0))}{disc > 0 ? ` · desc. ${fmtBRL(disc)}` : ""}
                          </div>
                        );
                      })()}
                    </td>
                  )}
                  {isFirst ? (
                  <td rowSpan={span} className="p-2 align-top">
                    <select
                      value={r.stripe_seller_id ?? ""}
                      onChange={e => updateUnit(r.unit_id, { stripe_seller_id: e.target.value || null })}
                      className="h-7 rounded border border-border bg-background px-1 text-xs min-w-[140px]"
                    >
                      <option value="">— {r.vendedor || "Sem vendedor"}</option>
                      {vendedores.map(v => (
                        <option key={v.codigo} value={v.codigo}>{v.nome_omie || v.nome_piperun || v.codigo}</option>
                      ))}
                    </select>
                    {r.vendedor_informado && (
                      <div className="text-[10px] text-muted-foreground mt-1 max-w-[160px] whitespace-normal" title={sourceLabel(r.vendedor_fonte) ?? undefined}>
                        Informado: {r.vendedor_informado}{sourceLabel(r.vendedor_fonte) ? ` (${sourceLabel(r.vendedor_fonte)})` : ""}
                      </div>
                    )}
                  </td>
                  ) : null}
                  {isFirst ? (
                  <td rowSpan={span} className="p-2 align-top">
                    <span
                      className="font-mono text-[10px] text-muted-foreground cursor-pointer"
                      title={r.lead_id ?? ""}
                      onClick={() => r.lead_id && navigator.clipboard?.writeText(r.lead_id)}
                    >
                      {r.lead_id ? r.lead_id.slice(0, 8) : "—"}
                    </span>
                  </td>
                  ) : null}
                  <td className="p-2">
                    <input
                      type="text"
                      defaultValue={r.id_smartdent ?? ""}
                      onBlur={e => {
                        const v = e.target.value.trim();
                        if ((v || null) !== (r.id_smartdent ?? null)) updateUnit(r.unit_id, { id_smartdent: v || null } as any);
                      }}
                      placeholder="—"
                      className="h-7 rounded border border-border bg-background px-1 text-xs w-28"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      type="text"
                      defaultValue={r.numero_rms ?? ""}
                      onBlur={e => {
                        const v = e.target.value.trim().toUpperCase();
                        if ((v || null) !== (r.numero_rms ?? null)) updateUnit(r.unit_id, { numero_rms: v || null } as any);
                      }}
                      placeholder="—"
                      className="h-7 rounded border border-border bg-background px-1 text-xs w-24 font-mono"
                    />
                  </td>
                  <td className="p-2">
                    {span > 1 && (
                      <div className="text-[10px] text-muted-foreground mb-1">Unid. {r.unit_index}/{span}</div>
                    )}
                    <input
                      type="text"
                      defaultValue={r.id_dongle ?? ""}
                      onBlur={e => {
                        const v = e.target.value.trim();
                        if ((v || null) !== (r.id_dongle ?? null)) updateUnit(r.unit_id, { id_dongle: v || null });
                      }}
                      placeholder="—"
                      className="h-7 rounded border border-border bg-background px-1 text-xs w-32"
                    />
                  </td>
                  <td className="p-2">
                    <div className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
                      {([
                        ["verificado", "Verif."],
                        ["hw_suficiente", "HW ok"],
                        ["versoes_piratas", "Pirata"],
                        ["ativo", "Ativo"],
                      ] as const).map(([field, label]) => (
                        <label key={field} className="flex items-center gap-1 whitespace-nowrap cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!!r[field]}
                            onChange={e => updateUnit(r.unit_id, { [field]: e.target.checked } as any)}
                            className="h-3 w-3 accent-primary"
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </td>
                  <td className="p-2">
                    <input
                      type="date"
                      value={r.pre_ativacao_at ? r.pre_ativacao_at.slice(0, 10) : ""}
                      onChange={e => updateUnit(r.unit_id, { pre_ativacao_data: e.target.value || null })}
                      className="h-7 rounded border border-border bg-background px-1 text-xs"
                    />
                  </td>
                  <td className="p-2">
                    <select
                      value={r.pre_ativacao_status ?? ""}
                      onChange={e => updateUnit(r.unit_id, { pre_ativacao_status: e.target.value || null })}
                      className="h-7 rounded border border-border bg-background px-1 text-xs"
                    >
                      <option value="">—</option>
                      {PRE_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {r.pre_ativacao_status && (
                      <div className="mt-1"><Badge variant="outline" className={statusColor(r.pre_ativacao_status)}>{r.pre_ativacao_status}</Badge></div>
                    )}
                  </td>
                  <td className="p-2">
                    <input
                      type="date"
                      value={r.ativacao_at ? r.ativacao_at.slice(0, 10) : ""}
                      onChange={e => updateUnit(r.unit_id, { ativacao_data: e.target.value || null })}
                      className="h-7 rounded border border-border bg-background px-1 text-xs"
                    />
                  </td>
                  <td className="p-2">
                    <select
                      value={r.ativacao_status ?? ""}
                      onChange={e => updateUnit(r.unit_id, { ativacao_status: e.target.value || null })}
                      className="h-7 rounded border border-border bg-background px-1 text-xs"
                    >
                      <option value="">—</option>
                      {ATIV_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {r.ativacao_status && (
                      <div className="mt-1"><Badge variant="outline" className={statusColor(r.ativacao_status)}>{r.ativacao_status}</Badge></div>
                    )}
                    {factsByUnit.get(r.unit_id)?.ativacao_prevista_igual_compra && (
                      <div className="mt-1 text-[10px] text-muted-foreground max-w-[130px] whitespace-normal">A data ao lado é a da compra, não a da ativação.</div>
                    )}
                  </td>
                  <td className="p-2">
                    <input
                      type="date"
                      value={r.instalacao_data ?? ""}
                      onChange={e => updateUnit(r.unit_id, { instalacao_data: e.target.value || null, instalacao_fonte: e.target.value ? "edicao_manual" : null })}
                      title={sourceLabel(r.instalacao_fonte) ?? "Sem registro de instalação"}
                      className="h-7 rounded border border-border bg-background px-1 text-xs"
                    />
                  </td>
                  <td className="p-2">
                    <input
                      type="date"
                      value={r.mensalidade_first_due ?? ""}
                      onChange={e => updateUnit(r.unit_id, { mensalidade_data: e.target.value || null })}
                      className="h-7 rounded border border-border bg-background px-1 text-xs"
                    />
                  </td>
                  <td className="p-2">
                    <select
                      value={r.mensalidade_status ?? ""}
                      onChange={e => updateUnit(r.unit_id, { mensalidade_status: e.target.value || null })}
                      className="h-7 rounded border border-border bg-background px-1 text-xs"
                    >
                      <option value="">— {deriveMensalidadeLabel({ status: r.subscription_status, current_period_end: r.current_period_end, cancel_at_period_end: r.cancel_at_period_end }) || (isDoneStatus(r.ativacao_status) ? "Sem assinatura" : "Aguardando ativação")}</option>
                      {MENS_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {r.mensalidade_status ? (
                      <div className="mt-1"><Badge variant="outline" className={statusColor(r.mensalidade_status)}>{r.mensalidade_status}</Badge></div>
                    ) : !isDoneStatus(r.ativacao_status) && (
                      <div className="mt-1 text-[10px] text-muted-foreground">Ativação primeiro</div>
                    )}
                  </td>
                  <td className="p-2">
                    {isFirst && r.lead_id && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedLead({ id: r.lead_id!, nome: r.nome })}
                        title="Abrir lead"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </Button>
                    )}
                  </td>
                </tr>
                );
              }))}
              {groups.length === 0 && (
                <tr>
                  <td colSpan={22} className="p-8 text-center text-muted-foreground text-sm">
                    Nenhum pagamento encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {selectedLead && (
        <LeadDetailPanel lead={selectedLead} onClose={() => setSelectedLead(null)} />
      )}
    </div>
  );
}