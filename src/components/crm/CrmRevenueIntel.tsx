import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Loader2, Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { crmCall } from "@/lib/crm/api";
import { formatDate } from "@/lib/crm/format";
import type { RiOverview, RiRecord } from "@/lib/crm/revenueIntel";
import { cn } from "@/lib/utils";
import { RiAdmin } from "./ri/RiAdmin";
import { RiMeetingDialog } from "./ri/RiMeeting";
import { label, RiProvider, type RiContext } from "./ri/RiParts";
import { LearningView } from "./ri/RiLearning";
import { SdrView } from "./ri/RiSdr";
import { HomologView } from "./ri/RiHomolog";
import { BuyersView, CompetitionView, ExecutiveView, ObjectionsView, PortfolioView, SellersView } from "./ri/RiViews";

const VIEWS = [["executiva", "Visão executiva"], ["compradores", "Compradores"], ["vendedores", "Vendedores"], ["objecoes", "Objeções"], ["portfolio", "Portfólio"], ["concorrencia", "Concorrência"], ["sdr", "SDR Intelligence"], ["melhoria", "Melhoria contínua"], ["homologacao", "Homologação"]] as const;
/** Visões só do administrador: eficiência do SDR e aprovação das recomendações. */
const ADMIN_VIEWS: readonly string[] = ["sdr", "melhoria", "homologacao"];
const FILTER_KEYS = ["ri_from", "ri_to", "ri_seller", "ri_cat", "ri_prod", "ri_res", "ri_esp", "ri_uf", "ri_orig"] as const;

