import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, Copy, ExternalLink, Eye, FileText, Pencil, Send, LayoutTemplate, Loader2, Plus, Save, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { paymentSection } from "@/lib/crm/paymentSection";
import { supabase } from "@/integrations/supabase/client";
import {
  CRM_FILES_BUCKET, crmCall, ENTITY_LABEL, paymentTermsLines, PROPOSAL_STATUS_LABEL, type ContractEntity, type CrmDealDetail, type CrmFile,
  type CrmProduct, type CrmProposal, type CrmProposalCatalog, type CrmProposalTemplate, type CrmSeller, type CrmTemplateList, type ProposalStatus,
} from "@/lib/crm/api";
import { templateLines, validUntilFromDays } from "@/lib/crm/templates";
import { discountedPrice, formatBRL, formatDateTime, formatDay, formatDocument } from "@/lib/crm/format";
import { buildProposalPdf, proposalFileName } from "@/lib/crm/proposalPdf";
import { cn } from "@/lib/utils";
import { canEditProposal, proposalEditLines } from "../../../supabase/functions/_shared/crm-proposal-edit";
import { useCrmRefresh } from "./CrmQuickDialogs";

/** `table_price` é o preço de tabela (editável); `unit_price` = preço de tabela menos o desconto da linha. */
type Line = { key: string; source: string | null; name: string; product: string; variation: string | null; sku: string | null; group: string | null; quantity: number; table_price: number; discount_pct: number; unit_price: number; list_price: number };
const money = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const EMPTY_PS = { method: "", entry_date: "", entry_pct: "", discount_pct: "", installments: "", first_term_days: "", interval_days: "", due_day: "" };
const EMPTY_MRR = { method: "", first_date: "", due_day: "", comment: "" };
const numOrNull = (v: string) => (v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const FREIGHT_TYPES = ["CIF (por conta da Smart Dent)", "FOB (por conta do cliente)"];

/** Gera o PDF, guarda em Arquivos do negócio e liga à proposta. */
async function attachPdf(dealId: string, proposal: CrmProposal, seller?: CrmSeller | null): Promise<Blob> {
  const blob = await buildProposalPdf(proposal, seller);
  const r = await crmCall<{ file: CrmFile; upload: { path: string; token: string } }>("file_upload", {
    deal_id: dealId, file_name: proposalFileName(proposal), mime_type: "application/pdf", size_bytes: blob.size,
  });
  const { error } = await supabase.storage.from(CRM_FILES_BUCKET).uploadToSignedUrl(r.upload.path, r.upload.token, blob, { contentType: "application/pdf" });
  if (error) { await crmCall("file_delete", { file_id: r.file.id }).catch(() => null); throw new Error("O envio do PDF falhou."); }
  await crmCall("proposal_attach", { proposal_id: proposal.id, file_id: r.file.id });
  return blob;
}
const openBlob = (blob: Blob) => { const url = URL.createObjectURL(blob); window.open(url, "_blank", "noopener"); setTimeout(() => URL.revokeObjectURL(url), 60_000); };

const str = (v: unknown) => (v == null ? "" : String(v));
const psOf = (t?: CrmProposalTemplate | CrmProposal | null) => { const v = t?.payment_terms?.ps ?? {}; return Object.fromEntries(Object.keys(EMPTY_PS).map((k) => [k, str((v as any)[k])])) as typeof EMPTY_PS; };
const mrrOf = (t?: CrmProposalTemplate | CrmProposal | null) => { const v = t?.payment_terms?.mrr ?? {}; return Object.fromEntries(Object.keys(EMPTY_MRR).map((k) => [k, str((v as any)[k])])) as typeof EMPTY_MRR; };

/**
 * Com `d`: gera a proposta; com `proposalEdit`: revisa os valores salvos sem atualizar preços pelo catálogo.
 * Com `templateEdit`: a mesma tela vira o editor de template (só administrador), sem cliente nem PDF.
 */
export function ProposalDialog({ d, open, onClose, templateEdit, proposalEdit }: {
  proposalEdit?: CrmProposal; d?: CrmDealDetail; open: boolean; onClose: () => void; templateEdit?: { template: CrmProposalTemplate | null; onSaved: () => void };
}) {
  const refresh = useCrmRefresh();
  const isTemplate = !!templateEdit;
  const editing = templateEdit?.template ?? null;
  const dealId = d?.deal.id ?? "";
  const catalog = useQuery({ queryKey: ["crm-proposal-catalog", dealId], enabled: open, staleTime: 5 * 60_000, queryFn: () => crmCall<CrmProposalCatalog>("proposal_catalog", dealId ? { deal_id: dealId } : {}) });
  const templates = useQuery({ queryKey: ["crm-proposal-templates"], enabled: open && !isTemplate, staleTime: 60_000, queryFn: () => crmCall<CrmTemplateList>("template_list") });
  const [entity, setEntity] = useState<ContractEntity>(proposalEdit?.contract_entity ?? d?.deal.contract_entity ?? "pf");
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<Line[]>(() => (proposalEdit ? proposalEditLines(proposalEdit.items, proposalEdit.price_table_name) : editing ? templateLines(editing.items, []) : []));
  const [freight, setFreight] = useState(proposalEdit ? String(proposalEdit.totals.freight) : editing?.freight_value ? String(editing.freight_value) : "");
  const [freightType, setFreightType] = useState(proposalEdit?.freight_type ?? editing?.freight_type ?? "");
  const [ps, setPs] = useState(() => (proposalEdit ? { ...psOf(proposalEdit), method: proposalEdit.payment_terms?.ps?.method ?? proposalEdit.payment_method ?? "", installments: str(proposalEdit.payment_terms?.ps?.installments ?? proposalEdit.installments) } : editing ? psOf(editing) : { ...EMPTY_PS }));
  const [mrr, setMrr] = useState(() => (proposalEdit ? mrrOf(proposalEdit) : editing ? mrrOf(editing) : { ...EMPTY_MRR }));
  const [psEnabled, setPsEnabled] = useState(() => proposalEdit || editing ? Object.values(ps).some((v) => v !== "") : true);
  const [mrrEnabled, setMrrEnabled] = useState(() => proposalEdit || editing ? Object.values(mrr).some((v) => v !== "") : true);
  const activePs = paymentSection(psEnabled, ps, EMPTY_PS);
  const activeMrr = paymentSection(mrrEnabled, mrr, EMPTY_MRR);
  const [carrier, setCarrier] = useState(proposalEdit?.payment_terms?.carrier ?? editing?.payment_terms?.carrier ?? "");
  const [tplName, setTplName] = useState(editing?.name ?? "");
  const [tplDescription, setTplDescription] = useState(editing?.description ?? "");
  const [tplActive, setTplActive] = useState(editing?.is_active ?? true);
  const [validDays, setValidDays] = useState(editing?.valid_days ? String(editing.valid_days) : "");
  const [intro, setIntro] = useState(proposalEdit?.intro_text ?? editing?.intro_text ?? "");
  const [termsText, setTermsText] = useState(proposalEdit?.terms_text ?? editing?.terms_text ?? "");
  const [appliedTemplate, setAppliedTemplate] = useState<string | null>(proposalEdit?.template_name ?? null);
  // Vendedor escolhe um template: itens com o preço de hoje, condições, frete, validade e textos entram na proposta.
  const applyTemplate = (id: string) => {
    const t = templates.data?.templates.find((x) => x.id === id);
    if (!t) return;
    setLines(templateLines(t.items, catalog.data?.products ?? []));
    setPs(psOf(t)); setMrr(mrrOf(t)); setCarrier(t.payment_terms?.carrier ?? "");
    setPsEnabled(Object.values(psOf(t)).some((v) => v !== ""));
    setMrrEnabled(Object.values(mrrOf(t)).some((v) => v !== ""));
    setFreight(t.freight_value ? String(t.freight_value) : ""); setFreightType(t.freight_type ?? "");
    if (t.valid_days) setValidUntil(validUntilFromDays(t.valid_days));
    setNotes(t.notes ?? ""); setIntro(t.intro_text ?? ""); setTermsText(t.terms_text ?? "");
    setAppliedTemplate(t.name);
    toast.success(`Template "${t.name}" aplicado. Confira os itens e os preços.`);
  };
  const pickPs = (name: string) => {
    // Formas com condição padrão no cadastro (ex.: Mensalidade Recorrente) já trazem parcelas e prazos.
    const m = catalog.data?.payment_methods_ps?.find((x) => x.name === name);
    setPs((v) => ({ ...v, method: name, installments: m?.installments ? String(m.installments) : v.installments,
      first_term_days: m?.first_term_days != null ? String(m.first_term_days) : v.first_term_days, interval_days: m?.interval_days != null ? String(m.interval_days) : v.interval_days }));
  };
  const [validUntil, setValidUntil] = useState<string | null>(proposalEdit ? proposalEdit.valid_until ?? "" : null);
  const [notes, setNotes] = useState(proposalEdit?.notes ?? editing?.notes ?? "");
  const [custom, setCustom] = useState({ name: "", price: "" });
  const party = d?.contract[entity] ?? null;
  const validity = validUntil ?? catalog.data?.table?.valid_until ?? "";

  const found = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = catalog.data?.products ?? [];
    return q ? all.filter((p) => `${p.name} ${p.sku ?? ""} ${p.category}`.toLowerCase().includes(q)) : all;
  }, [catalog.data, search]);
  // Categoria → produto → variações. Combos da tabela vigente primeiro; dentro do produto, variações sem preço ao final.
  const groups = useMemo(() => {
    const cats = new Map<string, { name: string; combo: boolean; count: number; products: Map<string, CrmProduct[]> }>();
    for (const p of found) {
      const name = p.category || "Outros";
      const c = cats.get(name) ?? { name, combo: !!p.group, count: 0, products: new Map<string, CrmProduct[]>() };
      const key = p.product ?? p.name;
      c.products.set(key, [...(c.products.get(key) ?? []), p]);
      c.count += 1;
      cats.set(name, c);
    }
    return [...cats.values()]
      .sort((a, b) => Number(b.combo) - Number(a.combo) || Number(a.name === "Outros") - Number(b.name === "Outros") || a.name.localeCompare(b.name, "pt-BR", { numeric: true }))
      .map((c) => ({ ...c, products: [...c.products.entries()].map(([name, items]) => ({
        name, items: [...items].sort((x, y) => Number(y.unit_price > 0) - Number(x.unit_price > 0)),
        source: items.every((i) => (i.price_source ?? null) === (items[0].price_source ?? null)) ? items[0].price_source ?? null : undefined,
      })) }));
  }, [found]);
  const [opened, setOpened] = useState<Set<string>>(new Set()); // categorias começam fechadas
  const toggle = (name: string) => setOpened((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n; });
  const priceCell = (p: CrmProduct) => (
    <span className="shrink-0 whitespace-nowrap text-right text-xs">
      {p.list_price > p.unit_price && <span className="block text-[10px] text-muted-foreground line-through">{formatBRL(p.list_price)}</span>}
      {p.unit_price > 0
        ? <span className="block font-semibold">{formatBRL(p.unit_price)}</span>
        : <span className="block text-[10px] text-muted-foreground">Sem preço</span>}
    </span>
  );

  const add = (p: CrmProduct) => setLines((ls) => ls.some((l) => l.key === p.key)
    ? ls.map((l) => (l.key === p.key ? { ...l, quantity: l.quantity + 1 } : l))
    : [...ls, { key: p.key, source: p.price_source ?? null, name: p.name, product: p.product ?? p.name, variation: p.variation ?? null, sku: p.sku, group: p.group, quantity: p.default_qty || 1, table_price: p.unit_price, discount_pct: 0, unit_price: p.unit_price, list_price: p.list_price }]);
  const patch = (key: string, v: Partial<Line>) => setLines((ls) => ls.map((l) => {
    if (l.key !== key) return l;
    const n = { ...l, ...v };
    return { ...n, unit_price: discountedPrice(n.table_price, n.discount_pct) };
  }));
  const addCustom = () => {
    const price = Number(custom.price.replace(",", "."));
    if (!custom.name.trim() || !(price >= 0) || custom.price === "") { toast.error("Informe o nome e o preço do item."); return; }
    setLines((ls) => [...ls, { key: `avulso:${crypto.randomUUID()}`, source: "Item avulso (valor digitado)", name: custom.name.trim(), product: custom.name.trim(), variation: null, sku: null, group: null, quantity: 1, table_price: price, discount_pct: 0, unit_price: price, list_price: price }]);
    setCustom({ name: "", price: "" });
  };

  const freightValue = money(Number(freight.replace(",", ".")) || 0);
  const itemsTotal = money(lines.reduce((a, l) => a + l.quantity * money(l.unit_price), 0));
  const psDiscount = numOrNull(activePs.discount_pct) ?? 0;
  const subtotal = money(itemsTotal - money(itemsTotal * psDiscount / 100));
  const listTotal = money(lines.reduce((a, l) => a + l.quantity * Math.max(l.list_price, l.table_price), 0));
  const total = money(subtotal + freightValue);

  const create = useMutation({
    mutationFn: async () => {
      const r = await crmCall<{ proposal: CrmProposal; seller: CrmSeller }>("proposal_save", {
        deal_id: dealId, proposal_id: proposalEdit?.id, expected_updated_at: proposalEdit?.updated_at, contract_entity: entity,
        items: lines.map((l) => ({ name: l.name, sku: l.sku, group: l.group, quantity: l.quantity, unit_price: money(l.unit_price), list_price: Math.max(l.list_price, money(l.table_price)) })),
        freight_value: freightValue, freight_type: freightType || null, payment_method: activePs.method || null,
        installments: numOrNull(activePs.installments), valid_until: validity || null, notes: notes || null,
        payment_terms: paymentTerms(),
        price_table_id: proposalEdit?.price_table_id ?? catalog.data?.table?.id ?? null, price_table_name: ([...new Set(lines.map((l) => l.source ?? "Valor digitado pelo vendedor"))].join(" · ").slice(0, 200)) || null,
        intro_text: intro || null, terms_text: termsText || null, template_name: appliedTemplate,
      });
      // Criação e edição retornam o link para revisão; o PDF continua sob demanda.
      const copied = r.proposal.link ? await navigator.clipboard.writeText(r.proposal.link).then(() => true, () => false) : false;
      return { ...r, copied };
    },
    onSuccess: (r) => {
      toast.success(`Proposta ${r.proposal.number} ${proposalEdit ? "atualizada" : "criada"}`, { description: r.copied ? "Link copiado: envie ao cliente pelo WhatsApp." : "Na aba Propostas, copie o link ou envie pelo WhatsApp." });
      refresh(dealId); setLines([]); setAppliedTemplate(null); onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const paymentTerms = () => ({
    ps: { method: activePs.method || null, entry_date: activePs.entry_date || null, entry_pct: numOrNull(activePs.entry_pct), discount_pct: numOrNull(activePs.discount_pct), installments: numOrNull(activePs.installments),
      first_term_days: numOrNull(activePs.first_term_days), interval_days: numOrNull(activePs.interval_days), due_day: numOrNull(activePs.due_day) },
    mrr: { method: activeMrr.method || null, first_date: activeMrr.first_date || null, due_day: numOrNull(activeMrr.due_day), comment: activeMrr.comment || null },
    carrier: carrier || null,
  });
  const saveTemplate = useMutation({
    mutationFn: () => crmCall("template_save", {
      id: editing?.id ?? null, name: tplName.trim(), description: tplDescription || null, is_active: tplActive,
      items: lines.map((l) => ({ key: l.key, name: l.name, product: l.product, variation: l.variation, sku: l.sku, group: l.group, quantity: l.quantity, discount_pct: l.discount_pct, list_price: money(l.table_price) })),
      payment_terms: paymentTerms(), freight_type: freightType || null, freight_value: freightValue, valid_days: numOrNull(validDays),
      intro_text: intro || null, terms_text: termsText || null, notes: notes || null,
    }),
    onSuccess: () => { toast.success("Template salvo"); templateEdit?.onSaved(); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const busy = create.isPending || saveTemplate.isPending;
  const termsInvalid = [activePs.entry_pct, activePs.discount_pct].some((v) => v !== "" && !(Number(v) >= 0 && Number(v) <= 100))
    || [activePs.due_day, activeMrr.due_day].some((v) => v !== "" && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 31))
    || (activePs.installments !== "" && !(Number.isInteger(Number(activePs.installments)) && Number(activePs.installments) >= 1 && Number(activePs.installments) <= 60))
    || [activePs.first_term_days, activePs.interval_days].some((v) => v !== "" && !(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 365));
  const linesInvalid = lines.some((l) => !(l.quantity > 0) || !(l.table_price >= 0) || !(l.discount_pct >= 0 && l.discount_pct <= 100));
  const invalid = isTemplate
    ? termsInvalid || linesInvalid || !tplName.trim() || (validDays !== "" && !(Number.isInteger(Number(validDays)) && Number(validDays) >= 1 && Number(validDays) <= 365))
    : termsInvalid || linesInvalid || lines.length === 0 || !party?.name;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="flex max-h-[92vh] max-w-6xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>{isTemplate ? (editing ? "Editar template de proposta" : "Novo template de proposta") : proposalEdit ? `Editar proposta ${proposalEdit.number}` : "Gerar proposta"}</DialogTitle>
          <DialogDescription>{proposalEdit ? "Ao salvar, o mesmo link mostrará a proposta atualizada para o cliente revisar. O histórico anterior será preservado." : catalog.data ? `${catalog.data.source}. Origem dos preços abaixo.` : "Carregando preços…"}</DialogDescription>
          {catalog.data?.sources && (
            <ul aria-label="Origem dos preços" className="flex flex-wrap gap-1.5 pt-1">
              {catalog.data.sources.map((x) => (
                <li key={x.label} className={cn("rounded-full border px-2 py-0.5 text-[11px]", x.label.startsWith("Sem preço") ? "text-muted-foreground" : "bg-muted/60")}>
                  {x.label} · <span className="font-semibold">{x.count}</span>
                </li>
              ))}
            </ul>
          )}
        </DialogHeader>
        <div className="grid min-h-0 flex-1 gap-0 overflow-y-auto md:grid-cols-[440px_1fr] md:overflow-hidden">
          <div className="flex min-h-0 flex-col border-b p-4 md:border-b-0 md:border-r">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input aria-label="Buscar produto" className="pl-8" placeholder="Buscar produto ou SKU" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="mt-3 max-h-64 min-h-0 flex-1 overflow-y-auto md:max-h-none">
              {catalog.isLoading && <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
              {catalog.isError && <p className="p-3 text-sm text-destructive">{(catalog.error as Error).message}</p>}
              {catalog.data && found.length === 0 && <p className="p-3 text-sm text-muted-foreground">Nenhum produto encontrado.</p>}
              {catalog.data && found.length > 0 && <p className="px-2 pb-1 text-xs text-muted-foreground">{found.length} {found.length === 1 ? "item" : "itens"} em {groups.length} {groups.length === 1 ? "categoria" : "categorias"}</p>}
              {groups.map((c) => {
                const isOpen = !!search.trim() || opened.has(c.name);
                return (
                  <section key={c.name} aria-label={c.name} className="mb-1">
                    <button type="button" onClick={() => toggle(c.name)} aria-expanded={isOpen}
                      className="sticky top-0 z-10 flex w-full items-center gap-1.5 border-b bg-muted px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wide">
                      <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 transition-transform", !isOpen && "-rotate-90")} />
                      <span className="min-w-0 flex-1 break-words">{c.name}</span>
                      <span className="shrink-0 font-normal normal-case text-muted-foreground">{c.count}</span>
                    </button>
                    {isOpen && (
                      <ul className="divide-y">
                        {c.products.map((g) => {
                          const single = g.items.length === 1 && !g.items[0].variation ? g.items[0] : null;
                          if (single) return (
                            <li key={single.key}>
                              <button type="button" onClick={() => add(single)} aria-label={`Adicionar ${single.name}`}
                                className="flex w-full items-start gap-2 px-2 py-1.5 text-left hover:bg-muted">
                                <span className="min-w-0 flex-1">
                                  <span className="block break-words text-xs font-medium leading-snug">{g.name}</span>
                                  {(single.sku || single.price_source) && (
                                    <span className="block text-[10px] leading-tight text-muted-foreground">
                                      {[single.sku ? `SKU ${single.sku}` : null, single.price_source ? `Preço: ${single.price_source}` : null].filter(Boolean).join(" · ")}
                                    </span>
                                  )}
                                </span>
                                {priceCell(single)}
                                <Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                              </button>
                            </li>
                          );
                          return (
                            <li key={g.name} className="py-1.5">
                              <p className="break-words px-2 text-xs font-medium leading-snug">{g.name}</p>
                              <p className="px-2 text-[10px] leading-tight text-muted-foreground">
                                {[`${g.items.length} ${g.items.length === 1 ? "variação" : "variações"}`, g.source ? `Preço: ${g.source}` : null].filter(Boolean).join(" · ")}
                              </p>
                              <ul aria-label={`Variações de ${g.name}`} className="ml-2 mt-1 border-l">
                                {g.items.map((p) => (
                                  <li key={p.key}>
                                    <button type="button" onClick={() => add(p)} aria-label={`Adicionar ${p.name}`}
                                      className="flex w-full items-center gap-2 py-1 pl-2 pr-2 text-left hover:bg-muted">
                                      <span className="min-w-0 flex-1">
                                        <span className="block break-words text-[11px] font-semibold leading-snug text-primary">{p.variation ?? "Único"}</span>
                                        {(p.sku || (g.source === undefined && p.price_source)) && (
                                          <span className="block text-[10px] leading-tight text-muted-foreground">
                                            {[p.sku ? `SKU ${p.sku}` : null, g.source === undefined && p.price_source ? `Preço: ${p.price_source}` : null].filter(Boolean).join(" · ")}
                                          </span>
                                        )}
                                      </span>
                                      {priceCell(p)}
                                      <Plus className="h-3.5 w-3.5 shrink-0 text-primary" />
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
            <div className="mt-3 border-t pt-3">
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">Item fora da tabela</p>
              <div className="flex gap-2">
                <Input aria-label="Nome do item avulso" placeholder="Nome" value={custom.name} onChange={(e) => setCustom((c) => ({ ...c, name: e.target.value }))} />
                <Input aria-label="Preço do item avulso" className="w-24" inputMode="decimal" placeholder="R$" value={custom.price} onChange={(e) => setCustom((c) => ({ ...c, price: e.target.value }))} />
                <Button type="button" size="icon" variant="outline" aria-label="Adicionar item avulso" onClick={addCustom}><Plus className="h-4 w-4" /></Button>
              </div>
            </div>
          </div>

          <div className="min-h-0 space-y-3 p-4 text-xs md:overflow-y-auto [&_button[role=combobox]]:h-8 [&_button[role=combobox]]:text-xs [&_input]:h-8 [&_input]:px-2 [&_input]:text-xs [&_label]:text-xs [&_legend]:text-xs [&_p]:text-xs [&_textarea]:min-h-[52px] [&_textarea]:text-xs">
            {isTemplate && (
              <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
                <div><Label htmlFor="crm-tpl-name">Nome do template</Label><Input id="crm-tpl-name" maxLength={200} value={tplName} onChange={(e) => setTplName(e.target.value)} /></div>
                <div><Label htmlFor="crm-tpl-desc">Descrição</Label><Input id="crm-tpl-desc" maxLength={500} placeholder="Quando usar este template" value={tplDescription} onChange={(e) => setTplDescription(e.target.value)} /></div>
                <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" className="h-4 w-4" checked={tplActive} onChange={(e) => setTplActive(e.target.checked)} /> Disponível para os vendedores</label>
                <p className="text-muted-foreground sm:col-span-2">Ao usar o template, o vendedor recebe os itens com o preço do catálogo do dia; o preço gravado aqui só vale se o item sair do catálogo.</p>
              </div>
            )}
            {!isTemplate && (templates.data?.templates.length ?? 0) > 0 && (
              <div className="rounded-lg border p-3">
                <Label htmlFor="crm-prop-template">Partir de um template</Label>
                <Select onValueChange={applyTemplate} disabled={!catalog.data}>
                  <SelectTrigger id="crm-prop-template"><LayoutTemplate className="mr-1 h-3.5 w-3.5 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate text-left"><SelectValue placeholder="Escolha um template (opcional)" /></span></SelectTrigger>
                  <SelectContent>{(templates.data?.templates ?? []).map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            {party && <div className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">Dados para o contrato</p>
                <RadioGroup value={entity} onValueChange={(v) => setEntity(v as ContractEntity)} className="flex gap-2" aria-label="Dados para o contrato">
                  {(["pf", "pj"] as const).map((v) => (
                    <Label key={v} htmlFor={`crm-prop-entity-${v}`} className={cn("flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm", entity === v && "border-primary bg-primary/5")}>
                      <RadioGroupItem id={`crm-prop-entity-${v}`} value={v} /> {ENTITY_LABEL[v]}
                    </Label>
                  ))}
                </RadioGroup>
              </div>
              <p className="mt-2 text-sm">{party.name ?? "Sem nome cadastrado"}{party.document ? ` · ${formatDocument(party.document)}` : ""}</p>
              {party.missing.length > 0 && (
                <p className="mt-1 flex items-center gap-1.5 text-xs text-destructive"><AlertTriangle className="h-3.5 w-3.5" /> Falta em Informações do Contato: {party.missing.join(", ")}.</p>
              )}
            </div>}

            {lines.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{isTemplate ? "Escolha os produtos na lista (opcional: o template pode ter só condições e textos)." : "Escolha os produtos na lista para montar a proposta."}</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Nome do produto</th><th className="px-2 py-2 text-left font-medium">Variação</th>
                      <th className="px-2 py-2 font-medium">Preço tabela</th><th className="px-2 py-2 font-medium">Quantidade</th>
                      <th className="px-2 py-2 font-medium">% Desconto</th><th className="px-3 py-2 text-right font-medium">Total</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.key} className="border-t align-top">
                        <td className="px-3 py-2">
                          <p className="leading-tight">{l.product}</p>
                        </td>
                        <td className="px-2 py-2 text-[11px]">{l.variation ? <span className="font-semibold text-primary">{l.variation}</span> : <span className="text-muted-foreground">—</span>}</td>
                        <td className="px-2 py-2"><Input aria-label={`Preço tabela de ${l.name}`} className={cn("w-24 text-right", !(l.table_price > 0) && "border-destructive")} title={l.source ? `Preço: ${l.source}` : "Sem preço — informe o preço de tabela"} type="number" min={0} step={0.01} value={l.table_price} onChange={(e) => patch(l.key, { table_price: Number(e.target.value) })} /></td>
                        <td className="px-2 py-2"><Input aria-label={`Quantidade de ${l.name}`} className="w-14 text-center" type="number" min={1} step={1} value={l.quantity} onChange={(e) => patch(l.key, { quantity: Number(e.target.value) })} /></td>
                        <td className="px-2 py-2">
                          <Input aria-label={`Desconto de ${l.name}`} className="w-16 text-center" type="number" min={0} max={100} step={0.5} value={l.discount_pct} onChange={(e) => patch(l.key, { discount_pct: Number(e.target.value) })} />
                          {l.discount_pct > 0 && l.discount_pct <= 100 && <p className="mt-0.5 text-center text-[10px] text-muted-foreground">{formatBRL(l.unit_price)} un.</p>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-medium">{formatBRL(l.quantity * money(l.unit_price))}</td>
                        <td className="pr-2"><button type="button" aria-label={`Remover ${l.name}`} className="rounded p-1 text-destructive hover:bg-destructive/10" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 className="h-3.5 w-3.5" /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <fieldset className="rounded-lg border p-3 sm:col-span-2">
                <legend className="px-1 text-sm font-semibold"><span className="inline-flex items-center gap-3"><Label htmlFor="crm-ps-enabled">Forma de pagamento de P&amp;S</Label><Switch id="crm-ps-enabled" checked={psEnabled} onCheckedChange={setPsEnabled} disabled={busy} /><span className="text-xs font-normal text-muted-foreground">{psEnabled ? "Ligado" : "Desligado"}</span></span></legend>
                {psEnabled && <div className="grid gap-3 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <Label htmlFor="crm-ps-method">Forma de pagamento</Label>
                    <Select value={ps.method || undefined} onValueChange={pickPs}>
                      <SelectTrigger id="crm-ps-method"><SelectValue placeholder="Selecione" /></SelectTrigger>
                      <SelectContent>{(catalog.data?.payment_methods_ps ?? []).map((m) => <SelectItem key={m.name} value={m.name}>{m.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div><Label htmlFor="crm-ps-entry-date">Data da entrada</Label><Input id="crm-ps-entry-date" type="date" value={ps.entry_date} onChange={(e) => setPs((v) => ({ ...v, entry_date: e.target.value }))} /></div>
                  <div><Label htmlFor="crm-ps-entry">Entrada (%)</Label><Input id="crm-ps-entry" type="number" min={0} max={100} step={0.5} value={ps.entry_pct} onChange={(e) => setPs((v) => ({ ...v, entry_pct: e.target.value }))} /></div>
                  <div><Label htmlFor="crm-ps-discount">Desconto (%)</Label><Input id="crm-ps-discount" type="number" min={0} max={100} step={0.5} value={ps.discount_pct} onChange={(e) => setPs((v) => ({ ...v, discount_pct: e.target.value }))} /></div>
                  <div><Label htmlFor="crm-ps-installments">Número de parcelas</Label><Input id="crm-ps-installments" type="number" min={1} max={60} value={ps.installments} onChange={(e) => setPs((v) => ({ ...v, installments: e.target.value }))} /></div>
                  <div><Label htmlFor="crm-ps-term">Prazo para a 1ª parcela (dias)</Label><Input id="crm-ps-term" type="number" min={0} max={365} value={ps.first_term_days} onChange={(e) => setPs((v) => ({ ...v, first_term_days: e.target.value }))} /></div>
                  <div><Label htmlFor="crm-ps-interval">Intervalo entre as parcelas (dias)</Label><Input id="crm-ps-interval" type="number" min={0} max={365} value={ps.interval_days} onChange={(e) => setPs((v) => ({ ...v, interval_days: e.target.value }))} /></div>
                  <div><Label htmlFor="crm-ps-due">Dia de vencimento</Label><Input id="crm-ps-due" type="number" min={1} max={31} value={ps.due_day} onChange={(e) => setPs((v) => ({ ...v, due_day: e.target.value }))} /></div>
                  <div className="flex items-end justify-end sm:col-span-3"><Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setPs({ ...EMPTY_PS })}>Limpar pagamento de P&amp;S</Button></div>
                </div>}
              </fieldset>
              <fieldset className="rounded-lg border p-3 sm:col-span-2">
                <legend className="px-1 text-sm font-semibold"><span className="inline-flex items-center gap-3"><Label htmlFor="crm-mrr-enabled">Forma de pagamento de MRR</Label><Switch id="crm-mrr-enabled" checked={mrrEnabled} onCheckedChange={setMrrEnabled} disabled={busy} /><span className="text-xs font-normal text-muted-foreground">{mrrEnabled ? "Ligado" : "Desligado"}</span></span></legend>
                {mrrEnabled && <div className="grid gap-3 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <Label htmlFor="crm-mrr-method">Forma de pagamento</Label>
                    <Select value={mrr.method || undefined} onValueChange={(v) => setMrr((m) => ({ ...m, method: v }))}>
                      <SelectTrigger id="crm-mrr-method"><SelectValue placeholder="Selecione" /></SelectTrigger>
                      <SelectContent>{(catalog.data?.payment_methods_mrr ?? []).map((m) => <SelectItem key={m.name} value={m.name}>{m.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div><Label htmlFor="crm-mrr-first">Data 1ª parcela</Label><Input id="crm-mrr-first" type="date" value={mrr.first_date} onChange={(e) => setMrr((m) => ({ ...m, first_date: e.target.value }))} /></div>
                  <div><Label htmlFor="crm-mrr-due">Dia de vencimento</Label><Input id="crm-mrr-due" type="number" min={1} max={31} value={mrr.due_day} onChange={(e) => setMrr((m) => ({ ...m, due_day: e.target.value }))} /></div>
                  <div className="sm:col-span-4"><Label htmlFor="crm-mrr-comment">Comentário da forma de pagamento MRR</Label><Textarea id="crm-mrr-comment" rows={2} maxLength={1000} value={mrr.comment} onChange={(e) => setMrr((m) => ({ ...m, comment: e.target.value }))} /></div>
                  <div className="flex justify-end sm:col-span-4"><Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setMrr({ ...EMPTY_MRR })}>Limpar pagamento de MRR</Button></div>
                </div>}
              </fieldset>
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between"><Label htmlFor="crm-prop-carrier">Transportadora</Label>{carrier && <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setCarrier("")}>Limpar transportadora</button>}</div>
                <Select value={carrier || undefined} onValueChange={setCarrier}>
                  <SelectTrigger id="crm-prop-carrier"><SelectValue placeholder="Selecione" /></SelectTrigger>
                  <SelectContent>{(catalog.data?.carriers ?? []).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="crm-prop-freight-type">Frete</Label>
                <Select value={freightType || undefined} onValueChange={setFreightType}>
                  <SelectTrigger id="crm-prop-freight-type"><SelectValue placeholder="Não informado" /></SelectTrigger>
                  <SelectContent>{FREIGHT_TYPES.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label htmlFor="crm-prop-freight">Valor do frete (R$)</Label><Input id="crm-prop-freight" inputMode="decimal" value={freight} onChange={(e) => setFreight(e.target.value)} /></div>
              {isTemplate
                ? <div><Label htmlFor="crm-tpl-valid">Validade da proposta (dias)</Label><Input id="crm-tpl-valid" type="number" min={1} max={365} value={validDays} onChange={(e) => setValidDays(e.target.value)} /></div>
                : <div><Label htmlFor="crm-prop-valid">Validade da proposta</Label><Input id="crm-prop-valid" type="date" value={validity} onChange={(e) => setValidUntil(e.target.value)} /></div>}
              <div className="sm:col-span-2"><Label htmlFor="crm-prop-intro">Texto de apresentação (sai no PDF, antes dos itens)</Label><Textarea id="crm-prop-intro" rows={3} maxLength={4000} value={intro} onChange={(e) => setIntro(e.target.value)} /></div>
              <div className="sm:col-span-2"><Label htmlFor="crm-prop-terms">Condições gerais (saem no fim do PDF)</Label><Textarea id="crm-prop-terms" rows={4} maxLength={6000} value={termsText} onChange={(e) => setTermsText(e.target.value)} /></div>
              <div className="sm:col-span-2"><Label htmlFor="crm-prop-notes">Observações</Label><Textarea id="crm-prop-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
            </div>
          </div>
        </div>
        <DialogFooter className="items-center border-t px-5 py-3 sm:justify-between">
          <div className="text-sm">
            {listTotal > subtotal && <span className="mr-3 text-muted-foreground">Desconto {formatBRL(listTotal - subtotal)}</span>}
            {freightValue > 0 && <span className="mr-3 text-muted-foreground">Frete {formatBRL(freightValue)}</span>}
            <span className="font-semibold">Total {formatBRL(total)}</span>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button>
            {isTemplate ? (
              <Button disabled={invalid || busy} onClick={() => saveTemplate.mutate()}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar template
              </Button>
            ) : (
              <Button disabled={invalid || busy} onClick={() => create.mutate()}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} {proposalEdit ? "Salvar alterações" : "Gerar proposta"}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STATUS_TONE: Record<ProposalStatus, string> = {
  emitida: "bg-muted text-muted-foreground", enviada: "bg-muted text-foreground", visualizada: "bg-secondary text-secondary-foreground",
  assinada: "bg-primary text-primary-foreground", alteracao_solicitada: "border border-primary text-primary", recusada: "bg-destructive/10 text-destructive", cancelada: "bg-muted text-muted-foreground line-through",
};
const CLIENT_PENDING: ProposalStatus[] = ["emitida", "enviada", "visualizada"];
const whatsappText = (p: CrmProposal, url: string) =>
  `Olá${p.party.contact_name || p.party.name ? `, ${(p.party.contact_name || p.party.name || "").split(" ")[0]}` : ""}! Segue a proposta ${p.number} da Smart Dent. Você pode ler e responder por aqui: ${url}`;

/** O que o cliente fez com a proposta: abriu, aceitou, pediu alteração ou recusou. */
function ProposalTracking({ p }: { p: CrmProposal }) {
  const opens = p.open_count ?? 0;
  return (
    <div className="mt-2 space-y-0.5 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs">
      <p>{opens > 0
        ? `Cliente abriu ${opens} ${opens === 1 ? "vez" : "vezes"} · primeira em ${formatDateTime(p.first_opened_at)}${opens > 1 && p.last_opened_at ? ` · última em ${formatDateTime(p.last_opened_at)}` : ""}`
        : p.sent_at ? `Enviada em ${formatDateTime(p.sent_at)} · o cliente ainda não abriu` : "O cliente ainda não abriu o link"}</p>
      {p.status === "assinada" && <p className="font-medium">Aceita por {p.accepted_name ?? "cliente"} em {formatDateTime(p.responded_at)}{p.accepted_ip ? ` · IP ${p.accepted_ip}` : ""}{p.accepted_text_hash ? ` · código ${p.accepted_text_hash.slice(0, 12)}…` : ""}</p>}
      {p.status === "alteracao_solicitada" && <p className="font-medium">Alteração pedida em {formatDateTime(p.responded_at)}: {p.response_note}</p>}
      {p.status === "recusada" && <p className="font-medium">Recusada em {formatDateTime(p.responded_at)}{p.response_note ? `: ${p.response_note}` : ""}</p>}
    </div>
  );
}

export function ProposalsTab({ d, onNew }: { d: CrmDealDetail; onNew: () => void }) {
  const refresh = useCrmRefresh();
  const [editingProposal, setEditingProposal] = useState<CrmProposal | null>(null);
  const dealId = d.deal.id;
  const isOpen = d.deal.status === "aberta";
  const phone = String(d.lead?.telefone_normalized ?? d.person?.telefone_normalized ?? "").replace(/\D/g, "");
  const openPdf = useMutation({
    mutationFn: async (p: CrmProposal) => {
      if (p.file_id && d.files.some((f) => f.id === p.file_id)) {
        const r = await crmCall<{ url: string }>("file_url", { file_id: p.file_id });
        window.open(r.url, "_blank", "noopener");
        return false;
      }
      openBlob(await attachPdf(dealId, p));
      return true;
    },
    onSuccess: (created) => { if (created) refresh(dealId); },
    onError: (e: Error) => toast.error(e.message),
  });
  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: ProposalStatus }) => crmCall("proposal_status", { proposal_id: v.id, status: v.status }),
    onSuccess: () => refresh(dealId), onError: (e: Error) => { toast.error(e.message); refresh(dealId); },
  });
  // Propostas anteriores ao link recebem o endereço na primeira vez.
  const linkOf = async (p: CrmProposal) => p.link ?? (await crmCall<{ url: string }>("proposal_link", { proposal_id: p.id })).url;
  const copy = useMutation({
    mutationFn: async (p: CrmProposal) => { const url = await linkOf(p); await navigator.clipboard.writeText(url); return !p.link; },
    onSuccess: (created) => { toast.success("Link da proposta copiado"); if (created) refresh(dealId); },
    onError: () => toast.error("Não foi possível copiar o link."),
  });
  const send = useMutation({
    mutationFn: async (p: CrmProposal) => {
      const win = window.open("", "_blank"); // aberta no clique, para o navegador não bloquear
      try {
        const url = await linkOf(p);
        const target = `https://wa.me/${phone}?text=${encodeURIComponent(whatsappText(p, url))}`;
        if (win) win.location.href = target; else window.open(target, "_blank", "noopener");
      } catch (e) { win?.close(); throw e; }
      if (p.status === "emitida") await crmCall("proposal_status", { proposal_id: p.id, status: "enviada" });
    },
    onSuccess: () => refresh(dealId), onError: (e: Error) => { toast.error(e.message); refresh(dealId); },
  });
  const preview = useMutation({
    mutationFn: async (p: CrmProposal) => {
      const win = window.open("", "_blank");
      try { const url = `${await linkOf(p)}?preview=1`; if (win) win.location.href = url; else window.open(url, "_blank", "noopener"); }
      catch (e) { win?.close(); throw e; }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (d.proposals.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-16 text-center">
        <div className="rounded-xl bg-muted p-3"><FileText className="h-5 w-5 text-muted-foreground" /></div>
        <p className="font-medium">Nenhuma proposta criada</p>
        <p className="max-w-xs text-sm text-muted-foreground">Monte a proposta e envie o link: o cliente abre, lê e aceita, pede alteração ou recusa. O PDF é gerado depois.</p>
        {isOpen && <Button className="mt-2" onClick={onNew}><Plus className="h-4 w-4" /> Gerar proposta</Button>}
      </div>
    );
  }
  return (
    <>
      {isOpen && <div className="mb-3 flex justify-end"><Button onClick={onNew}><Plus className="h-4 w-4" /> Gerar proposta</Button></div>}
      <ul className="space-y-2">
        {d.proposals.map((p) => {
          const pending = CLIENT_PENDING.includes(p.status);
          return (
            <li key={p.id} className="rounded-lg border bg-card p-3" aria-label={`Proposta ${p.number}`}>
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">Proposta {p.number} · {formatBRL(p.totals.total)}</p>
                  <p className="text-xs text-muted-foreground">
                    {[p.party.name, ENTITY_LABEL[p.contract_entity], p.created_by_name, formatDateTime(p.created_at), p.valid_until ? `válida até ${formatDay(p.valid_until)}` : null].filter(Boolean).join(" · ")}
                  </p>
                  {p.price_table_name && <p className="text-xs text-muted-foreground">Origem dos preços: {p.price_table_name}</p>}
                  {(() => { const t = paymentTermsLines(p); return (<>
                    {t.ps && <p className="text-xs text-muted-foreground">Pagamento P&amp;S: {t.ps}</p>}
                    {t.mrr && <p className="text-xs text-muted-foreground">Pagamento MRR: {t.mrr}</p>}
                    {t.carrier && <p className="text-xs text-muted-foreground">Transportadora: {t.carrier}</p>}
                  </>); })()}
                </div>
                <span className={cn("rounded px-2 py-1 text-xs font-semibold", STATUS_TONE[p.status])}>{PROPOSAL_STATUS_LABEL[p.status] ?? p.status}</span>
              </div>
              <p className="mt-2 truncate text-xs text-muted-foreground">{p.items.map((i) => `${i.quantity} × ${i.name}`).join(" · ")}</p>
              {p.status !== "cancelada" && <ProposalTracking p={p} />}
              <div className="mt-2 flex flex-wrap gap-2">
                {isOpen && canEditProposal(p.status) && <Button size="sm" variant="outline" onClick={() => setEditingProposal(p)}><Pencil className="h-3.5 w-3.5" /> Editar proposta</Button>}
                {pending && (
                  <>
                    <Button size="sm" disabled={!phone || send.isPending} title={phone ? undefined : "O contato não tem telefone cadastrado"} onClick={() => send.mutate(p)}><Send className="h-3.5 w-3.5" /> Enviar pelo WhatsApp</Button>
                    <Button size="sm" variant="outline" disabled={copy.isPending} onClick={() => copy.mutate(p)}><Copy className="h-3.5 w-3.5" /> Copiar link</Button>
                  </>
                )}
                {p.status !== "cancelada" && <Button size="sm" variant="outline" disabled={preview.isPending} onClick={() => preview.mutate(p)}><Eye className="h-3.5 w-3.5" /> Ver como o cliente</Button>}
                <Button size="sm" variant="outline" disabled={openPdf.isPending} onClick={() => openPdf.mutate(p)}>
                  {openPdf.isPending && openPdf.variables?.id === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />} {p.file_id ? "Abrir PDF" : "Gerar PDF"}
                </Button>
                {p.status !== "assinada" && p.status !== "cancelada" && (
                  <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: p.id, status: "cancelada" })}>Cancelar proposta</Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {editingProposal && <ProposalDialog key={editingProposal.id} d={d} open proposalEdit={editingProposal} onClose={() => setEditingProposal(null)} />}
    </>
  );
}
