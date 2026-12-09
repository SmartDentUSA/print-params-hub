import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Brain, Check, ExternalLink, Loader2, Minus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { crmCall, type CrmEvent } from "@/lib/crm/api";
import { formatDateTime } from "@/lib/crm/format";
import {
  ANALYSIS_STATUS_LABEL, DIGITAL_LABEL, KNOWS_LABEL, PROCEDURE_LABEL, parseTranscript, searchNotes, searchSegments, type MeetingAnalysis, type MeetingReport,
} from "@/lib/crm/meetingReport";
import { MeetingSupportBlocks } from "./CrmMeetingSupport";

const TEMP_CLASS: Record<string, string> = { quente: "bg-red-100 text-red-800", morno: "bg-amber-100 text-amber-800", frio: "bg-sky-100 text-sky-800" };

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rounded-lg border bg-card p-3"><h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4><div className="text-sm">{children}</div></section>;
}
function Items({ title, items }: { title: string; items?: string[] }) {
  if (!items?.length) return null;
  return <Block title={title}><ul className="list-disc space-y-0.5 pl-4">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></Block>;
}

/** O relatório chama as pessoas pelo nome: nunca "lead" nem a conta que abriu a sala. */
type Names = { lead: string; seller: string };

function Summary({ a, names }: { a: MeetingAnalysis; names: Names }) {
  const p = a.perfil_comercial, v = a.avaliacao_vendedor;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {a.resumo && <div className="md:col-span-2"><Block title="Resumo">{a.resumo}</Block></div>}
      <Items title="Decisões da reunião" items={a.decisoes} />
      <Items title="Objeções" items={a.objecoes} />
      <Items title="Desafios hoje" items={a.desafios} />
      <Items title="Principais dores" items={a.dores} />
      <Block title={`Perfil de ${names.lead}`}>
        <dl className="space-y-1">
          {a.conhece_smartdent && <div><dt className="inline font-medium">Smart Dent: </dt><dd className="inline">{KNOWS_LABEL[a.conhece_smartdent.nivel] ?? a.conhece_smartdent.nivel}{a.conhece_smartdent.evidencia ? ` — ${a.conhece_smartdent.evidencia}` : ""}</dd></div>}
          {a.experiencia_digital && <div><dt className="inline font-medium">Odontologia digital: </dt><dd className="inline">{DIGITAL_LABEL[a.experiencia_digital.nivel] ?? a.experiencia_digital.nivel}{a.experiencia_digital.evidencia ? ` — ${a.experiencia_digital.evidencia}` : ""}</dd></div>}
          {p?.estilo_decisao && <div><dt className="inline font-medium">Como decide: </dt><dd className="inline">{p.estilo_decisao}</dd></div>}
          {p?.sensibilidade_preco && <div><dt className="inline font-medium">Sensibilidade a preço: </dt><dd className="inline">{p.sensibilidade_preco}</dd></div>}
          {p?.nivel_tecnico && <div><dt className="inline font-medium">Nível técnico: </dt><dd className="inline">{p.nivel_tecnico}</dd></div>}
          {!!p?.prioridades?.length && <div><dt className="inline font-medium">Prioridades: </dt><dd className="inline">{p.prioridades.join("; ")}</dd></div>}
          {!!p?.sinais_compra?.length && <div><dt className="inline font-medium">Sinais de compra: </dt><dd className="inline">{p.sinais_compra.join("; ")}</dd></div>}
          {!!p?.riscos?.length && <div><dt className="inline font-medium">Riscos: </dt><dd className="inline">{p.riscos.join("; ")}</dd></div>}
        </dl>
      </Block>
      {a.comportamento_lead && <Block title={`Comportamento na reunião · ${names.lead}`}>{a.comportamento_lead}</Block>}
      {(a.comportamento_vendedor || v) && (
        <Block title={`Comportamento na reunião · ${names.seller}`}>
          {a.comportamento_vendedor && <p>{a.comportamento_vendedor}</p>}
          {v && (
            <div className={a.comportamento_vendedor ? "mt-1.5" : ""}>
              <p><span className="font-medium">Condução{v.nota_conducao != null ? ` ${v.nota_conducao}/10` : ""}: </span>{v.resumo}</p>
              {!!v.pontos_fortes?.length && <p className="mt-1 text-muted-foreground">Pontos fortes: {v.pontos_fortes.join("; ")}</p>}
              {!!v.melhorias?.length && <p className="text-muted-foreground">A melhorar: {v.melhorias.join("; ")}</p>}
            </div>
          )}
        </Block>
      )}
      <Items title="Produtos citados" items={a.produtos_citados} />
    </div>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="rounded bg-yellow-200 px-0.5 text-foreground">{text.slice(i, i + q.length)}</mark><Highlight text={text.slice(i + q.length)} query={q} /></>;
}

