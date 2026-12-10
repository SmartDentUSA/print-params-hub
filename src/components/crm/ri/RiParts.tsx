import { createContext, useContext, type ReactNode } from "react";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { RiLabels, RiRecord } from "@/lib/crm/revenueIntel";
import { cn } from "@/lib/utils";

/** O que toda visão precisa: rótulos do servidor, abrir os registros de um indicador e abrir uma reunião. */
export type RiContext = { labels: RiLabels; records: Map<string, RiRecord>; minSample: number; drill: (title: string, ids: string[]) => void; open: (id: string) => void; openDeal: (r: { deal_id: string | null; pipeline_id: number | null }) => void };
const Ctx = createContext<RiContext | null>(null);
export const RiProvider = Ctx.Provider;
export function useRi() { const c = useContext(Ctx); if (!c) throw new Error("useRi fora do RiProvider"); return c; }
export const label = (labels: RiLabels, group: string, key: string | null | undefined) => (key && labels[group]?.[key]) || key || "—";

export type Method = { calculo: string; populacao: string };
/** Como o número foi calculado e sobre quais reuniões. */
export function MethodInfo({ title, method }: { title: string; method: Method }) {
  return (
    <Popover>
      <PopoverTrigger asChild><button type="button" aria-label={`Como é calculado: ${title}`} className="rounded p-0.5 text-muted-foreground hover:text-foreground"><Info className="h-3.5 w-3.5" /></button></PopoverTrigger>
      <PopoverContent className="w-72 space-y-2 text-xs">
        <p><span className="font-semibold">Como é calculado: </span>{method.calculo}</p>
        <p><span className="font-semibold">Sobre quais reuniões: </span>{method.populacao}</p>
      </PopoverContent>
    </Popover>
  );
}

/** Bloco de uma visualização: título, a decisão que ela apoia, a metodologia e o acesso aos registros. */
export function Viz({ title, decision, method, ids, children, className }: { title: string; decision: string; method: Method; ids?: string[]; children: ReactNode; className?: string }) {
  const { drill } = useRi();
  return (
    <section aria-label={title} className={cn("rounded-xl border bg-card p-4", className)}>
      <header className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">{title}<MethodInfo title={title} method={method} /></h3>
          <p className="text-xs text-muted-foreground">{decision}</p>
        </div>
        {!!ids?.length && <button type="button" className="shrink-0 text-xs font-medium text-primary hover:underline" onClick={() => drill(title, ids)}>Ver {ids.length} {ids.length === 1 ? "reunião" : "reuniões"}</button>}
      </header>
      {children}
    </section>
  );
}

/** Número principal de uma visão; clicar abre as reuniões que o compõem. */
export function Figure({ title, value, sub, method, ids }: { title: string; value: string; sub: string; method: Method; ids?: string[] }) {
  const { drill } = useRi();
  return (
    <section aria-label={title} className="rounded-xl border bg-card p-4">
      <h3 className="flex items-center gap-1.5 text-xs text-muted-foreground">{title}<MethodInfo title={title} method={method} /></h3>
      <button type="button" disabled={!ids?.length} onClick={() => ids?.length && drill(title, ids)} className="mt-1 block text-left text-3xl font-bold tracking-tight tabular-nums enabled:hover:text-primary disabled:cursor-default">{value}</button>
      <p className="mt-1 text-xs text-muted-foreground">{sub}</p>
    </section>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
/** Aviso de amostra pequena: o número aparece, mas não vale como tendência nem ranking. */
export function SmallSample({ n, what = "reuniões comerciais analisadas" }: { n: number; what?: string }) {
  const { minSample } = useRi();
  if (n >= minSample) return null;
  return <p role="note" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900">Amostra insuficiente: {n} {what} (mínimo de {minSample}). Os números abaixo são indicativos e não permitem comparar nem concluir tendência.</p>;
}

export type BarItem = { key: string; label: string; value: number; right: string; ids?: string[]; hint?: string };
/** Barras horizontais comparáveis; cada barra abre as reuniões que a compõem. */
export function Bars({ items, title, max }: { items: BarItem[]; title: string; max?: number }) {
  const { drill } = useRi();
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <Empty>Sem registros neste recorte.</Empty>;
  return (
    <ul className="space-y-2.5">
      {items.map((i) => (
        <li key={i.key}>
          <button type="button" disabled={!i.ids?.length} onClick={() => i.ids?.length && drill(`${title}: ${i.label}`, i.ids)} className="group block w-full text-left disabled:cursor-default">
            <span className="flex items-baseline justify-between gap-2 text-sm"><span className="truncate group-enabled:group-hover:text-primary">{i.label}</span><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{i.right}</span></span>
            <span className="mt-1 block h-2 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(2, (i.value / top) * 100))}%` }} /></span>
            {i.hint && <span className="mt-0.5 block text-xs text-muted-foreground">{i.hint}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export type HeatCell = { text: string; strength: number | null; ids?: string[]; title?: string };
/** Mapa de calor: intensidade da cor = força do valor; célula vazia = sem evidência (não é zero). */
export function Heat({ caption, rows, cols, cell, corner }: { caption: string; rows: Array<{ key: string; label: string; sub?: string }>; cols: Array<{ key: string; label: string }>; cell: (row: string, col: string) => HeatCell | null; corner?: string }) {
  const { drill } = useRi();
  if (!rows.length || !cols.length) return <Empty>Sem registros neste recorte.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-1 text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead><tr><th className="text-left font-medium text-muted-foreground">{corner}</th>{cols.map((c) => <th key={c.key} scope="col" className="min-w-16 px-1 pb-1 align-bottom font-medium leading-tight text-muted-foreground">{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row" className="whitespace-nowrap pr-2 text-left font-medium">{r.label}{r.sub && <span className="block font-normal text-muted-foreground">{r.sub}</span>}</th>
              {cols.map((c) => {
                const x = cell(r.key, c.key);
                if (!x || x.strength == null) return <td key={c.key} title="Sem evidência" className="rounded-md bg-muted/40 py-2 text-center text-muted-foreground">—</td>;
                const dark = x.strength >= 0.55;
                return (
                  <td key={c.key} className="p-0">
                    <button type="button" title={x.title} disabled={!x.ids?.length} onClick={() => x.ids?.length && drill(`${r.label} × ${c.label}`, x.ids)}
                      className={cn("w-full rounded-md py-2 text-center font-semibold tabular-nums disabled:cursor-default", dark ? "text-primary-foreground" : "text-foreground")} style={{ backgroundColor: `hsl(var(--primary) / ${0.12 + x.strength * 0.78})` }}>{x.text}</button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Fala real de uma reunião; abre a reunião na transcrição. */
export function Quote({ text, who, id, client }: { text: string; who?: string; id: string; client?: string }) {
  const { open } = useRi();
  return (
    <button type="button" onClick={() => open(id)} className="block w-full rounded-md border-l-2 border-primary/50 bg-muted/40 px-3 py-2 text-left text-sm hover:bg-muted">
      <span className="block">“{text}”</span>
      {(who || client) && <span className="mt-0.5 block text-xs text-muted-foreground">{[who, client].filter(Boolean).join(" · ")}</span>}
    </button>
  );
}

export const rate = (g: number, p: number) => g + p ? `${Math.round((g / (g + p)) * 100)}%` : "—";
/** Conversão com denominador sempre visível. */
export const convText = (g: number, p: number) => g + p ? `${rate(g, p)} (${g} de ${g + p} fechados)` : "sem negócio fechado";
