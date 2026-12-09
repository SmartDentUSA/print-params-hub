import { useState } from "react";
import { ClipboardList, ExternalLink, Instagram } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { CrmEvent } from "@/lib/crm/api";
import { formatDateTime } from "@/lib/crm/format";
import { BRIEFING_STATUS_LABEL, type MeetingBriefing } from "@/lib/crm/meetingReport";

function Block({ title, children, wide }: { title: string; children: React.ReactNode; wide?: boolean }) {
  return <section className={`rounded-lg border bg-card p-3 ${wide ? "md:col-span-2" : ""}`}><h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4><div className="text-sm">{children}</div></section>;
}
function Items({ title, items, wide }: { title: string; items?: string[]; wide?: boolean }) {
  if (!items?.length) return null;
  return <Block title={title} wide={wide}><ul className="list-disc space-y-0.5 pl-4">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></Block>;
}
const Line = ({ t, v }: { t: string; v?: string }) => (v ? <div><dt className="inline font-medium">{t}: </dt><dd className="inline">{v}</dd></div> : null);

function BriefingBody({ b, leadName }: { b: MeetingBriefing; leadName: string }) {
  const e = b.estrutura_digital, i = b.interesse_atual;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {b.resumo_executivo && <Block title="Resumo" wide>{b.resumo_executivo}</Block>}
      <Block title={`Quem é ${leadName}`}>
        <dl className="space-y-1">
          <Line t="Perfil" v={b.perfil} />
          <Line t="Primeira interação" v={[b.primeira_interacao?.data, b.primeira_interacao?.como].filter(Boolean).join(" — ")} />
          <Line t="Indicação" v={b.indicacao_kol} />
        </dl>
      </Block>
      <Block title="Estrutura digital">
        <dl className="space-y-1">
          <Line t="Scanner" v={e?.scanner} /><Line t="Impressora" v={e?.impressora} /><Line t="O que imprime" v={e?.o_que_imprime} /><Line t="Outros" v={e?.outros} />
        </dl>
      </Block>
      <Block title="Interesse atual" wide>
        <dl className="space-y-1"><Line t="Produto" v={i?.produto} /><Line t="Contexto" v={i?.contexto} /><Line t="O que mudou" v={i?.mudanca_de_interesse} /></dl>
      </Block>
      <Items title="Argumentos para este cliente" items={b.argumentos} />
      {!!b.objecoes?.length && (
        <Block title="Objeções prováveis">
          <ul className="space-y-1.5">{b.objecoes.map((o, k) => <li key={k}><p className="font-medium">{o.objecao}</p><p className="text-muted-foreground">{o.resposta}</p></li>)}</ul>
        </Block>
      )}
      <Items title="Perguntas para a reunião" items={b.perguntas} />
      <Items title="Roteiro sugerido" items={b.roteiro} />
      <Items title="Alertas" items={b.alertas} />
      <Items title="Origem das conversões" items={b.origens} />
      <Items title="Histórico comercial" items={b.historico_comercial} />
      <Items title="Compras" items={b.compras} />
      <Items title="Conteúdos e cursos" items={b.conteudos_e_cursos} />
      <Items title="Reuniões anteriores" items={b.reunioes_anteriores} />
      <Items title="Últimos vendedores" items={b.vendedores_anteriores} />
      <Items title="Anotações relevantes" items={b.anotacoes_relevantes} />
      {!!b.depoimentos?.length && (
        <Block title="Depoimentos de clientes da região">
          <ul className="space-y-1">{b.depoimentos.map((d, k) => (
            <li key={k}><a href={d.url} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1 text-primary underline"><ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" />{d.titulo}</a>{(d.cidade || d.uf) && <span className="text-muted-foreground"> · {d.cidade || d.uf}</span>}</li>
          ))}</ul>
        </Block>
      )}
      {!!b.profissionais?.length && (
        <Block title="Profissionais cadastrados da região">
          <ul className="space-y-1">{b.profissionais.map((p, k) => (
            <li key={k}><a href={p.instagram} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline"><Instagram className="h-3.5 w-3.5" />{p.nome}</a>{(p.cidade || p.uf) && <span className="text-muted-foreground"> · {[p.cidade, p.uf].filter(Boolean).join("/")}</span>}</li>
          ))}</ul>
        </Block>
      )}
      <Items title="O que ainda não sabemos" items={b.lacunas} wide />
    </div>
  );
}

/** Briefings pré-reunião do negócio: gerados quando a reunião é agendada, com todo o histórico do cliente. */
export function MeetingBriefings({ events, leadName }: { events: CrmEvent[]; leadName?: string | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const briefs = events.filter((e) => e.event_type === "reuniao_briefing");
  if (!briefs.length) return null;
  const current = briefs.find((e) => e.id === open);
  const name = (current?.event_data?.lead_name as string | undefined)?.trim() || leadName?.trim() || "Cliente";
  return (
    <section aria-label="Briefings pré-reunião" className="mt-6">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><ClipboardList className="h-4 w-4" /> Briefing pré-reunião</h3>
      <ul className="space-y-2">
        {briefs.map((e) => {
          const d = e.event_data ?? {};
          const title = `${d.title || "Reunião"}`;
          if (d.status !== "done") return <li key={e.id} className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">{title} · {formatDateTime(d.scheduled_start ?? e.event_timestamp)} — {BRIEFING_STATUS_LABEL[d.status] ?? d.status}</li>;
          return (
            <li key={e.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
              <div className="min-w-0 flex-1 basis-64">
                <p className="truncate text-sm font-medium">{title} <span className="font-normal text-muted-foreground">· {formatDateTime(d.scheduled_start ?? e.event_timestamp)}</span></p>
                <p className="line-clamp-2 text-xs text-muted-foreground">{d.briefing?.resumo_executivo}</p>
              </div>
              <Button size="sm" variant="outline" aria-label={`Abrir briefing de ${title}`} onClick={() => setOpen(e.id)}>Abrir briefing</Button>
            </li>
          );
        })}
      </ul>
      {current && (
        <Dialog open onOpenChange={(o) => { if (!o) setOpen(null); }}>
          <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
            <DialogTitle>Briefing · {current.event_data?.title || "Reunião"}</DialogTitle>
            <DialogDescription>{[formatDateTime(current.event_data?.scheduled_start ?? current.event_timestamp), current.event_data?.seller_name, current.event_data?.product].filter(Boolean).join(" · ")}</DialogDescription>
            <BriefingBody b={(current.event_data?.briefing ?? {}) as MeetingBriefing} leadName={name} />
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

export default MeetingBriefings;
