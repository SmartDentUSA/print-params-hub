import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  AlarmClock, BadgeCheck, CalendarRange, CircleX, FilePlus2, FileText, Kanban, Loader2, type LucideIcon, Receipt, RefreshCw, Target,
  Timer, TrendingDown, TrendingUp, UserRound, Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { crmCall, DASHBOARD_PERIODS, type CrmDashboardResponse, type DashboardPeriod } from "@/lib/crm/api";
import { conversionRate, deltaPct, formatBRL, formatDay } from "@/lib/crm/format";
import { cn } from "@/lib/utils";

const int = (n: number) => Number(n ?? 0).toLocaleString("pt-BR");
const pct = (n: number) => `${n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const compactBRL = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Variação contra o período anterior; `goodWhenUp=false` para indicadores em que cair é bom (perdas). */
function Delta({ current, previous, goodWhenUp = true }: { current: number; previous: number; goodWhenUp?: boolean }) {
  const d = deltaPct(current, previous);
  if (d == null) return <span className="text-xs text-muted-foreground">sem base de comparação</span>;
  const good = d === 0 ? null : (d > 0) === goodWhenUp;
  const Icon = d < 0 ? TrendingDown : TrendingUp;
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", good == null ? "text-muted-foreground" : good ? "text-emerald-700" : "text-destructive")}>
      <Icon className="h-3 w-3" /> {d > 0 ? "+" : ""}{pct(d)} <span className="font-normal text-muted-foreground">vs. anterior</span>
    </span>
  );
}

function Kpi({ label, value, hint, icon: Icon, children }: { label: string; value: string; hint?: string; icon: LucideIcon; children?: ReactNode }) {
  return (
    <section aria-label={label} className="rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-xs text-muted-foreground">{label}</h3>
        <span className="rounded-md border p-1.5 text-primary"><Icon className="h-3.5 w-3.5" /></span>
      </div>
      <p className="mt-2 text-2xl font-bold tracking-tight">{value}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">{hint && <span>{hint}</span>}{children}</div>
    </section>
  );
}

function Panel({ eyebrow, title, children, className }: { eyebrow: string; title?: string; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title ?? eyebrow} className={cn("rounded-xl border bg-card p-4", className)}>
      <p className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">{eyebrow}</p>
      {title && <h3 className="mt-1 text-base font-semibold">{title}</h3>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function RankRow({ index, label, right, sub, share }: { index: number; label: string; right: string; sub?: string; share: number }) {
  return (
    <li className="space-y-1">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="w-5 shrink-0 font-mono text-[11px] text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
        <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
        <span className="shrink-0 font-semibold">{right}</span>
      </div>
      <div className="ml-7 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, Math.min(100, share))}%` }} /></div>
      {sub && <p className="ml-7 text-[11px] text-muted-foreground">{sub}</p>}
    </li>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;

const SERIES = { revenue: "Receita", won: "Ganhos", created: "Criados" } as const;
type SeriesKey = keyof typeof SERIES;