/** Revenue Intelligence dentro do CRM: seis visões gerenciais sobre as reuniões comerciais analisadas. Fichas, funis e histórico continuam nas telas do CRM. */
export function CrmRevenueIntel() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find(([k]) => k === params.get("crm_ri"))?.[0] ?? "executiva";
  const openId = params.get("crm_ri_meeting"), admin = params.get("crm_ri_admin") === "1";
  const set = (k: string, v: string | null) => setParams((prev) => { const n = new URLSearchParams(prev); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const f = { from: params.get("ri_from"), to: params.get("ri_to"), seller: params.get("ri_seller"), categoria: params.get("ri_cat"), produto: params.get("ri_prod"), resultado: params.get("ri_res"), especialidade: params.get("ri_esp"), uf: params.get("ri_uf"), origem: params.get("ri_orig") };
  const [prod, setProd] = useState(f.produto ?? "");
  const [drill, setDrill] = useState<{ title: string; ids: string[] } | null>(null);
  const hasFilter = FILTER_KEYS.some((k) => params.get(k));

  const overview = useQuery({ queryKey: ["crm-ri-overview", f.from, f.to, f.seller, f.categoria, f.produto, f.resultado, f.especialidade, f.uf, f.origem], placeholderData: keepPreviousData, queryFn: () => crmCall<RiOverview>("ri_overview", Object.fromEntries(Object.entries(f).filter(([, v]) => v))) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["crm-ri-overview"] }); qc.invalidateQueries({ queryKey: ["crm-ri-meeting"] }); };
  const d = overview.data;
  const openDeal = (r: { deal_id: string | null; pipeline_id: number | null }) => { if (r.deal_id) setParams(() => { const n = new URLSearchParams(); if (r.pipeline_id) n.set("crm_pipeline", String(r.pipeline_id)); n.set("crm_deal", r.deal_id!); return n; }); };
  const ctx = useMemo<RiContext | null>(() => d ? { labels: d.labels, records: new Map(d.registros.map((r) => [r.id, r])), minSample: d.min_amostra, drill: (title, ids) => setDrill({ title, ids: [...new Set(ids)] }), open: (id) => set("crm_ri_meeting", id), openDeal } : null, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  if (overview.isLoading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (overview.isError || !d || !ctx) {
    return (
      <div className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
        <p className="font-medium">Não foi possível abrir o Revenue Intelligence</p>
        <p className="mt-1 text-sm text-muted-foreground">{(overview.error as Error)?.message}</p>
        <Button variant="outline" className="mt-4" onClick={() => overview.refetch()}>Tentar novamente</Button>
      </div>
    );
  }
  const n = d.executiva.apresentacoes.n;
  const views = VIEWS.filter(([k]) => d.me.is_admin || !ADMIN_VIEWS.includes(k));
  const shown = views.some(([k]) => k === view) ? view : "executiva";
  const pick = (k: string, all: string, opts: string[] | undefined, value: string | null, w: string) => !!opts?.length && <Select value={value ?? "all"} onValueChange={(v) => set(k, v === "all" ? null : v)}><SelectTrigger aria-label={all} className={w}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{all}</SelectItem>{opts.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent></Select>;

  return (
    <RiProvider value={ctx}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Revenue Intelligence</h1>
            <p className="text-sm text-muted-foreground">{n} {n === 1 ? "apresentação comercial analisada" : "apresentações comerciais analisadas"}{hasFilter ? " neste recorte" : ""}{!d.me.is_admin && " · você vê apenas as suas reuniões"}</p>
          </div>
          {d.me.is_admin && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => set("crm_ri_admin", "1")}><Settings2 className="h-4 w-4" /> Importação e processamento{d.processamento.pendentes ? ` (${d.processamento.pendentes})` : ""}</Button>}
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtros">
          <Input type="date" aria-label="De" className="w-40" value={f.from ?? ""} onChange={(e) => set("ri_from", e.target.value || null)} />
          <Input type="date" aria-label="Até" className="w-40" value={f.to ?? ""} onChange={(e) => set("ri_to", e.target.value || null)} />
          {d.me.is_admin && <Select value={f.seller ?? "all"} onValueChange={(v) => set("ri_seller", v === "all" ? null : v)}><SelectTrigger aria-label="Vendedor" className="w-48"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todos os vendedores</SelectItem>{d.sellers.map((s) => <SelectItem key={s.id} value={s.id}>{s.nome}</SelectItem>)}</SelectContent></Select>}
          <Select value={f.categoria ?? "all"} onValueChange={(v) => set("ri_cat", v === "all" ? null : v)}><SelectTrigger aria-label="Categoria" className="w-44"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todas as categorias</SelectItem>{d.categorias.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select>
          <Select value={f.resultado ?? "all"} onValueChange={(v) => set("ri_res", v === "all" ? null : v)}><SelectTrigger aria-label="Resultado comercial" className="w-48"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Todos os resultados</SelectItem>{Object.entries(d.labels.resultado).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select>
          {pick("ri_esp", "Todas as especialidades", d.filtros?.especialidades, f.especialidade, "w-48")}
          {pick("ri_uf", "Todos os estados", d.filtros?.ufs, f.uf, "w-40")}
          {pick("ri_orig", "Todas as origens", d.filtros?.origens, f.origem, "w-52")}
          <Input aria-label="Produto de interesse" placeholder="Produto de interesse" className="w-48" value={prod} onChange={(e) => setProd(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") set("ri_prod", prod.trim() || null); }} onBlur={() => set("ri_prod", prod.trim() || null)} />
          {hasFilter && <Button variant="ghost" size="sm" onClick={() => { setProd(""); setParams((prev) => { const x = new URLSearchParams(prev); FILTER_KEYS.forEach((k) => x.delete(k)); return x; }, { replace: true }); }}><X className="h-4 w-4" /> Limpar filtros</Button>}
          {overview.isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        </div>

        <div role="tablist" aria-label="Visões do Revenue Intelligence" className="flex flex-wrap gap-1 rounded-lg border bg-muted/40 p-1">
          {views.map(([id, text]) => <button key={id} type="button" role="tab" aria-selected={shown === id} onClick={() => set("crm_ri", id === "executiva" ? null : id)} className={cn("rounded-md px-3 py-1.5 text-sm font-medium", shown === id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{text}</button>)}
        </div>

        {shown === "sdr" ? <SdrView /> : shown === "melhoria" ? <LearningView /> : shown === "homologacao" ? <HomologView onOpen={(id) => set("crm_ri_meeting", id)} /> : n === 0 && !hasFilter ? (
          <div className="rounded-xl border bg-card p-8 text-center">
            <p className="font-medium">Nenhuma apresentação comercial analisada pelo motor atual</p>
            <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">{d.me.is_admin ? `Há ${d.processamento.pendentes} reuniões completas aguardando análise. Abra “Importação e processamento”, analise as primeiras e aprove os resultados para liberar o restante.` : "Quando as suas apresentações forem analisadas, os resultados aparecem aqui."}</p>
            {d.me.is_admin && <Button className="mt-4" onClick={() => set("crm_ri_admin", "1")}>Abrir importação e processamento</Button>}
          </div>
        ) : shown === "executiva" ? <ExecutiveView d={d} /> : shown === "compradores" ? <BuyersView d={d} /> : shown === "vendedores" ? <SellersView d={d} /> : shown === "objecoes" ? <ObjectionsView d={d} /> : shown === "portfolio" ? <PortfolioView d={d} /> : <CompetitionView d={d} />}

        {drill && <DrillDialog title={drill.title} rows={drill.ids.map((id) => ctx.records.get(id)).filter((r): r is RiRecord => !!r)} labels={d.labels} onClose={() => setDrill(null)} onOpen={(id) => { setDrill(null); set("crm_ri_meeting", id); }} onDeal={openDeal} />}
        {admin && d.me.is_admin && <RiAdmin d={d} onClose={() => set("crm_ri_admin", null)} onChanged={refresh} onOpen={(id) => set("crm_ri_meeting", id)} />}
        {openId && <RiMeetingDialog id={openId} isAdmin={d.me.is_admin} onClose={() => set("crm_ri_meeting", null)} onChanged={refresh} onOpenDeal={openDeal} />}
      </div>
    </RiProvider>
  );
}

/** Reuniões que compõem um indicador, com acesso às evidências e ao negócio no CRM. */
function DrillDialog({ title, rows, labels, onClose, onOpen, onDeal }: { title: string; rows: RiRecord[]; labels: RiOverview["labels"]; onClose: () => void; onOpen: (id: string) => void; onDeal: (r: RiRecord) => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-4xl overflow-y-auto">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{rows.length} {rows.length === 1 ? "reunião compõe" : "reuniões compõem"} este número.</DialogDescription></DialogHeader>
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 font-medium">Reunião</th><th className="py-2 font-medium">Cliente · vendedor</th><th className="py-2 font-medium">Qualificação</th><th className="py-2 font-medium">Resultado</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="border-b last:border-0 align-top">
              <td className="py-2 pr-2"><span className="font-medium">{label(labels, "tipo", r.tipo)}</span><span className="block text-xs text-muted-foreground">{r.happened_at ? formatDate(r.happened_at) : "sem data"}</span></td>
              <td className="py-2 pr-2">{r.cliente ?? "—"}<span className="block text-xs text-muted-foreground">{r.vendedor ?? "—"}</span></td>
              <td className="py-2 pr-2">{label(labels, "classificacao", r.classificacao)}{r.cobertura != null && <span className="block text-xs text-muted-foreground">{r.cobertura}% conhecido</span>}</td>
              <td className="py-2 pr-2">{label(labels, "resultado", r.outcome)}</td>
              <td className="py-2"><div className="flex justify-end gap-1"><Button variant="outline" size="sm" onClick={() => onOpen(r.id)}>Evidências</Button>{r.deal_id && <Button variant="ghost" size="sm" onClick={() => onDeal(r)}>Negócio <ArrowUpRight className="h-3.5 w-3.5" /></Button>}</div></td>
            </tr>
          ))}</tbody>
        </table>
      </DialogContent>
    </Dialog>
  );
}

export default CrmRevenueIntel;
