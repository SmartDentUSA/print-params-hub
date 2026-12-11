import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  BookOpen, Bot, CalendarCheck, Clock, Headset, Hourglass, Loader2, MessageSquare, MoonStar, RefreshCw, RotateCcw, ShoppingCart, TicketPercent, Timer, UserPlus, UserRoundCheck, Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { crmCall, DASHBOARD_PERIODS, type DashboardPeriod } from "@/lib/crm/api";
import { aiResolvedShare, formatDuration, type AgentDashboardResponse, type AgentEventKind, type AgentRank } from "@/lib/crm/agents";
import { formatDay } from "@/lib/crm/format";
import { cn } from "@/lib/utils";
import { Delta, Empty, int, Kpi, Panel, pct, RankRow } from "./CrmDashboard";

const DOW = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const SERIES = { opened: "Abertos", resolved: "Resolvidos", reopened: "Reabertos" } as const;
type SeriesKey = keyof typeof SERIES;

function Ranking({ rows, label, empty }: { rows: AgentRank[]; label: string; empty: string }) {
  const total = Math.max(1, rows.reduce((a, r) => a + r.count, 0));
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <ol aria-label={label} className="space-y-3">
      {rows.slice(0, 8).map((r, i) => <RankRow key={r.label} index={i} label={r.label} right={pct((r.count / total) * 100)} sub={int(r.count)} share={(r.count / total) * 100} />)}
    </ol>
  );
}

