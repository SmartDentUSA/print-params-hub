import { useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BookOpenCheck, BrainCircuit, CheckCircle2, FileUp, Flame, Link2, ListChecks, Loader2, MessageSquareWarning, Search, ShoppingBag, Sparkles, Square, Target, UserRound, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { crmCall } from "@/lib/crm/api";
import { formatDate, localInputToIso } from "@/lib/crm/format";
import {
  cleanTranscriptFile, RI_CHANNEL, RI_CRITERIA, RI_LINK, RI_OBJECTION, RI_SOURCE, RI_STATUS, RI_TEMP, RI_TREATED,
  type RiLeadHit, type RiMeeting, type RiMeetingFull, type RiOverview,
} from "@/lib/crm/revenueIntel";
import { cn } from "@/lib/utils";
import { Kpi } from "./CrmDashboard";

const tone = (n: number | null | undefined) => n == null ? "text-muted-foreground" : n >= 70 ? "text-emerald-700" : n >= 45 ? "text-amber-700" : "text-destructive";
const TEMP_STYLE: Record<string, string> = { quente: "bg-destructive/10 text-destructive", morno: "bg-amber-500/15 text-amber-800", frio: "bg-sky-500/15 text-sky-800" };

function Panel({ title, hint, icon: Icon, children, className }: { title: string; hint?: string; icon: typeof Users; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("rounded-xl border bg-card p-4", className)}>
      <header className="mb-3 flex items-start gap-2">
        <span className="rounded-md border p-1.5 text-primary"><Icon className="h-3.5 w-3.5" /></span>
        <div><h3 className="text-sm font-semibold">{title}</h3>{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>
      </header>
      {children}
    </section>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="py-4 text-center text-sm text-muted-foreground">{children}</p>;
function Bar({ value, label, right }: { value: number; label: string; right?: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm"><span className="truncate">{label}</span><span className="shrink-0 tabular-nums text-muted-foreground">{right ?? value}</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></div>
    </div>
  );
}
const Chips = ({ items }: { items: string[] }) => items.length ? <ul className="flex flex-wrap gap-1.5">{items.map((x, i) => <li key={i} className="rounded-md border bg-muted/40 px-2 py-0.5 text-xs">{x}</li>)}</ul> : <p className="text-xs text-muted-foreground">Nada registrado.</p>;
const Bullets = ({ items }: { items: string[] }) => items.length ? <ul className="list-disc space-y-1 pl-4 text-sm">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-xs text-muted-foreground">Nada registrado.</p>;

/** Revenue Intelligence dentro do CRM: transcrições das apresentações, vínculo com lead/negócio/vendedor, análise por IA e painel consolidado. */
export function CrmRevenueIntel() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = params.get("crm_ri") === "reunioes" ? "reunioes" : "painel";
  const openId = params.get("crm_ri_meeting");
  const setParam = (k: string, v: string | null) => setParams((prev) => { const n = new URLSearchParams(prev); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const [status, setStatus] = useState("todas");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [importing, setImporting] = useState(false);
  const [linking, setLinking] = useState<RiMeeting | null>(null);
  const [queue, setQueue] = useState<{ done: number; total: number } | null>(null);
  const stop = useRef(false);

  const overview = useQuery({ queryKey: ["crm-ri-overview"], queryFn: () => crmCall<RiOverview>("ri_overview") });
  const list = useQuery({
    queryKey: ["crm-ri-list", status, search, page], enabled: view === "reunioes", placeholderData: keepPreviousData,
    queryFn: () => crmCall<{ meetings: RiMeeting[]; total: number; page_size: number }>("ri_list", { status, q: search || null, page }),
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["crm-ri-overview"] }); qc.invalidateQueries({ queryKey: ["crm-ri-list"] }); qc.invalidateQueries({ queryKey: ["crm-ri-meeting"] }); };
  const analyze = useMutation({
    mutationFn: (id: string) => crmCall<{ meeting: RiMeeting; rag_sources: number }>("ri_analyze", { id }),
    onSuccess: ({ rag_sources }) => { toast.success(`Análise concluída com ${rag_sources} trechos da base técnica`); refresh(); },
    onError: (e: Error) => { toast.error(e.message); refresh(); },
  });
  const existing = useMutation({
    mutationFn: () => crmCall<{ imported: { meet: number; historico: number }; remaining: number }>("ri_import_existing"),
    onSuccess: ({ imported, remaining }) => { toast.success(`${imported.meet + imported.historico} transcrições trazidas${remaining ? ` · faltam ${remaining}, clique de novo` : ""}`); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  /** Analisa as pendentes uma a uma (cada análise leva cerca de um minuto); o botão Parar encerra depois da atual. */
  const runQueue = async () => {
    stop.current = false;
    try {
      const { meetings } = await crmCall<{ meetings: RiMeeting[] }>("ri_list", { status: "importada", page: 0 });
      const batch = meetings.slice(0, 10);
      if (!batch.length) { toast.info("Não há transcrições aguardando análise."); return; }
      setQueue({ done: 0, total: batch.length });
      let ok = 0;
      for (let i = 0; i < batch.length && !stop.current; i++) {
        try { await crmCall("ri_analyze", { id: batch[i].id }); ok++; } catch (e) { toast.error(`${batch[i].title}: ${(e as Error).message}`); }
        setQueue({ done: i + 1, total: batch.length });
        refresh();
      }
      toast.success(`${ok} ${ok === 1 ? "reunião analisada" : "reuniões analisadas"}`);
    } catch (e) { toast.error((e as Error).message); } finally { setQueue(null); }
  };

  if (overview.isLoading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (overview.isError || !overview.data) {
    return (
      <div className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
        <p className="font-medium">Não foi possível abrir o Revenue Intelligence</p>
        <p className="mt-1 text-sm text-muted-foreground">{(overview.error as Error)?.message}</p>
        <Button variant="outline" className="mt-4" onClick={() => overview.refetch()}>Tentar novamente</Button>
      </div>
    );
  }
  const { me, counts, dashboard: d, sellers } = overview.data;
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.page_size)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Revenue Intelligence</h1>
          <p className="text-sm text-muted-foreground">
            {counts.total} {counts.total === 1 ? "transcrição" : "transcrições"} · {counts.analisadas} analisadas · {counts.pendentes} aguardando análise{counts.sem_vinculo ? ` · ${counts.sem_vinculo} sem vínculo confirmado` : ""}
            {!me.is_admin && " · você vê apenas as suas reuniões"}
          </p>
        </div>
        {me.is_admin && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => existing.mutate()} disabled={existing.isPending}>{existing.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpenCheck className="h-4 w-4" />} Trazer transcrições do sistema</Button>
            <Button variant="outline" onClick={() => setImporting(true)}><FileUp className="h-4 w-4" /> Importar transcrição</Button>
            {queue ? (
              <Button variant="destructive" onClick={() => { stop.current = true; }}><Square className="h-4 w-4" /> Parar ({queue.done}/{queue.total})</Button>
            ) : (
              <Button onClick={runQueue} disabled={!counts.pendentes}><Sparkles className="h-4 w-4" /> Analisar pendentes (até 10)</Button>
            )}
          </div>
        )}
      </div>

      <div role="tablist" aria-label="Visões do Revenue Intelligence" className="inline-flex rounded-lg border bg-muted/40 p-1">
        {([["painel", "Painel"], ["reunioes", "Reuniões"]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setParam("crm_ri", id === "painel" ? null : id)}
            className={cn("rounded-md px-3 py-1.5 text-sm font-medium", view === id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</button>
        ))}
      </div>

      {view === "painel" ? (
        d.analisadas === 0 ? (
          <div className="rounded-xl border bg-card p-8 text-center">
            <BrainCircuit className="mx-auto h-8 w-8 text-muted-foreground" />
            <p className="mt-3 font-medium">Nenhuma reunião analisada ainda</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{me.is_admin ? "Traga as transcrições que o sistema já tem ou importe uma nova, e depois use “Analisar pendentes”." : "Quando as suas apresentações forem analisadas, os resultados aparecem aqui."}</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi label="Reuniões analisadas" value={String(d.analisadas)} hint={`de ${d.total} transcrições`} icon={BrainCircuit} />
              <Kpi label="Score médio do lead pós-apresentação" value={d.lead_score_medio != null ? String(d.lead_score_medio) : "—"} hint="de 0 a 100" icon={Target} />
              <Kpi label="Score médio dos vendedores" value={d.vendedor_score_medio != null ? String(d.vendedor_score_medio) : "—"} hint="técnica + comportamento" icon={Users} />
              <Kpi label="Leads quentes" value={String(d.temperaturas.quente ?? 0)} hint={`${d.temperaturas.morno ?? 0} mornos · ${d.temperaturas.frio ?? 0} frios`} icon={Flame} />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <Panel title="Vendedores" hint="Média das reuniões analisadas de cada um" icon={Users}>
                {d.vendedores.length ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-2 font-medium">Vendedor</th><th className="pb-2 text-right font-medium">Reuniões</th><th className="pb-2 text-right font-medium">Score</th><th className="pb-2 text-right font-medium">Técnica</th><th className="pb-2 text-right font-medium">Comportamento</th><th className="pb-2 text-right font-medium">Score dos leads</th></tr></thead>
                      <tbody>{d.vendedores.map((s) => (
                        <tr key={s.nome} className="border-t"><td className="py-2">{s.nome}</td><td className="py-2 text-right tabular-nums">{s.reunioes}</td><td className={cn("py-2 text-right font-semibold tabular-nums", tone(s.score))}>{s.score ?? "—"}</td><td className="py-2 text-right tabular-nums">{s.tecnica ?? "—"}</td><td className="py-2 text-right tabular-nums">{s.comportamento ?? "—"}</td><td className="py-2 text-right tabular-nums">{s.lead_score ?? "—"}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                ) : <Empty>Sem vendedores identificados.</Empty>}
              </Panel>
              <Panel title="Objeções comerciais" hint="Quantas vezes apareceram e quantas foram tratadas" icon={MessageSquareWarning}>
                {d.objecoes.length ? <div className="space-y-3">{d.objecoes.map((o) => <Bar key={o.categoria} value={o.taxa_tratamento} label={RI_OBJECTION[o.categoria] ?? o.categoria} right={`${o.total} · ${o.taxa_tratamento}% tratadas`} />)}</div> : <Empty>Nenhuma objeção registrada.</Empty>}
              </Panel>
              <Panel title="Cobertura do portfólio" hint="Em quantas reuniões o vendedor falou de cada categoria" icon={ShoppingBag}>
                <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">{d.cobertura.map((c) => <Bar key={c.categoria} value={c.pct} label={c.categoria} right={`${c.pct}%`} />)}</div>
              </Panel>
              <Panel title="Oportunidades de cross-sell" hint="Produtos mais recomendados além do interesse principal" icon={Sparkles}>
                {d.cross_sell.length ? <ul className="divide-y text-sm">{d.cross_sell.map((c) => <li key={c.produto} className="flex items-center justify-between gap-3 py-2"><span>{c.produto}</span><span className="shrink-0 text-xs text-muted-foreground">{c.n} {c.n === 1 ? "reunião" : "reuniões"}{c.alta ? ` · ${c.alta} prioridade alta` : ""}</span></li>)}</ul> : <Empty>Nenhuma recomendação ainda.</Empty>}
              </Panel>
            </div>
            <Panel title="Follow-ups recomendados" hint="Próximas ações sugeridas nas reuniões mais recentes" icon={ListChecks}>
              {d.follow_ups.length ? (
                <ul className="divide-y text-sm">{d.follow_ups.map((f, i) => (
                  <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0"><p className="font-medium">{f.acao}</p><p className="text-xs text-muted-foreground">{[f.cliente, f.vendedor, f.quando, RI_CHANNEL[f.canal] ?? f.canal].filter(Boolean).join(" · ")}</p></div>
                    <Button variant="ghost" size="sm" onClick={() => setParam("crm_ri_meeting", f.meeting_id)}>Abrir reunião</Button>
                  </li>
                ))}</ul>
              ) : <Empty>Nenhum follow-up recomendado.</Empty>}
            </Panel>
          </div>
        )
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-56 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label="Buscar reunião" placeholder="Buscar por título, cliente ou vendedor" className="pl-9" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
            </div>
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(0); }}>
              <SelectTrigger aria-label="Situação" className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">Todas</SelectItem><SelectItem value="importada">Aguardando análise</SelectItem><SelectItem value="analisada">Analisadas</SelectItem>
                <SelectItem value="erro">Com erro</SelectItem><SelectItem value="sem_vinculo">Sem vínculo confirmado</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="p-3 font-medium">Reunião</th><th className="p-3 font-medium">Cliente</th><th className="p-3 font-medium">Vendedor</th><th className="p-3 font-medium">Vínculo</th><th className="p-3 text-right font-medium">Lead</th><th className="p-3 text-right font-medium">Vendedor</th><th className="p-3 font-medium">Situação</th><th className="p-3" /></tr></thead>
              <tbody>
                {list.isLoading ? <tr><td colSpan={8} className="p-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" /></td></tr>
                  : !list.data?.meetings.length ? <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">Nenhuma transcrição nesta lista.</td></tr>
                  : list.data.meetings.map((m) => (
                    <tr key={m.id} className="border-b last:border-0">
                      <td className="p-3"><button type="button" className="text-left font-medium hover:underline" onClick={() => setParam("crm_ri_meeting", m.id)}>{m.title}</button><p className="text-xs text-muted-foreground">{RI_SOURCE[m.source]}{m.happened_at ? ` · ${formatDate(m.happened_at)}` : ""}</p></td>
                      <td className="p-3">{m.client_name ?? "—"}</td>
                      <td className="p-3">{m.seller_name ?? "—"}</td>
                      <td className="p-3"><span className={cn("rounded-md px-2 py-0.5 text-xs", m.link_status === "confirmado" ? "bg-emerald-500/15 text-emerald-800" : "bg-muted text-muted-foreground")}>{RI_LINK[m.link_status]}</span></td>
                      <td className={cn("p-3 text-right font-semibold tabular-nums", tone(m.lead_score))}>{m.lead_score ?? "—"}</td>
                      <td className={cn("p-3 text-right font-semibold tabular-nums", tone(m.seller_score))}>{m.seller_score ?? "—"}</td>
                      <td className="p-3"><span className={cn("text-xs", m.status === "erro" && "text-destructive")} title={m.error ?? undefined}>{RI_STATUS[m.status]}</span></td>
                      <td className="p-3">
                        {me.is_admin && (
                          <div className="flex justify-end gap-1">
                            <Button variant="ghost" size="sm" onClick={() => setLinking(m)}><Link2 className="h-4 w-4" /> Vincular</Button>
                            <Button variant="outline" size="sm" disabled={analyze.isPending || !!queue || m.status === "analisando"} onClick={() => analyze.mutate(m.id)}>
                              {analyze.isPending && analyze.variables === m.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {m.status === "analisada" ? "Refazer" : "Analisar"}
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-end gap-2 text-sm">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Anterior</Button>
              <span className="text-muted-foreground">Página {page + 1} de {pages}</span>
              <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Próxima</Button>
            </div>
          )}
        </div>
      )}

      {importing && <ImportDialog sellers={sellers} onClose={() => setImporting(false)} onDone={() => { setImporting(false); setParam("crm_ri", "reunioes"); refresh(); }} />}
      {linking && <LinkDialog meeting={linking} sellers={sellers} onClose={() => setLinking(null)} onDone={() => { setLinking(null); refresh(); }} />}
      {openId && <MeetingDialog id={openId} onClose={() => setParam("crm_ri_meeting", null)} />}
    </div>
  );
}

function ImportDialog({ sellers, onClose, onDone }: { sellers: RiOverview["sellers"]; onClose: () => void; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [text, setText] = useState("");
  const [seller, setSeller] = useState("none");
  const save = useMutation({
    mutationFn: () => crmCall("ri_import", { title, happened_at: when ? localInputToIso(when) : null, transcript: text, team_member_id: seller === "none" ? null : seller }),
    onSuccess: () => { toast.success("Transcrição importada. Vincule ao lead e analise."); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2_000_000) { toast.error("Arquivo acima de 2 MB. Envie o texto da transcrição (.txt, .vtt ou .srt)."); return; }
    setText(cleanTranscriptFile(await file.text()));
    if (!title) setTitle(file.name.replace(/\.[^.]+$/, ""));
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Importar transcrição</DialogTitle><DialogDescription>Cole o texto ou envie um arquivo .txt, .vtt ou .srt. O vínculo com o lead e o negócio é feito em seguida.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><Label htmlFor="ri-title">Título da reunião</Label><Input id="ri-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Apresentação — Dra. Ana" /></div>
          <div><Label htmlFor="ri-when">Data e hora</Label><Input id="ri-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></div>
          <div><Label>Vendedor</Label>
            <Select value={seller} onValueChange={setSeller}><SelectTrigger aria-label="Vendedor"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">Identificar pela transcrição</SelectItem>{sellers.map((s) => <SelectItem key={s.id} value={s.id}>{s.nome}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="sm:col-span-2"><Label htmlFor="ri-file">Arquivo</Label><Input id="ri-file" type="file" accept=".txt,.vtt,.srt,text/plain" onChange={(e) => onFile(e.target.files?.[0])} /></div>
          <div className="sm:col-span-2"><Label htmlFor="ri-text">Transcrição</Label><Textarea id="ri-text" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder="Vendedor: …&#10;Cliente: …" /><p className="mt-1 text-xs text-muted-foreground">{text.length.toLocaleString("pt-BR")} caracteres</p></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={save.isPending || title.trim().length < 3 || text.trim().length < 200} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Importar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinkDialog({ meeting, sellers, onClose, onDone }: { meeting: RiMeeting; sellers: RiOverview["sellers"]; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState(meeting.client_name ?? "");
  const [term, setTerm] = useState(meeting.client_name && meeting.client_name.length >= 3 ? meeting.client_name : "");
  const [lead, setLead] = useState<RiLeadHit | null>(null);
  const [deal, setDeal] = useState("none");
  const [seller, setSeller] = useState(meeting.team_member_id ?? "auto");
  const hits = useQuery({ queryKey: ["crm-ri-lead-search", term], enabled: term.length >= 3, queryFn: () => crmCall<{ leads: RiLeadHit[] }>("ri_lead_search", { q: term }) });
  const save = useMutation({
    mutationFn: () => crmCall("ri_link", { id: meeting.id, lead_id: lead?.id ?? null, deal_id: deal === "none" ? null : deal, team_member_id: seller === "auto" ? null : seller }),
    onSuccess: () => { toast.success("Vínculo salvo"); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Vincular reunião</DialogTitle><DialogDescription>{meeting.title}</DialogDescription></DialogHeader>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()); }}>
          <Input aria-label="Buscar lead" placeholder="Nome, e-mail ou telefone do lead" value={q} onChange={(e) => setQ(e.target.value)} />
          <Button type="submit" variant="outline" disabled={q.trim().length < 3}><Search className="h-4 w-4" /> Buscar</Button>
        </form>
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {hits.isFetching ? <Loader2 className="mx-auto my-4 h-5 w-5 animate-spin text-muted-foreground" /> : hits.data && !hits.data.leads.length ? <Empty>Nenhum lead encontrado.</Empty> : hits.data?.leads.map((l) => (
            <button key={l.id} type="button" aria-pressed={lead?.id === l.id} onClick={() => { setLead(l); setDeal(l.deals[0]?.id ?? "none"); }}
              className={cn("flex w-full items-center gap-2 rounded-md border p-2 text-left text-sm", lead?.id === l.id ? "border-primary bg-primary/5" : "hover:bg-muted/50")}>
              <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0"><span className="block truncate font-medium">{l.nome ?? "Sem nome"}</span><span className="block truncate text-xs text-muted-foreground">{[l.email, [l.cidade, l.uf].filter(Boolean).join("/"), `${l.deals.length} negócios`].filter(Boolean).join(" · ")}</span></span>
            </button>
          ))}
        </div>
        {lead && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label>Negócio</Label>
              <Select value={deal} onValueChange={setDeal}><SelectTrigger aria-label="Negócio"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">Sem negócio</SelectItem>{lead.deals.map((x) => <SelectItem key={x.id} value={x.id}>{[x.deal_title ?? "Negócio", x.pipeline_name, x.stage_name].filter(Boolean).join(" · ")}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Vendedor</Label>
              <Select value={seller} onValueChange={setSeller}><SelectTrigger aria-label="Vendedor da reunião"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="auto">Responsável pelo negócio</SelectItem>{sellers.map((s) => <SelectItem key={s.id} value={s.id}>{s.nome}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={!lead || save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Salvar vínculo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Score({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className={cn("text-2xl font-bold tabular-nums", tone(value))}>{value}</p></div>;
}
const Block = ({ title, children }: { title: string; children: ReactNode }) => <section className="space-y-2"><h3 className="text-sm font-semibold">{title}</h3>{children}</section>;

function MeetingDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const [, setParams] = useSearchParams();
  const [showText, setShowText] = useState(false);
  const q = useQuery({ queryKey: ["crm-ri-meeting", id], queryFn: () => crmCall<{ meeting: RiMeetingFull }>("ri_get", { id }) });
  const m = q.data?.meeting, a = m?.analysis;
  const openDeal = () => m?.deal && setParams(() => { const n = new URLSearchParams(); if (m.deal!.pipeline_id) n.set("crm_pipeline", String(m.deal!.pipeline_id)); n.set("crm_deal", m.deal!.id); return n; });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{m?.title ?? "Reunião"}</DialogTitle>
          <DialogDescription>{m ? [RI_SOURCE[m.source], m.happened_at ? formatDate(m.happened_at) : null, m.client_name, m.seller_name].filter(Boolean).join(" · ") : "Carregando…"}</DialogDescription>
        </DialogHeader>
        {q.isLoading ? <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-muted-foreground" /> : q.isError || !m ? <p className="text-sm text-destructive">{(q.error as Error)?.message ?? "Não foi possível abrir a reunião."}</p> : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={cn("rounded-md px-2 py-0.5", m.link_status === "confirmado" ? "bg-emerald-500/15 text-emerald-800" : "bg-muted text-muted-foreground")}>{RI_LINK[m.link_status]}</span>
              {m.lead && <span className="rounded-md border px-2 py-0.5">Lead: {m.lead.nome ?? m.lead.email}</span>}
              {m.deal && <Button variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={openDeal}>Abrir negócio: {m.deal.deal_title ?? "negócio"}</Button>}
            </div>
            {m.status === "erro" && <p className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"><AlertTriangle className="h-4 w-4" /> {m.error ?? "A análise falhou."}</p>}
            {!a ? <Empty>Esta transcrição ainda não foi analisada.</Empty> : (
              <>
                <div className="grid gap-3 sm:grid-cols-4">
                  <Score label="Lead pós-apresentação" value={a.lead.score} />
                  <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Temperatura</p><p className={cn("mt-1 inline-block rounded-md px-2 py-0.5 text-sm font-semibold", TEMP_STYLE[a.lead.temperatura])}>{RI_TEMP[a.lead.temperatura]}</p></div>
                  <Score label="Vendedor — técnica" value={a.vendedor.tecnica.score} />
                  <Score label="Vendedor — comportamento" value={a.vendedor.comportamento.score} />
                </div>
                <Block title="Resumo"><p className="whitespace-pre-line text-sm">{a.resumo}</p>{a.proximo_passo && <p className="text-sm"><span className="font-medium">Próximo passo:</span> {a.proximo_passo}</p>}</Block>
                <div className="grid gap-5 md:grid-cols-2">
                  <Block title={`Lead Scoring — ${a.cliente_nome || m.client_name || "cliente"}`}>
                    <div className="space-y-2">{Object.entries(a.lead.criterios).map(([k, v]) => <Bar key={k} value={v} label={RI_CRITERIA[k] ?? k} />)}</div>
                    {a.lead.justificativa && <p className="text-xs text-muted-foreground">{a.lead.justificativa}</p>}
                    {a.lead.estagio_decisao && <p className="text-sm"><span className="font-medium">Estágio de decisão:</span> {a.lead.estagio_decisao}</p>}
                    <p className="text-xs font-medium">Sinais de compra</p><Bullets items={a.lead.sinais_compra} />
                    <p className="text-xs font-medium">Riscos</p><Bullets items={a.lead.riscos} />
                  </Block>
                  <Block title={`Vendedor — ${a.vendedor_nome || m.seller_name || "vendedor"}`}>
                    <div className="space-y-2">
                      <Bar value={a.vendedor.comportamento.fala_pct} label="Tempo de fala do vendedor" right={`${a.vendedor.comportamento.fala_pct}%`} />
                      <Bar value={a.vendedor.comportamento.escuta} label="Escuta" /><Bar value={a.vendedor.comportamento.descoberta} label="Perguntas de diagnóstico" />
                      <Bar value={a.vendedor.comportamento.objecoes} label="Tratamento de objeções" /><Bar value={a.vendedor.comportamento.fechamento} label="Fechamento do próximo passo" />
                    </div>
                    <p className="text-xs font-medium">Pontos fortes</p><Bullets items={[...a.vendedor.comportamento.pontos_fortes, ...a.vendedor.tecnica.acertos]} />
                    <p className="text-xs font-medium">O que melhorar</p><Bullets items={a.vendedor.comportamento.melhorias} />
                  </Block>
                </div>
                <Block title="Conferência técnica com a Product RAG V3">
                  {a.vendedor.tecnica.erros.length ? (
                    <ul className="space-y-2">{a.vendedor.tecnica.erros.map((e, i) => (
                      <li key={i} className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm"><p><span className="font-medium">Disse:</span> {e.afirmacao}</p><p><span className="font-medium">Base oficial:</span> {e.correcao}</p>{e.fonte && <p className="text-xs text-muted-foreground">Fonte: {e.fonte}</p>}</li>
                    ))}</ul>
                  ) : <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Nenhuma afirmação contrária à base técnica consultada.</p>}
                  <p className="text-xs text-muted-foreground">{m.rag_sources?.fontes.length ? `${m.rag_sources.fontes.length} trechos consultados: ${[...new Set(m.rag_sources.fontes.map((f) => f.title))].slice(0, 6).join(" · ")}` : "A base técnica não retornou trechos para os assuntos desta reunião."}</p>
                </Block>
                <div className="grid gap-5 md:grid-cols-2">
                  <Block title="Portfólio citado pelo vendedor">
                    <ul className="grid grid-cols-2 gap-1.5 text-xs">{a.portfolio.cobertura.map((c) => <li key={c.categoria} title={c.evidencia || undefined} className={cn("rounded-md border px-2 py-1", c.citou ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800" : "text-muted-foreground")}>{c.citou ? "✓" : "—"} {c.categoria}</li>)}</ul>
                    <p className="text-xs font-medium">Produtos de interesse</p><Chips items={a.portfolio.produtos_interesse} />
                  </Block>
                  <Block title="Cross-sell recomendado">
                    {a.portfolio.cross_sell.length ? <ul className="space-y-2 text-sm">{a.portfolio.cross_sell.map((c, i) => <li key={i} className="rounded-md border p-2"><p className="font-medium">{c.produto} <span className="text-xs font-normal text-muted-foreground">· prioridade {c.prioridade === "media" ? "média" : c.prioridade}</span></p><p className="text-xs text-muted-foreground">{c.motivo}</p></li>)}</ul> : <p className="text-xs text-muted-foreground">Nenhuma recomendação.</p>}
                  </Block>
                </div>
                <Block title="Objeções">
                  {a.objecoes.length ? <ul className="space-y-2">{a.objecoes.map((o, i) => (
                    <li key={i} className="rounded-md border p-3 text-sm">
                      <p className="flex flex-wrap items-center gap-2"><span className="rounded-md bg-muted px-2 py-0.5 text-xs">{RI_OBJECTION[o.categoria] ?? o.categoria}</span><span className={cn("text-xs", o.tratada === "sim" ? "text-emerald-700" : o.tratada === "parcial" ? "text-amber-700" : "text-destructive")}>{RI_TREATED[o.tratada]}</span></p>
                      <p className="mt-1">“{o.fala}”</p>
                      {o.resposta_vendedor && <p className="mt-1 text-xs text-muted-foreground"><span className="font-medium">Resposta dada:</span> {o.resposta_vendedor}</p>}
                      {o.resposta_sugerida && <p className="mt-1 text-xs"><span className="font-medium">Resposta sugerida:</span> {o.resposta_sugerida}</p>}
                    </li>
                  ))}</ul> : <p className="text-xs text-muted-foreground">Nenhuma objeção registrada.</p>}
                </Block>
                <Block title="Follow-up recomendado">
                  {a.follow_up.length ? <ul className="space-y-2">{a.follow_up.map((f, i) => (
                    <li key={i} className="rounded-md border p-3 text-sm">
                      <p className="font-medium">{f.acao}</p><p className="text-xs text-muted-foreground">{[f.quando, RI_CHANNEL[f.canal] ?? f.canal].filter(Boolean).join(" · ")}</p>
                      {f.mensagem && <div className="mt-2 flex items-start justify-between gap-2 rounded-md bg-muted/50 p-2 text-xs"><p className="whitespace-pre-line">{f.mensagem}</p><Button variant="ghost" size="sm" className="h-6 shrink-0 px-2 text-xs" onClick={() => navigator.clipboard.writeText(f.mensagem).then(() => toast.success("Mensagem copiada"), () => toast.error("Não foi possível copiar"))}>Copiar</Button></div>}
                    </li>
                  ))}</ul> : <p className="text-xs text-muted-foreground">Nenhuma ação recomendada.</p>}
                </Block>
              </>
            )}
            <Block title="Transcrição">
              <Button variant="outline" size="sm" onClick={() => setShowText((v) => !v)}>{showText ? "Ocultar" : "Mostrar"} transcrição ({m.transcript.length.toLocaleString("pt-BR")} caracteres)</Button>
              {showText && <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-md border bg-muted/30 p-3 text-xs">{m.transcript}</pre>}
            </Block>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default CrmRevenueIntel;
