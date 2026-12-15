import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ccDatePrecision, type CcPrecision } from "@/lib/clinicalCases";

const LABELS: Record<CcPrecision, string> = { dia: "Dia", mes: "Mês/ano", ano: "Só ano" };

/** Data clínica com precisão declarada: o profissional informa o que sabe e nada é completado. */
export function PartialDateInput({ label, value, onChange, required }: { label: string; value?: string | null; onChange: (v: string | null) => void; required?: boolean }) {
  const [precision, setPrecision] = useState<CcPrecision>(ccDatePrecision(value) ?? "dia");
  const id = `pd-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">{label}{required && <span className="text-destructive"> *</span>}</Label>
      <div className="flex gap-1.5">
        {precision === "ano" ? (
          <Input id={id} type="number" inputMode="numeric" min={1950} max={2100} placeholder="AAAA" value={value ?? ""} onChange={(e) => onChange(e.target.value ? e.target.value.slice(0, 4) : null)} />
        ) : (
          <Input id={id} type={precision === "dia" ? "date" : "month"} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} />
        )}
        <select
          aria-label={`Precisão de ${label}`}
          className="h-10 shrink-0 rounded-md border border-input bg-background px-2 text-xs"
          value={precision}
          onChange={(e) => { setPrecision(e.target.value as CcPrecision); onChange(null); }}
        >
          {(Object.keys(LABELS) as CcPrecision[]).map((p) => <option key={p} value={p}>{LABELS[p]}</option>)}
        </select>
      </div>
    </div>
  );
}