/** Dashboard Agentes: o que os agentes do CRM fizeram no período, a partir dos acontecimentos registrados no atendimento. */
export function CrmAgentDashboard() {
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value: string | null) =>
    setParams((prev) => { const n = new URLSearchParams(prev); if (value) n.set(key, value); else n.delete(key); return n; }, { replace: true });
  const periodParam = params.get("crm_dash_period") ?? "month";
  const period = (periodParam in DASHBOARD_PERIODS ? periodParam : "month") as DashboardPeriod;
  const agentId = params.get("crm_dash_agent");
  const [serie, setSerie] = useState<SeriesKey>("opened");

  const q = useQuery({
    queryKey: ["crm-agent-dashboard", period, agentId], placeholderData: keepPreviousData, refetchInterval: 120_000,
    queryFn: () => crmCall<AgentDashboardResponse>("agent_dashboard", { period, agent_id: agentId ?? undefined }),
  });
  const data = q.data;

  if (q.isLoading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !data) {
    return (
      <div role="alert" className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
        <p className="font-medium">Não foi possível abrir o Dashboard Agentes</p>
        <p className="mt-1 text-sm text-muted-foreground">{(q.error as Error)?.message}</p>
        <Button variant="outline" className="mt-4" onClick={() => q.refetch()}>Tentar novamente</Button>
      </div>
    );
  }

  const d = data.dashboard;
  const n = (k: AgentEventKind) => Number(d.totals?.[k] ?? 0);
  const p = (k: AgentEventKind) => Number(d.previous?.[k] ?? 0);
  const aiShare = aiResolvedShare(d.totals ?? {});
  const agent = data.agents.find((a) => a.id === data.agent_id) ?? null;
  const hasData = Object.values(d.totals ?? {}).some((v) => Number(v) > 0);
  const heat = new Map(d.heatmap.map((c) => [`${c.dow}-${c.hour}`, c.count]));
  const heatMax = Math.max(1, ...d.heatmap.map((c) => c.count));
  const peak = d.heatmap.reduce<typeof d.heatmap[number] | null>((a, c) => (!a || c.count > a.count ? c : a), null);
  const seriesTotal = d.series.reduce((a, s) => a + Number(s[serie] ?? 0), 0);
  const bucketLabel = (b: string) => data.range.bucket === "month" ? b.slice(0, 7).split("-").reverse().join("/") : formatDay(b).slice(0, 5);
  const conversions: { kind: AgentEventKind; label: string; hint: string; icon: typeof Bot }[] = [
    { kind: "lead_created", label: "Leads gerados", hint: "novos contatos criados pelo agente", icon: UserPlus },
    { kind: "handoff", label: "Leads passados para o time", hint: "qualificados e enviados a um vendedor", icon: UserRoundCheck },
    { kind: "meeting_scheduled", label: "Reuniões agendadas", hint: "marcadas para o vendedor", icon: CalendarCheck },
    { kind: "link_ecommerce", label: "Links de compra enviados", hint: "links do e-commerce", icon: ShoppingCart },
    { kind: "link_knowledge", label: "Links da base de conhecimento", hint: "conteúdos enviados", icon: BookOpen },
    { kind: "coupon_sent", label: "Cupons enviados", hint: "cupons de desconto", icon: TicketPercent },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h2 className="text-lg font-semibold">Dashboard Agentes</h2>
          <p className="text-xs text-muted-foreground">
            {agent ? `${agent.name}${agent.conversion_origin ? ` · Origem CRM: ${agent.conversion_origin}` : " · sem Origem CRM definida"}` : "Todos os agentes"}
          </p>
        </div>
        <Select value={data.agent_id ?? "all"} onValueChange={(v) => setParam("crm_dash_agent", v === "all" ? null : v)}>
          <SelectTrigger aria-label="Agente" className="h-9 w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os agentes</SelectItem>
            {data.agents.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={period} onValueChange={(v) => setParam("crm_dash_period", v === "month" ? null : v)}>
          <SelectTrigger aria-label="Período" className="h-9 w-44"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(DASHBOARD_PERIODS).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}</SelectContent>
        </Select>
        <Button variant="outline" size="icon" className="h-9 w-9" aria-label="Atualizar" onClick={() => q.refetch()}>
          <RefreshCw className={cn("h-4 w-4", q.isFetching && "animate-spin")} />
        </Button>
      </div>

      {!hasData && (
        <p role="status" className="rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          Ainda não há atendimentos registrados neste período. Os indicadores contam os atendimentos de agentes ativos nas instâncias selecionadas.
        </p>
      )}

      <div aria-label="Conversões dos agentes" role="group" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {conversions.map((c) => (
          <Kpi key={c.kind} label={c.label} value={int(n(c.kind))} hint={c.hint} icon={c.icon}><Delta current={n(c.kind)} previous={p(c.kind)} /></Kpi>
        ))}
      </div>

      <div aria-label="Atendimento" role="group" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Atendimentos" value={int(n("opened"))} hint="abertos no período" icon={MessageSquare}><Delta current={n("opened")} previous={p("opened")} /></Kpi>
        <Kpi label="1ª resposta humana" value={formatDuration(d.first_human_seconds)} hint="média, da abertura à resposta" icon={Timer} />
        <Kpi label="Tempo de resolução" value={formatDuration(d.resolution_seconds)} hint="da abertura à finalização" icon={Hourglass} />
        <Kpi label="Resolvidas pela IA" value={aiShare == null ? "Sem dados" : pct(aiShare)} hint="sem passar por pessoa" icon={Bot} />
        <Kpi label="Na fila agora" value={int(d.queue_count)} hint="aguardando uma pessoa" icon={Users} />
        <Kpi label="Fora do horário" value={int(d.outside_hours)} hint="abertos fora do expediente" icon={MoonStar} />
        <Kpi label="Conversas reabertas" value={int(n("reopened"))} icon={RotateCcw}><Delta current={n("reopened")} previous={p("reopened")} goodWhenUp={false} /></Kpi>
        <Kpi label="Passadas para pessoa" value={int(n("handoff"))} icon={Headset}><Delta current={n("handoff")} previous={p("handoff")} /></Kpi>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel eyebrow="Agora" title="Quem está esperando">
          {d.waiting.length === 0 ? <Empty>Ninguém aguardando atendimento agora.</Empty> : (
            <ul aria-label="Fila de espera" className="divide-y">
              {d.waiting.map((w) => (
                <li key={w.conversation_id} className="flex items-center gap-3 py-2 text-sm">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{w.name || "Contato sem nome"}{w.reason ? <span className="text-muted-foreground"> · {w.reason}</span> : null}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">desde {new Date(w.since).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel eyebrow="Motivos" title="Por que procuram você">
          <Ranking rows={d.reasons} label="Motivos de contato" empty="Nenhum atendimento no período." />
        </Panel>
      </div>

      <Panel eyebrow="Horário de pico" title="Atendimentos abertos por dia e hora">
        <div className="overflow-x-auto">
          <table aria-label="Atendimentos por dia e hora" className="w-full min-w-[640px] border-separate border-spacing-0.5 text-[10px] text-muted-foreground">
            <thead><tr><th />{HOURS.map((h) => <th key={h} className="font-normal">{h % 3 === 0 ? `${h}h` : ""}</th>)}</tr></thead>
            <tbody>
              {DOW.map((day, i) => (
                <tr key={day}>
                  <th scope="row" className="pr-2 text-left font-normal">{day}</th>
                  {HOURS.map((h) => {
                    const c = heat.get(`${i + 1}-${h}`) ?? 0;
                    return <td key={h} title={`${day} ${h}h: ${c}`} className="h-5 rounded-sm bg-primary" style={{ opacity: c ? 0.25 + 0.75 * (c / heatMax) : 0.07 }} />;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{peak ? <>Pico: <span className="font-medium text-foreground">{DOW[peak.dow - 1]} às {peak.hour}h</span>, com {int(peak.count)} abertura{peak.count === 1 ? "" : "s"}</> : "Sem aberturas no período."}</p>
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel eyebrow="Canais" title="Por onde chegam">
          <Ranking rows={d.channels} label="Canais" empty="Nenhum atendimento no período." />
        </Panel>
        <Panel eyebrow="Performance por pessoa" title="Quem mais atende">
          <Ranking rows={d.people} label="Quem mais atende" empty="Nenhuma resposta humana no período." />
        </Panel>
      </div>

      {(data.pending_handoffs?.length ?? 0) > 0 && (
        <Panel eyebrow="Pendências" title="Encaminhamentos sem vendedor definido">
          <p className="mb-2 text-xs text-muted-foreground">O agente passou estas conversas adiante, mas nenhum vendedor ficou responsável. Alguém precisa assumir.</p>
          <ul aria-label="Encaminhamentos sem vendedor" className="divide-y text-sm">
            {data.pending_handoffs!.map((h, i) => (
              <li key={`${h.conversation_id}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                <span className="font-medium">{h.contact_name || "Contato sem nome"}</span>
                <span className="text-xs text-muted-foreground">{formatDay(h.created_at)}</span>
                <span className="w-full text-xs text-muted-foreground">{h.reason || "Motivo não registrado"}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel eyebrow="Origem de conversão" title="Conversões por Origem CRM">
        {d.origins.length === 0 ? <Empty>Nenhuma conversão registrada no período.</Empty> : (
          <table aria-label="Conversões por Origem CRM" className="w-full text-sm">
            <thead className="text-xs text-muted-foreground"><tr><th className="py-1 text-left font-normal">Origem CRM</th><th className="text-right font-normal">Leads gerados</th><th className="text-right font-normal">Passados ao time</th><th className="text-right font-normal">Reuniões</th></tr></thead>
            <tbody className="divide-y">
              {d.origins.map((o) => (
                <tr key={o.label}><td className="py-1.5">{o.label}</td><td className="text-right tabular-nums">{int(o.leads)}</td><td className="text-right tabular-nums">{int(o.handoffs)}</td><td className="text-right tabular-nums">{int(o.meetings)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <Panel eyebrow="Atendimento no período">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <p><span className="text-2xl font-bold">{int(seriesTotal)}</span> <span className="text-xs text-muted-foreground">no total</span></p>
          <div role="tablist" aria-label="Série do gráfico" className="inline-flex rounded-lg border bg-muted/40 p-0.5">
            {(Object.keys(SERIES) as SeriesKey[]).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={serie === k} onClick={() => setSerie(k)}
                className={cn("rounded-md px-2.5 py-1 text-xs font-medium", serie === k ? "bg-background shadow-sm" : "text-muted-foreground")}>{SERIES[k]}</button>
            ))}
          </div>
        </div>
        <div className="mt-3 h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={d.series.map((s) => ({ label: bucketLabel(s.bucket), value: Number(s[serie] ?? 0) }))} margin={{ top: 4, right: 4, bottom: 0, left: -20 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} interval="preserveStartEnd" />
              <YAxis tickLine={false} axisLine={false} fontSize={11} allowDecimals={false} />
              <Tooltip cursor={{ fill: "hsl(var(--muted))" }} formatter={(v: number) => [int(v), SERIES[serie]]} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
              <Bar dataKey="value" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>
    </div>
  );
}

export default CrmAgentDashboard;