function Transcript({ text }: { text: string }) {
  const parsed = useMemo(() => parseTranscript(text), [text]);
  const [query, setQuery] = useState("");
  const [speaker, setSpeaker] = useState("all");
  const segments = searchSegments(parsed.segments, query, speaker === "all" ? null : speaker);
  const notes = searchNotes(parsed.notes, query);
  if (!text.trim()) return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Esta reunião não tem transcrição.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input aria-label="Buscar na transcrição" placeholder="Buscar na transcrição" className="pl-8" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {parsed.speakers.length > 0 && (
          <Select value={speaker} onValueChange={setSpeaker}>
            <SelectTrigger aria-label="Filtrar por falante" className="w-52"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os falantes</SelectItem>
              {parsed.speakers.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>
      {parsed.segments.length > 0 ? (
        <>
          <p className="text-xs text-muted-foreground" role="status">{segments.length} de {parsed.segments.length} falas</p>
          <ol aria-label="Transcrição com falantes" className="max-h-[52vh] space-y-2 overflow-auto pr-1">
            {segments.map((s, i) => (
              <li key={i} className="rounded-lg border bg-card px-3 py-2 text-sm">
                <p className="text-xs font-semibold">{s.speaker}{s.time && <span className="ml-2 font-normal tabular-nums text-muted-foreground">{s.time}</span>}</p>
                <p className="mt-0.5 whitespace-pre-wrap"><Highlight text={s.text} query={query} /></p>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p role="note" className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">O Google gerou só as anotações desta reunião. A transcrição com falantes aparece quando a transcrição é ligada na sala do Meet.</p>
      )}
      {speaker === "all" && notes.length > 0 && (
        <section aria-label="Anotações da reunião">
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Anotações do Google{parsed.segments.length === 0 ? ` · ${notes.length} trechos` : ""}</h4>
          <div className="max-h-[40vh] space-y-2 overflow-auto rounded-lg border bg-card p-3 text-sm">
            {notes.map((p, i) => <p key={i} className="whitespace-pre-wrap"><Highlight text={p} query={query} /></p>)}
          </div>
        </section>
      )}
    </div>
  );
}

function MindMap({ map }: { map?: MeetingAnalysis["mapa_mental"] }) {
  if (!map?.ramos?.length) return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Este relatório foi gerado antes do mapa mental existir.</p>;
  return (
    <div aria-label="Mapa mental da reunião" className="flex flex-col items-stretch gap-4 md:flex-row md:items-center">
      <div className="shrink-0 rounded-2xl bg-primary px-4 py-3 text-center text-sm font-semibold text-primary-foreground md:max-w-48">{map.tema}</div>
      <ul className="flex-1 space-y-2 border-l-2 border-primary/40 pl-4">
        {map.ramos.map((r, i) => (
          <li key={i} className="relative">
            <span className="absolute -left-4 top-4 h-0.5 w-4 bg-primary/40" />
            <div className="rounded-xl border bg-card p-2.5">
              <p className="text-sm font-semibold">{r.titulo}</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">{r.itens.map((it, j) => <li key={j} className="rounded-full border bg-muted/50 px-2 py-0.5 text-xs">{it}</li>)}</ul>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tasks({ a, names }: { a: MeetingAnalysis; names: Names }) {
  const tasks = a.tarefas_sugeridas ?? [];
  const steps = a.proximos_passos ?? [];
  if (!tasks.length && !steps.length) return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Nenhuma tarefa saiu desta reunião.</p>;
  return (
    <div className="space-y-3">
      {tasks.length > 0 && (
        <>
          <p role="note" className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">As tarefas do vendedor já foram criadas na aba Atividades deste negócio. Só têm prazo as que tiveram prazo combinado na reunião.</p>
          <ul aria-label="Tarefas pós-reunião" className="space-y-2">
            {tasks.map((t, i) => (
              <li key={i} className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
                <span>{t.titulo}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{t.responsavel === "vendedor" ? names.seller : names.lead}{t.prazo_dias > 0 ? ` · em ${t.prazo_dias} dia${t.prazo_dias > 1 ? "s" : ""}` : ""}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {steps.length > 0 && <Items title="Próximos passos combinados" items={steps.map((s) => `[${s.responsavel}] ${s.acao}`)} />}
    </div>
  );
}

function Panorama({ p, names }: { p?: MeetingAnalysis["panorama_cliente"]; names: Names }) {
  if (!p?.resumo) return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Este relatório foi gerado antes do panorama do cliente existir.</p>;
  const Line = ({ t, v }: { t: string; v?: string }) => (v ? <div><dt className="inline font-medium">{t}: </dt><dd className="inline">{v}</dd></div> : null);
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="md:col-span-2"><Block title={`Panorama de ${names.lead}`}>{p.resumo}</Block></div>
      <Block title="Trajetória com a Smart Dent">
        <dl className="space-y-1">
          <Line t="Primeira interação" v={p.primeira_interacao} />
          <Line t="Origem e indicação" v={p.origem_e_indicacao} />
          <Line t="Estrutura digital" v={p.estrutura_digital} />
          <Line t="Interesse ao longo do tempo" v={p.interesse_ao_longo_do_tempo} />
        </dl>
      </Block>
      {p.recomendacao && <Block title="Recomendação">{p.recomendacao}</Block>}
      <Items title="Histórico comercial" items={p.historico_comercial} />
      <Items title="Compras e cursos" items={p.compras_e_cursos} />
      <Items title="Conteúdos acessados" items={p.conteudos_acessados} />
      <Items title="Reuniões anteriores" items={p.reunioes_anteriores} />
      <Items title="Últimos vendedores" items={p.vendedores_anteriores} />
    </div>
  );
}

function SalesSupport({ a, names }: { a: MeetingAnalysis; names: Names }) {
  const cov = a.cobertura_portfolio ?? [], procs = a.procedimentos ?? [];
  if (!cov.length && !procs.length && !a.apoio) return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Este relatório foi gerado antes do apoio à venda existir.</p>;
  const cited = cov.filter((c) => c.citou).length;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {cov.length > 0 && (
        <Block title={`Portfólio citado por ${names.seller} · ${cited} de ${cov.length} categorias`}>
          <ul aria-label="Categorias do portfólio citadas na reunião" className="space-y-1">
            {cov.map((c) => (
              <li key={c.categoria} className="flex items-start gap-2">
                {c.citou ? <Check aria-label="Citou" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <Minus aria-label="Não citou" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
                <span className={c.citou ? "" : "text-muted-foreground"}><span className="font-medium">{c.categoria}</span>{c.produtos?.length ? `: ${c.produtos.join(", ")}` : c.citou ? "" : " — não citou"}{c.evidencia && <span className="block text-xs text-muted-foreground">{c.evidencia}</span>}</span>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {procs.length > 0 && (
        <Block title={`Procedimentos que ${names.lead} faz hoje`}>
          <ul aria-label="Procedimentos do cliente" className="space-y-1">
            {procs.map((p) => (
              <li key={p.procedimento} className="flex items-start gap-2">
                {p.situacao === "faz" ? <Check aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <Minus aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
                <span className={p.situacao === "faz" ? "" : "text-muted-foreground"}><span className="font-medium">{p.procedimento}</span> — {PROCEDURE_LABEL[p.situacao] ?? p.situacao}{p.evidencia && <span className="block text-xs text-muted-foreground">{p.evidencia}</span>}</span>
              </li>
            ))}
          </ul>
        </Block>
      )}
      {a.apoio && <MeetingSupportBlocks s={{ ...a.apoio, regiao: a.apoio.base }} />}
    </div>
  );
}

function ReportDialog({ dealId, eventId, onClose }: { dealId: string; eventId: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ["crm-meeting-report", dealId, eventId], staleTime: 5 * 60_000, queryFn: () => crmCall<{ report: MeetingReport }>("meeting_report", { deal_id: dealId, event_id: eventId }) });
  const r = q.data?.report;
  const names: Names = { lead: r?.lead_name?.trim() || "Cliente", seller: r?.seller_name?.trim() || "Vendedor" };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogTitle>{r?.title || "Relatório da reunião"}</DialogTitle>
        <DialogDescription>
          {r ? [r.scheduled_start ? formatDateTime(r.scheduled_start) : formatDateTime(r.at), r.seller_name].filter(Boolean).join(" · ") : "Carregando o relatório…"}
        </DialogDescription>
        {q.isLoading && <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
        {q.isError && <p role="alert" className="text-sm text-destructive">{(q.error as Error).message}</p>}
        {r && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {r.analysis.temperatura && <span className={`rounded-full px-2 py-0.5 font-medium ${TEMP_CLASS[r.analysis.temperatura] ?? "bg-muted"}`}>Temperatura: {r.analysis.temperatura}</span>}
              {r.doc_url && <a href={r.doc_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline"><ExternalLink className="h-3.5 w-3.5" /> Documento original</a>}
            </div>
            <Tabs defaultValue="resumo">
              <TabsList className="h-auto flex-wrap justify-start">
                <TabsTrigger value="resumo">Resumo e decisões</TabsTrigger>
                <TabsTrigger value="transcricao">Transcrição</TabsTrigger>
                <TabsTrigger value="mapa">Mapa mental</TabsTrigger>
                <TabsTrigger value="tarefas">Tarefas</TabsTrigger>
                <TabsTrigger value="panorama">Panorama do cliente</TabsTrigger>
                <TabsTrigger value="apoio">Apoio à venda</TabsTrigger>
              </TabsList>
              <TabsContent value="resumo"><Summary a={r.analysis} names={names} /></TabsContent>
              <TabsContent value="transcricao"><Transcript text={r.transcript} /></TabsContent>
              <TabsContent value="mapa"><MindMap map={r.analysis.mapa_mental} /></TabsContent>
              <TabsContent value="tarefas"><Tasks a={r.analysis} names={names} /></TabsContent>
              <TabsContent value="panorama"><Panorama p={r.analysis.panorama_cliente} names={names} /></TabsContent>
              <TabsContent value="apoio"><SalesSupport a={r.analysis} names={names} /></TabsContent>
            </Tabs>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Relatórios das reuniões do negócio (análise, transcrição, mapa mental e tarefas) e situação das que ainda aguardam. */
export function MeetingReports({ dealId, events }: { dealId: string; events: CrmEvent[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const reports = events.filter((e) => e.event_type === "reuniao_analisada");
  const pending = events.filter((e) => e.event_type === "reuniao_agendada" && e.event_data?.analysis?.status && e.event_data.analysis.status !== "done");
  if (!reports.length && !pending.length) return null;
  return (
    <section aria-label="Relatórios das reuniões" className="mt-6">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><Brain className="h-4 w-4" /> Relatórios das reuniões</h3>
      <ul className="space-y-2">
        {reports.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
            <div className="min-w-0 flex-1 basis-64">
              <p className="truncate text-sm font-medium">{e.event_data?.title || "Reunião de apresentação"} <span className="font-normal text-muted-foreground">· {formatDateTime(e.event_data?.scheduled_start ?? e.event_timestamp)}</span></p>
              <p className="line-clamp-2 text-xs text-muted-foreground">{e.event_data?.analysis?.resumo}</p>
            </div>
            <Button size="sm" variant="outline" aria-label={`Abrir relatório de ${e.event_data?.title || "reunião"}`} onClick={() => setOpen(e.id)}>Abrir relatório</Button>
          </li>
        ))}
        {pending.map((e) => (
          <li key={e.id} className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
            {(e.event_data?.title || "Reunião")} · {formatDateTime(e.event_data?.scheduled_start ?? e.event_timestamp)} — {ANALYSIS_STATUS_LABEL[e.event_data.analysis.status] ?? e.event_data.analysis.status}
          </li>
        ))}
      </ul>
      {open && <ReportDialog dealId={dealId} eventId={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

export default MeetingReports;
