import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BookOpenCheck, FileUp, Link2, Loader2, Search, ShieldCheck, Sparkles, Square, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RiAutoCard, RiBackfillButton } from "./RiLearning";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { crmCall } from "@/lib/crm/api";
import { formatDate, localInputToIso } from "@/lib/crm/format";
import { cleanTranscriptFile, RI_LINK, RI_REVIEW, RI_SOURCE, RI_STATUS, type RiLeadHit, type RiOverview, type RiRecord } from "@/lib/crm/revenueIntel";
import { cn } from "@/lib/utils";
import { Empty, label } from "./RiParts";

const FILTERS: Array<[string, string, (r: RiRecord) => boolean]> = [
  ["analisar", "Reuniões completas a analisar", (r) => !r.fragmento && (r.status === "importada" || r.status === "erro" || (r.status === "analisada" && r.engine_version < 2))],
  ["revisar", "Aguardando revisão", (r) => r.status === "analisada" && r.engine_version >= 2 && r.review_status === "pendente"],
  ["aprovadas", "Aprovadas", (r) => r.review_status === "aprovada"],
  ["reprovadas", "Reprovadas", (r) => r.review_status === "reprovada"],
  ["sem_vinculo", "Sem vínculo confirmado", (r) => !r.fragmento && r.link_status !== "confirmado"],
  ["fragmentos", "Trechos curtos (fora da análise)", (r) => r.fragmento],
  ["todas", "Todas", () => true],
];

