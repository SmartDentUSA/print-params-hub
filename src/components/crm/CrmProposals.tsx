import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, ExternalLink, FileText, Loader2, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import {
  CRM_FILES_BUCKET, crmCall, ENTITY_LABEL, paymentTermsLines, PROPOSAL_STATUS_LABEL, type ContractEntity, type CrmDealDetail, type CrmFile,
  type CrmProduct, type CrmProposal, type CrmProposalCatalog, type CrmSeller, type ProposalStatus,
} from "@/lib/crm/api";
import { discountedPrice, formatBRL, formatDateTime, formatDay, formatDocument } from "@/lib/crm/format";
import { buildProposalPdf, proposalFileName } from "@/lib/crm/proposalPdf";
import { cn } from "@/lib/utils";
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

export function ProposalDialog({ d, open, onClose }: { d: CrmDealDetail; open: boolean; onClose: () => void }) {
  const refresh = useCrmRefresh();
  const dealId = d.deal.id;
  const catalog = useQuery({ queryKey: ["crm-proposal-catalog", dealId], enabled: open, staleTime: 5 * 60_000, queryFn: () => crmCall<CrmProposalCatalog>("proposal_catalog", { deal_id: dealId }) });
  const [entity, setEntity] = useState<ContractEntity>(d.deal.contract_entity);
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [freight, setFreight] = useState("");
  const [freightType, setFreightType] = useState("");
  const [ps, setPs] = useState({ ...EMPTY_PS });
  const [mrr, setMrr] = useState({ ...EMPTY_MRR });
  const [carrier, setCarrier] = useState("");
  const pickPs = (name: string) => {
    // Formas com condição padrão no cadastro (ex.: Mensalidade Recorrente) já trazem parcelas e prazos.
    const m = catalog.data?.payment_methods_ps?.find((x) => x.name === name);
    setPs((v) => ({ ...v, method: name, installments: m?.installments ? String(m.installments) : v.installments,
      first_term_days: m?.first_term_days != null ? String(m.first_term_days) : v.first_term_days, interval_days: m?.interval_days != null ? String(m.interval_days) : v.interval_days }));
  };
  const [validUntil, setValidUntil] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [custom, setCustom] = useState({ name: "", price: "" });
  const party = d.contract[entity];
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
  const psDiscount = numOrNull(ps.discount_pct) ?? 0;
  const subtotal = money(itemsTotal - money(itemsTotal * psDiscount / 100));
  const listTotal = money(lines.reduce((a, l) => a + l.quantity * Math.max(l.list_price, l.table_price), 0));
  const total = money(subtotal + freightValue);

  const create = useMutation({
    mutationFn: async () => {
      const r = await crmCall<{ proposal: CrmProposal; seller: CrmSeller }>("proposal_save", {
        deal_id: dealId, contract_entity: entity,
        items: lines.map((l) => ({ name: l.name, sku: l.sku, group: l.group, quantity: l.quantity, unit_price: money(l.unit_price), list_price: Math.max(l.list_price, money(l.table_price)) })),
        freight_value: freightValue, freight_type: freightType || null, payment_method: ps.method || null,
        installments: numOrNull(ps.installments), valid_until: validity || null, notes: notes || null,
        payment_terms: {
          ps: { method: ps.method || null, entry_date: ps.entry_date || null, entry_pct: numOrNull(ps.entry_pct), discount_pct: numOrNull(ps.discount_pct), installments: numOrNull(ps.installments),
            first_term_days: numOrNull(ps.first_term_days), interval_days: numOrNull(ps.interval_days), due_day: numOrNull(ps.due_day) },
          mrr: { method: mrr.method || null, first_date: mrr.first_date || null, due_day: numOrNull(mrr.due_day), comment: mrr.comment || null },
          carrier: carrier || null,
        },
        price_table_id: catalog.data?.table?.id ?? null, price_table_name: ([...new Set(lines.map((l) => l.source ?? "Valor digitado pelo vendedor"))].join(" · ").slice(0, 200)) || null,
      });
      try { openBlob(await attachPdf(dealId, r.proposal, r.seller)); return { ...r, pdf: true }; }
      catch { return { ...r, pdf: false }; }
    },
    onSuccess: (r) => {
      if (r.pdf) toast.success(`Proposta ${r.proposal.number} gerada e guardada em Arquivos`);
      else toast.warning(`Proposta ${r.proposal.number} salva, mas o PDF não foi gerado. Gere de novo na aba Propostas.`);
      refresh(dealId); setLines([]); onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const termsInvalid = [ps.entry_pct, ps.discount_pct].some((v) => v !== "" && !(Number(v) >= 0 && Number(v) <= 100))
    || [ps.due_day, mrr.due_day].some((v) => v !== "" && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 31))
    || (ps.installments !== "" && !(Number.isInteger(Number(ps.installments)) && Number(ps.installments) >= 1 && Number(ps.installments) <= 60))
    || [ps.first_term_days, ps.interval_days].some((v) => v !== "" && !(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 365));
  const invalid = termsInvalid || lines.length === 0 || lines.some((l) => !(l.quantity > 0) || !(l.table_price >= 0) || !(l.discount_pct >= 0 && l.discount_pct <= 100)) || !party.name;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !create.isPending && onClose()}>
      <DialogContent className="flex max-h-[92vh] max-w-6xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>Gerar proposta</DialogTitle>
          <DialogDescription>{catalog.data ? `${catalog.data.source}. Origem dos preços abaixo.` : "Carregando preços…"}</DialogDescription>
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
            <div className="rounded-lg border p-3">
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
            </div>

            {lines.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Escolha os produtos na lista para montar a proposta.</p>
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
                <legend className="px-1 text-sm font-semibold">Forma de pagamento de P&amp;S</legend>
                <div className="grid gap-3 sm:grid-cols-4">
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
                </div>
              </fieldset>
              <fieldset className="rounded-lg border p-3 sm:col-span-2">
                <legend className="px-1 text-sm font-semibold">Forma de pagamento de MRR</legend>
                <div className="grid gap-3 sm:grid-cols-4">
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
                </div>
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
              <div><Label htmlFor="crm-prop-valid">Validade da proposta</Label><Input id="crm-prop-valid" type="date" value={validity} onChange={(e) => setValidUntil(e.target.value)} /></div>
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
            <Button variant="outline" disabled={create.isPending} onClick={onClose}>Cancelar</Button>
            <Button disabled={invalid || create.isPending} onClick={() => create.mutate()}>
              {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} Gerar proposta
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ProposalsTab({ d, onNew }: { d: CrmDealDetail; onNew: () => void }) {
  const refresh = useCrmRefresh();
  const dealId = d.deal.id;
  const isOpen = d.deal.status === "aberta";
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
    onSuccess: () => refresh(dealId), onError: (e: Error) => toast.error(e.message),
  });

  if (d.proposals.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-16 text-center">
        <div className="rounded-xl bg-muted p-3"><FileText className="h-5 w-5 text-muted-foreground" /></div>
        <p className="font-medium">Nenhuma proposta gerada</p>
        <p className="max-w-xs text-sm text-muted-foreground">Monte a proposta com os produtos e as condições; o PDF fica guardado em Arquivos.</p>
        {isOpen && <Button className="mt-2" onClick={onNew}><Plus className="h-4 w-4" /> Gerar proposta</Button>}
      </div>
    );
  }
  return (
    <>
      {isOpen && <div className="mb-3 flex justify-end"><Button onClick={onNew}><Plus className="h-4 w-4" /> Gerar proposta</Button></div>}
      <ul className="space-y-2">
        {d.proposals.map((p) => (
          <li key={p.id} className="rounded-lg border bg-card p-3">
            <div className="flex flex-wrap items-center gap-3">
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
              {p.status === "assinada" ? (
                <span className="rounded bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800">{PROPOSAL_STATUS_LABEL.assinada}</span>
              ) : (
                <Select value={p.status} disabled={setStatus.isPending} onValueChange={(v) => setStatus.mutate({ id: p.id, status: v as ProposalStatus })}>
                  <SelectTrigger aria-label={`Situação da proposta ${p.number}`} className="h-8 w-[170px] text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>{(["emitida", "enviada", "cancelada"] as const).map((s) => <SelectItem key={s} value={s}>{PROPOSAL_STATUS_LABEL[s]}</SelectItem>)}</SelectContent>
                </Select>
              )}
              <Button size="sm" variant="outline" disabled={openPdf.isPending} onClick={() => openPdf.mutate(p)}>
                {openPdf.isPending && openPdf.variables?.id === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />} Abrir PDF
              </Button>
            </div>
            <p className="mt-2 truncate text-xs text-muted-foreground">{p.items.map((i) => `${i.quantity} × ${i.name}`).join(" · ")}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
