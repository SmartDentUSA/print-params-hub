import { useEffect, useState } from "react";
import { Filter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AREA_ATUACAO_OPTIONS, ESPECIALIDADE_OPTIONS } from "@/lib/dentalTaxonomy";

export type ContactFilters = { origin: string; product: string; area: string; specialty: string; scanner: string; printer: string; training: string; nps: string };
export const EMPTY_FILTERS: ContactFilters = { origin: "", product: "", area: "", specialty: "", scanner: "", printer: "", training: "", nps: "" };
/** Filtros adicionais do funil CS Onboarding. */
export const CS_FILTERS = [
  { key: "scanner", label: "Scanner", options: [["yes", "Com scanner declarado"], ["no", "Sem scanner declarado"]] },
  { key: "printer", label: "Impressora", options: [["yes", "Com impressora declarada"], ["no", "Sem impressora declarada"]] },
  { key: "training", label: "Treinamento", options: [["agendado", "Agendado"], ["finalizado", "Finalizado"], ["none", "Sem treinamento"]] },
  { key: "nps", label: "NPS", options: [["answered", "Respondido"], ["pending", "Não respondido"]] },
] as const;
export function CrmBoardFilters({ filters, onApply, cs = false }: { filters: ContactFilters; onApply: (filters: ContactFilters) => void; cs?: boolean }) {
  const [draft, setDraft] = useState(filters);
  useEffect(() => setDraft(filters), [filters.origin, filters.product, filters.area, filters.specialty, filters.scanner, filters.printer, filters.training, filters.nps]);
  const fields = [{ key: "origin", label: "Origem dos leads" }, { key: "product", label: "Produto de interesse" }, { key: "area", label: "Área de atuação" }, { key: "specialty", label: "Especialidade" }] as const;
  return <form aria-label="Filtros do contato" className="crm-filter-surface flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); onApply(draft); }}>
    {fields.map(({ key, label }) => <label key={key} className="min-w-[160px] flex-1 space-y-1 text-xs text-muted-foreground">
      <span>{label}</span>
      <Input className="h-9" aria-label={label} placeholder="Todos" maxLength={120} value={draft[key]} list={key === "area" || key === "specialty" ? `crm-filter-${key}` : undefined} onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))} />
    </label>)}
    {cs && CS_FILTERS.map(({ key, label, options }) => <label key={key} className="min-w-[160px] flex-1 space-y-1 text-xs text-muted-foreground">
      <span>{label}</span>
      <select aria-label={label} className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={draft[key]} onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))}>
        <option value="">Todos</option>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>)}
    <datalist id="crm-filter-area">{AREA_ATUACAO_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist>
    <datalist id="crm-filter-specialty">{ESPECIALIDADE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist>
    <Button type="submit" variant="outline" className="h-9"><Filter className="h-4 w-4" />Aplicar filtros</Button>
    <Button type="button" variant="ghost" size="icon" className="h-9 w-9" title="Limpar filtros do contato" aria-label="Limpar filtros do contato" disabled={!Object.values(draft).some(Boolean)} onClick={() => { setDraft(EMPTY_FILTERS); onApply(EMPTY_FILTERS); }}><X className="h-4 w-4" /></Button>
  </form>;
}