/** Área administrativa do Revenue Intelligence: importação, vínculo, análise, revisão de qualidade e liberação do lote. */
export function RiAdmin({ d, onClose, onChanged, onOpen }: { d: RiOverview; onClose: () => void; onChanged: () => void; onOpen: (id: string) => void }) {
  const [filter, setFilter] = useState("analisar");
  const [search, setSearch] = useState("");
  const [importing, setImporting] = useState(false);
  const [linking, setLinking] = useState<RiRecord | null>(null);
  const [queue, setQueue] = useState<{ done: number; total: number } | null>(null);
  const stop = useRef(false);
  const p = d.processamento, g = d.qualidade;
  const test = FILTERS.find((f) => f[0] === filter)![2], term = search.trim().toLowerCase();
  const rows = d.registros.filter((r) => test(r) && (!term || [r.title, r.cliente, r.vendedor].some((x) => x?.toLowerCase().includes(term))));
  const pending = d.registros.filter(FILTERS[0][2]);
  const analyze = useMutation({
    mutationFn: (id: string) => crmCall<{ tipo: string; elegivel: boolean; rag: { entidades: number; fatos: number; fontes: number } | null }>("ri_analyze", { id }),
    onSuccess: (r) => { toast.success(r.elegivel ? `Análise concluída: ${label(d.labels, "tipo", r.tipo)} · base técnica: ${r.rag?.entidades ?? 0} produtos, ${r.rag?.fatos ?? 0} fatos, ${r.rag?.fontes ?? 0} trechos` : `Classificada como ${label(d.labels, "tipo", r.tipo)}: fica fora dos indicadores comerciais`); onChanged(); },
    onError: (e: Error) => { toast.error(e.message); onChanged(); },
  });
  const existing = useMutation({
    mutationFn: () => crmCall<{ imported: { meet: number; historico: number }; remaining: number }>("ri_import_existing"),
    onSuccess: ({ imported, remaining }) => { toast.success(`${imported.meet + imported.historico} transcrições trazidas${remaining ? ` · faltam ${remaining}, clique de novo` : ""}`); onChanged(); },
    onError: (e: Error) => toast.error(e.message),
  });
  /** Lote: uma análise por vez (cada uma leva de um a dois minutos); o servidor recusa enquanto a qualidade não foi aprovada. */
  const runQueue = async () => {
    stop.current = false;
    const batch = pending.slice(0, 20);
    setQueue({ done: 0, total: batch.length });
    let ok = 0;
    for (let i = 0; i < batch.length && !stop.current; i++) {
      try { await crmCall("ri_analyze", { id: batch[i].id, batch: true }); ok++; } catch (e) { toast.error(`${batch[i].title}: ${(e as Error).message}`); if ((e as { status?: number }).status === 409) break; }
      setQueue({ done: i + 1, total: batch.length }); onChanged();
    }
    toast.success(`${ok} ${ok === 1 ? "reunião analisada" : "reuniões analisadas"}`); setQueue(null);
  };

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-5xl">
        <SheetHeader><SheetTitle>Importação e processamento</SheetTitle><SheetDescription>Transcrições, vínculo com o CRM, análise e revisão de qualidade.</SheetDescription></SheetHeader>
        <div className="mt-4 space-y-2"><RiAutoCard onOpen={onOpen} /><div className="flex flex-wrap items-center gap-2"><RiBackfillButton onChanged={onChanged} /><span className="text-xs text-muted-foreground">Usa só o que já estava registrado; reunião sem briefing antes do encontro continua sem briefing.</span></div></div>
        <div className="mt-4 space-y-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border p-3 text-sm sm:grid-cols-4">
            {[["Transcrições", p.transcricoes], ["Reuniões únicas", p.unicas], ["Reuniões completas", p.completas], ["Trechos curtos", p.fragmentos], ["Analisadas (motor atual)", p.analisadas], ["Comerciais elegíveis", p.elegiveis], ["Pendentes", p.pendentes], ["Com erro", p.erros], ["Vinculadas ao CRM", p.vinculadas], ["Motor anterior (guardadas)", p.motor_anterior], ["Falas conferidas", `${p.evidencias.verificadas}/${p.evidencias.total}`], ["Cobertura", p.cobertura_pct != null ? `${p.cobertura_pct}%` : "—"]].map(([k, v]) => <div key={k as string}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>)}
          </dl>
          {p.fragmentos > 0 && <p className="text-xs text-muted-foreground">Trechos curtos são textos com menos de 3 mil caracteres (o histórico antigo guarda apenas um trecho de cada conversa). Eles não sustentam avaliação de reunião e ficam fora da análise e dos indicadores.</p>}

          <section aria-label="Controle de qualidade" className={cn("rounded-lg border p-3", g.liberado ? "border-primary/40 bg-primary/5" : "border-amber-500/40 bg-amber-500/10")}>
            <p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4" /> {g.liberado ? "Processamento em lote liberado" : "Processamento em lote bloqueado até a validação"}</p>
            <p className="mt-1 text-xs">Antes do lote: aprovar {g.comerciais_necessarias} reuniões comerciais de pelo menos 2 vendedores e {g.exclusao_necessarias} reunião não comercial (teste de exclusão). Hoje: {g.comerciais_aprovadas} de {g.comerciais_necessarias} comerciais aprovadas ({g.vendedores} {g.vendedores === 1 ? "vendedor" : "vendedores"}) · {g.exclusao_aprovadas} de {g.exclusao_necessarias} não comercial · {g.aguardando_revisao} aguardando revisão · {g.reprovadas} reprovadas.</p>
            {!g.liberado && <p className="mt-1 text-xs">Analise as reuniões uma a uma, abra cada resultado e aprove ou reprove.</p>}
          </section>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => existing.mutate()} disabled={existing.isPending}>{existing.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpenCheck className="h-4 w-4" />} Trazer transcrições do sistema</Button>
            <Button variant="outline" size="sm" onClick={() => setImporting(true)}><FileUp className="h-4 w-4" /> Importar transcrição</Button>
            {queue ? <Button variant="destructive" size="sm" onClick={() => { stop.current = true; }}><Square className="h-4 w-4" /> Parar ({queue.done}/{queue.total})</Button>
              : <Button size="sm" onClick={runQueue} disabled={!g.liberado || !pending.length} title={g.liberado ? undefined : "Liberado depois da validação de qualidade"}><Sparkles className="h-4 w-4" /> Analisar em lote (até 20)</Button>}
          </div>

          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-56 flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Buscar reunião" placeholder="Buscar por título, cliente ou vendedor" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <Select value={filter} onValueChange={setFilter}><SelectTrigger aria-label="Lista" className="w-72"><SelectValue /></SelectTrigger><SelectContent>{FILTERS.map(([k, l, f]) => <SelectItem key={k} value={k}>{l} ({d.registros.filter(f).length})</SelectItem>)}</SelectContent></Select>
          </div>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="p-2 font-medium">Reunião</th><th className="p-2 font-medium">Cliente · vendedor</th><th className="p-2 font-medium">Tipo</th><th className="p-2 font-medium">Vínculo</th><th className="p-2 font-medium">Situação</th><th className="p-2" /></tr></thead>
              <tbody>
                {!rows.length ? <tr><td colSpan={6}><Empty>Nenhuma transcrição nesta lista.</Empty></td></tr> : rows.slice(0, 100).map((m) => (
                  <tr key={m.id} className="border-b last:border-0">
                    <td className="p-2"><button type="button" className="text-left font-medium hover:underline" onClick={() => onOpen(m.id)}>{m.title}</button><p className="text-xs text-muted-foreground">{RI_SOURCE[m.source]}{m.happened_at ? ` · ${formatDate(m.happened_at)}` : ""} · {m.chars.toLocaleString("pt-BR")} caracteres</p></td>
                    <td className="p-2">{m.cliente ?? "—"}<p className="text-xs text-muted-foreground">{m.vendedor ?? "—"}</p></td>
                    <td className="p-2">{m.engine_version >= 2 && m.tipo ? label(d.labels, "tipo", m.tipo) : "—"}</td>
                    <td className="p-2 text-xs">{RI_LINK[m.link_status]}</td>
                    <td className="p-2 text-xs"><span className={cn(m.status === "erro" && "text-destructive")} title={m.error ?? undefined}>{m.fragmento ? "Trecho curto" : m.status === "analisada" ? (m.engine_version >= 2 ? RI_REVIEW[m.review_status] : "Motor anterior") : RI_STATUS[m.status]}</span></td>
                    <td className="p-2">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setLinking(m)}><Link2 className="h-4 w-4" /> Vincular</Button>
                        {!m.fragmento && <Button variant="outline" size="sm" disabled={analyze.isPending || !!queue || m.status === "analisando"} onClick={() => analyze.mutate(m.id)}>{analyze.isPending && analyze.variables === m.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {m.status === "analisada" && m.engine_version >= 2 ? "Refazer" : "Analisar"}</Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 100 && <p className="text-xs text-muted-foreground">Mostrando 100 de {rows.length}. Use a busca para encontrar as demais.</p>}
        </div>
        {importing && <ImportDialog sellers={d.sellers} onClose={() => setImporting(false)} onDone={() => { setImporting(false); onChanged(); }} />}
        {linking && <LinkDialog meeting={linking} sellers={d.sellers} onClose={() => setLinking(null)} onDone={() => { setLinking(null); onChanged(); }} />}
      </SheetContent>
    </Sheet>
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

function LinkDialog({ meeting, sellers, onClose, onDone }: { meeting: RiRecord; sellers: RiOverview["sellers"]; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState(meeting.cliente ?? "");
  const [term, setTerm] = useState(meeting.cliente && meeting.cliente.length >= 3 ? meeting.cliente : "");
  const [lead, setLead] = useState<RiLeadHit | null>(null);
  const [deal, setDeal] = useState("none");
  const [seller, setSeller] = useState("auto");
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

