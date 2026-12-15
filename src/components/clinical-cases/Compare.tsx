import { useState } from "react";
import { Button } from "@/components/ui/button";

export interface CompareOption { id: string; label: string; url: string }

/** Compara dois momentos documentados do mesmo caso, lado a lado ou com cortina deslizante. As imagens não são alteradas. */
export function Compare({ options, defaultA, defaultB }: { options: CompareOption[]; defaultA?: string; defaultB?: string }) {
  const [a, setA] = useState(defaultA ?? options[0]?.id);
  const [b, setB] = useState(defaultB ?? options[options.length - 1]?.id);
  const [slider, setSlider] = useState(false);
  const [pos, setPos] = useState(50);
  const A = options.find((o) => o.id === a), B = options.find((o) => o.id === b);
  if (options.length < 2) return <p className="text-xs text-muted-foreground">A comparação fica disponível quando houver ao menos duas imagens em momentos diferentes.</p>;
  const pick = (value: string | undefined, set: (v: string) => void, label: string) => (
    <select aria-label={label} className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs" value={value} onChange={(e) => set(e.target.value)}>
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">{pick(a, setA, "Primeiro momento")}{pick(b, setB, "Segundo momento")}</div>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant={slider ? "outline" : "default"} onClick={() => setSlider(false)}>Lado a lado</Button>
        <Button type="button" size="sm" variant={slider ? "default" : "outline"} onClick={() => setSlider(true)}>Slider</Button>
      </div>
      {A && B && !slider && (
        <div className="grid grid-cols-2 gap-2">
          {[A, B].map((o, i) => <figure key={`${o.id}-${i}`} className="overflow-hidden rounded-lg border bg-muted"><img src={o.url} alt={o.label} className="aspect-[4/3] w-full object-contain" /><figcaption className="px-2 py-1 text-center text-[11px] text-muted-foreground">{o.label}</figcaption></figure>)}
        </div>
      )}
      {A && B && slider && (
        <div className="space-y-2">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg border bg-muted">
            <img src={B.url} alt={B.label} className="absolute inset-0 h-full w-full object-contain" />
            <img src={A.url} alt={A.label} className="absolute inset-0 h-full w-full object-contain" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} />
            <div className="absolute inset-y-0 w-0.5 bg-primary" style={{ left: `${pos}%` }} />
          </div>
          <input type="range" min={0} max={100} value={pos} onChange={(e) => setPos(+e.target.value)} className="w-full" aria-label="Posição da comparação" />
        </div>
      )}
    </div>
  );
}