export function CrmDashboard() {
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value: string | null) =>
    setParams((prev) => { const n = new URLSearchParams(prev); if (value) n.set(key, value); else n.delete(key); return n; }, { replace: true });
  const periodParam = params.get("crm_dash_period") ?? "month";
  const period = (periodParam in DASHBOARD_PERIODS ? periodParam : "month") as DashboardPeriod;
  const owner = params.get("crm_owner");
  const pipelineId = Number(params.get("crm_pipeline") ?? 18784);
  const [serie, setSerie] = useState<SeriesKey>("revenue");

  const q = useQuery({
    queryKey: ["crm-dashboard", period, pipelineId, owner], placeholderData: keepPreviousData, refetchInterval: 300_000,
    queryFn: () => crmCall<CrmDashboardResponse>("dashboard", { period, pipeline_id: pipelineId, owner: owner ?? undefined }),
  });
  const data = q.data;

  if (q.isLoading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !data) {
    return (
      <div className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
        <p className="font-medium">Não foi possível abrir o dashboard</p>
        <p className="mt-1 text-sm text-muted-foreground">{(q.error as Error)?.message}</p>
        <Button variant="outline" className="mt-4" onClick={() => q.refetch()}>Tentar novamente</Button>
      </div>
    );
  }

  const d = data.dashboard;
  const ownerLabel = data.me.is_admin
    ? data.owner === "all" ? "todos os vendedores" : data.sellers.find((s) => s.id === data.owner)?.nome ?? "vendedor"
    : data.me.name;
  const won = d.period.won, lost = d.period.lost, prev = d.previous;
  const ticket = won.count ? won.value / won.count : 0;
  const prevTicket = prev.won.count ? prev.won.value / prev.won.count : 0;
  const seriesTotal = d.series.reduce((a, p) => a + Number(p[serie] ?? 0), 0);
  const bucketLabel = (b: string) => data.range.bucket === "month" ? b.slice(0, 7).split("-").reverse().join("/") : formatDay(b).slice(0, 5);
  const fmtSerie = (v: number) => (serie === "revenue" ? formatBRL(v) : int(v));
  const stageRows = data.stages.map((s) => ({ stage: s, t: d.open.stages.find((x) => x.stage_id === s.id) }));
  const maxStage = Math.max(1, ...stageRows.map((r) => r.t?.count ?? 0));
  const maxLoss = Math.max(1, ...d.loss_reasons.map((r) => r.count));
  const createdTotal = Math.max(1, d.period.created.count);
  const maxSeller = Math.max(1, ...d.sellers.map((s) => s.revenue));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">Resultados de {ownerLabel} · {DASHBOARD_PERIODS[period].toLowerCase()}, em todos os funis</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={period} onValueChange={(v) => setParam("crm_dash_period", v === "month" ? null : v)}>
            <SelectTrigger aria-label="Período" className="h-9 w-auto gap-2"><CalendarRange className="h-4 w-4 text-muted-foreground" /><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(DASHBOARD_PERIODS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
          </Select>
          {data.me.is_admin && (
            <Select value={data.owner} onValueChange={(v) => setParam("crm_owner", v === "all" ? null : v)}>
              <SelectTrigger aria-label="Responsável" className="h-9 w-auto gap-2"><UserRound className="h-4 w-4 text-muted-foreground" /><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os vendedores</SelectItem>
                {data.sellers.map((s) => <SelectItem key={s.id} value={s.id}>{s.nome}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" size="icon" aria-label="Atualizar" onClick={() => q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={cn("h-4 w-4", q.isFetching && "animate-spin")} />
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Kpi label="Receita fechada" value={formatBRL(won.value)} icon={Receipt}><Delta current={won.value} previous={prev.won.value} /></Kpi>
        <Kpi label="Negócios ganhos" value={int(won.count)} icon={BadgeCheck}><Delta current={won.count} previous={prev.won.count} /></Kpi>
        <Kpi label="Taxa de conversão" value={pct(conversionRate(won.count, lost.count))} hint="ganhos ÷ encerrados" icon={Target} />
        <Kpi label="Ticket médio" value={formatBRL(ticket)} hint="por negócio ganho" icon={Wallet}><Delta current={ticket} previous={prevTicket} /></Kpi>
        <Kpi label="Ciclo de venda" value={d.period.cycle_days == null ? "—" : `${d.period.cycle_days.toLocaleString("pt-BR")} dias`} hint="criação → ganho" icon={Timer} />
        <Kpi label="Negócios criados" value={int(d.period.created.count)} icon={FilePlus2}><Delta current={d.period.created.count} previous={prev.created.count} /></Kpi>
        <Kpi label="Negócios perdidos" value={int(lost.count)} icon={CircleX}><Delta current={lost.count} previous={prev.lost.count} goodWhenUp={false} /></Kpi>
        <Kpi label="Valor perdido" value={formatBRL(lost.value)} icon={TrendingDown}><Delta current={lost.value} previous={prev.lost.value} goodWhenUp={false} /></Kpi>
        <Kpi label="Propostas emitidas" value={int(d.proposals.count)} hint={formatBRL(d.proposals.value)} icon={FileText} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel eyebrow="Vendas no período">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xl font-bold">{fmtSerie(seriesTotal)} <span className="text-xs font-normal text-muted-foreground">no total</span></p>
            <div role="group" aria-label="Série do gráfico" className="flex rounded-lg border p-0.5">
              {(Object.keys(SERIES) as SeriesKey[]).map((k) => (
                <button key={k} type="button" aria-pressed={serie === k} onClick={() => setSerie(k)}
                  className={cn("rounded-md px-2.5 py-1 text-xs", serie === k ? "bg-muted font-medium" : "text-muted-foreground")}>{SERIES[k]}</button>
              ))}
            </div>
          </div>
          <div className="mt-3 h-56" data-testid="crm-dashboard-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.series} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="bucket" tickFormatter={bucketLabel} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis width={serie === "revenue" ? 64 : 32} tickFormatter={(v) => (serie === "revenue" ? compactBRL(v) : int(v))} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: "hsl(var(--muted))" }} labelFormatter={(b) => formatDay(String(b))} formatter={(v: number) => [fmtSerie(Number(v)), SERIES[serie]]}
                  contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12, color: "hsl(var(--popover-foreground))" }} />
                <Bar dataKey={serie} fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel eyebrow="Motivos de perda" title="Por que os negócios são perdidos">
          {d.loss_reasons.length === 0 ? <Empty>Nenhum negócio perdido no período.</Empty> : (
            <ul className="space-y-3">{d.loss_reasons.map((r, i) => (
              <RankRow key={r.reason} index={i} label={r.reason} right={int(r.count)} sub={formatBRL(r.value)} share={r.count / maxLoss * 100} />
            ))}</ul>
          )}
        </Panel>
      </div>

      <Panel eyebrow="Negócios em aberto agora" title={`${int(d.open.count)} negócios · ${formatBRL(d.open.value)}`}>
        <div className="mb-3">
          <Select value={String(data.pipeline.piperun_pipeline_id)} onValueChange={(v) => setParam("crm_pipeline", v)}>
            <SelectTrigger aria-label="Selecionar funil" className="h-9 w-full gap-2 sm:w-[280px]">
              <Kanban className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-left"><SelectValue /></span>
            </SelectTrigger>
            <SelectContent>{(data.pipelines?.length ? data.pipelines : [data.pipeline]).map((p) => (
              <SelectItem key={p.id} value={String(p.piperun_pipeline_id)}>{p.display_name}</SelectItem>
            ))}</SelectContent>
          </Select>
        </div>
        <ul aria-label="Etapas do funil" className="space-y-2">
          {stageRows.map(({ stage, t }) => (
            <li key={stage.id} className="grid grid-cols-[minmax(0,180px)_1fr_auto] items-center gap-3 text-sm">
              <span className="truncate" title={stage.display_name}>{stage.display_name}</span>
              <div className="h-5 overflow-hidden rounded bg-muted">
                <div className="h-full rounded" style={{ width: `${(t?.count ?? 0) / maxStage * 100}%`, background: stage.color ?? "hsl(var(--primary))" }} />
              </div>
              <span className="w-56 text-right text-xs text-muted-foreground">
                <span className="text-sm font-semibold text-foreground">{int(t?.count ?? 0)}</span> · {formatBRL(t?.value ?? 0)}
                {t?.avg_days != null && <> · {int(t.avg_days)} dias na etapa</>}
              </span>
            </li>
          ))}
        </ul>
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel eyebrow="Origem dos negócios" title={`${int(d.period.created.count)} negócios criados no período`}>
          {d.origins.length === 0 ? <Empty>Nenhum negócio criado no período.</Empty> : (
            <ul className="space-y-3">{d.origins.map((o, i) => (
              <RankRow key={o.origin} index={i} label={o.origin} right={int(o.count)} sub={`${pct(o.count / createdTotal * 100)} do total`} share={o.count / createdTotal * 100} />
            ))}</ul>
          )}
        </Panel>

        <Panel eyebrow="Tarefas" title="Atividades dos negócios">
          <dl className="grid grid-cols-3 gap-3 text-center">
            {[
              { label: "Atrasadas", value: d.activities.overdue, icon: AlarmClock, tone: d.activities.overdue > 0 ? "text-destructive" : "" },
              { label: "Para hoje", value: d.activities.today, icon: CalendarRange, tone: "" },
              { label: "Concluídas no período", value: d.activities.done, icon: BadgeCheck, tone: "" },
            ].map((a) => (
              <div key={a.label} className="rounded-lg border p-3">
                <a.icon className={cn("mx-auto h-4 w-4 text-muted-foreground", a.tone)} />
                <dd className={cn("mt-1 text-2xl font-bold", a.tone)}>{int(a.value)}</dd>
                <dt className="text-xs text-muted-foreground">{a.label}</dt>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">Conta as atividades registradas aqui no CRM.</p>
        </Panel>
      </div>

      {data.me.is_admin && data.owner === "all" && (
        <Panel eyebrow="Desempenho por vendedor" title="Quem está vendendo mais · vendedores ativos">
          {d.sellers.length === 0 ? <Empty>Sem movimento de vendedores ativos no período.</Empty> : (
            <ul className="grid gap-x-8 gap-y-3 lg:grid-cols-2">{d.sellers.map((s, i) => (
              <RankRow key={s.name} index={i} label={s.name} right={formatBRL(s.revenue)} share={s.revenue / maxSeller * 100}
                sub={`${int(s.won)} ganhos · ${int(s.lost)} perdidos · ${int(s.created)} criados · conversão ${pct(conversionRate(s.won, s.lost))}`} />
            ))}</ul>
          )}
          {d.inactive_sellers && d.inactive_sellers.sellers > 0 && (
            <p role="note" aria-label="Reativados de vendedores inativos" className="mt-4 rounded-lg border border-dashed bg-muted/40 px-3 py-2 text-sm">
              <span className="font-semibold">Reativados de vendedores inativos:</span> {int(d.inactive_sellers.lost)} negócios perdidos · {formatBRL(d.inactive_sellers.lost_value)}
              <span className="block text-xs text-muted-foreground">Soma dos negócios perdidos no período que estavam com {int(d.inactive_sellers.sellers)} {d.inactive_sellers.sellers === 1 ? "vendedor que não está mais ativo" : "vendedores que não estão mais ativos"}.</span>
            </p>
          )}
        </Panel>
      )}
    </div>
  );
}

export default CrmDashboard;
