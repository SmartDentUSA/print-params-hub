import { useEffect, useState } from "react";
import { Filter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AREA_ATUACAO_OPTIONS, ESPECIALIDADE_OPTIONS } from "@/lib/dentalTaxonomy";

export type ContactFilters = { origin: string; product: string; area: string; specialty: string };
export function CrmBoardFilters({ filters, onApply }: { filters: ContactFilters; onApply: (filters: ContactFilters) => void }) {
  const [draft, setDraft] = useState(filters);
  useEffect(() => setDraft(filters), [filters.origin, filters.product, filters.area, filters.specialty]);
  const fields = [{ key: "origin", label: "Origem dos leads" }, { key: "product", label: "Produto de interesse" }, { key: "area", label: "Área de atuação" }, { key: "specialty", label: "Especialidade" }] as const;
  return <form aria-label="Filtros do contato" className="crm-filter-surface flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); onApply(draft); }}>
    {fields.map(({ key, label }) => <label key={key} className="min-w-[160px] flex-1 space-y-1 text-xs text-muted-foreground">
      <span>{label}</span>
      <Input className="h-9" aria-label={label} placeholder="Todos" maxLength={120} value={draft[key]} list={key === "area" || key === "specialty" ? `crm-filter-${key}` : undefined} onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))} />
    </label>)}
    <datalist id="crm-filter-area">{AREA_ATUACAO_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist>
    <datalist id="crm-filter-specialty">{ESPECIALIDADE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist>
    <Button type="submit" variant="outline" className="h-9"><Filter className="h-4 w-4" />Aplicar filtros</Button>
    <Button type="button" variant="ghost" size="icon" className="h-9 w-9" title="Limpar filtros do contato" aria-label="Limpar filtros do contato" disabled={!Object.values(draft).some(Boolean)} onClick={() => { const empty = { origin: "", product: "", area: "", specialty: "" }; setDraft(empty); onApply(empty); }}><X className="h-4 w-4" /></Button>
  </form>;
}