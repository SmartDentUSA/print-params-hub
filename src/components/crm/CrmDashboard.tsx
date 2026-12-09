import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  AlarmClock, BadgeCheck, CalendarClock, CalendarRange, CircleX, FilePlus2, FileText, Kanban, Loader2, type LucideIcon, Presentation, Receipt, RefreshCw, Target,
  Timer, TrendingDown, TrendingUp, UserRound, Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { crmCall, DASHBOARD_PERIODS, type CrmDashboardResponse, type DashboardPeriod } from "@/lib/crm/api";
import { conversionRate, deltaPct, formatBRL, formatDay } from "@/lib/crm/format";
import { cn } from "@/lib/utils";

export const int = (n: number) => Number(n ?? 0).toLocaleString("pt-BR");
export const pct = (n: number) => `${n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const compactBRL = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Variação contra o período anterior; `goodWhenUp=false` para indicadores em que cair é bom (perdas). */
export function Delta({ current, previous, goodWhenUp = true }: { current: number; previous: number; goodWhenUp?: boolean }) {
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

export function Kpi({ label, value, hint, icon: Icon, children }: { label: string; value: string; hint?: string; icon: LucideIcon; children?: ReactNode }) {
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

export function Panel({ eyebrow, title, children, className }: { eyebrow: string; title?: string; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title ?? eyebrow} className={cn("rounded-xl border bg-card p-4", className)}>
      <p className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">{eyebrow}</p>
      {title && <h3 className="mt-1 text-base font-semibold">{title}</h3>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function RankRow({ index, label, right, sub, share }: { index: number; label: string; right: string; sub?: string; share: number }) {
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
export function Tile({ label, value, icon: Icon, tone }: { label: string; value: string; icon: LucideIcon; tone?: string }) {
  return (
    <div className="rounded-lg border bg-muted/30 p-3">
      <dt className="flex items-start gap-1.5 text-xs leading-tight text-muted-foreground"><Icon className={cn("mt-px h-3.5 w-3.5 shrink-0", tone)} />{label}</dt>
      <dd className={cn("mt-1.5 text-2xl font-bold tabular-nums tracking-tight", tone)}>{value}</dd>
    </div>
  );
}
const STAGE_GRID = "grid grid-cols-[minmax(0,1fr)_3rem_7.5rem] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(0,170px)_minmax(0,1fr)_3.5rem_8rem_6rem]";
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;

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
  const lostTotal = Math.max(1, lost.count);
  const openTotal = Math.max(1, d.open.count);
  const mt = d.activities;
  const ck = d.period.cycle_kinds;
  const kinds = d.period.kind_metrics;
  const days = (n: number | null | undefined) => (n == null ? "—" : `${Number(n).toLocaleString("pt-BR")} dias`);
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
        <section aria-label="Receita fechada" className="rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between gap-2"><h3 className="text-xs text-muted-foreground">Receita fechada</h3><Receipt className="h-4 w-4 text-primary" /></div>
          <p className="mt-2 text-2xl font-bold">{formatBRL(won.value)}</p>
          <Delta current={won.value} previous={prev.won.value} />
          {kinds && <dl className="mt-3 divide-y border-t">
            {([{ label: "Receita de equipamentos", metric: kinds.equipment }, { label: "Receita de insumos", metric: kinds.supplies }] as const).map(({ label, metric }) => (
              <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-2 py-2">
                <dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm font-semibold tabular-nums">{formatBRL(metric.revenue)}</dd>
              </div>
            ))}
            {(kinds.other.won > 0 || kinds.other.lost > 0) && <div className="flex flex-wrap justify-between gap-2 pt-2 text-[11px] text-muted-foreground"><dt>Outros / sem itens classificados</dt><dd>{formatBRL(kinds.other.revenue)}</dd></div>}
          </dl>}
        </section>
        <Kpi label="Negócios ganhos" value={int(won.count)} icon={BadgeCheck}><Delta current={won.count} previous={prev.won.count} /></Kpi>
        <section aria-label="Taxa de conversão" className="rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between gap-2"><h3 className="text-xs text-muted-foreground">Taxa de conversão</h3><Target className="h-4 w-4 text-primary" /></div>
          <p className="mt-2 text-2xl font-bold">{pct(conversionRate(won.count, lost.count))}</p>
          <p className="mt-1 text-xs text-muted-foreground">ganhos ÷ encerrados</p>
          {kinds && <dl className="mt-3 divide-y border-t">
            {([{ label: "Equipamentos", metric: kinds.equipment }, { label: "Insumos", metric: kinds.supplies }] as const).map(({ label, metric }) => (
              <div key={label} className="flex items-start justify-between gap-2 py-2">
                <dt className="text-xs text-muted-foreground">{label}<span className="mt-0.5 block text-[11px]">{int(metric.won)} ganhos · {int(metric.lost)} perdidos</span></dt>
                <dd className="text-sm font-semibold tabular-nums">{pct(conversionRate(metric.won, metric.lost))}</dd>
              </div>
            ))}
          </dl>}
        </section>
        <Kpi label="Ticket médio" value={formatBRL(ticket)} hint="por negócio ganho" icon={Wallet}><Delta current={ticket} previous={prevTicket} /></Kpi>
        {ck ? (
          <section aria-label="Ciclo de venda" className="rounded-xl border bg-card p-4">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-xs text-muted-foreground">Ciclo de venda</h3>
              <span className="rounded-md border p-1.5 text-primary"><Timer className="h-3.5 w-3.5" /></span>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-3">
              {[{ label: "Equipamentos", c: ck.equipment }, { label: "Insumos", c: ck.supplies }].map(({ label, c }) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
                  <dd>
                    <span className="block text-2xl font-bold tabular-nums tracking-tight">{days(c.days)}</span>
                    <span className="block text-xs text-muted-foreground">{int(c.count)} {c.count === 1 ? "ganho" : "ganhos"}</span>
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-1 text-xs text-muted-foreground">criação → ganho, pelos itens do negócio</p>
          </section>
        ) : (
          <Kpi label="Ciclo de venda" value={days(d.period.cycle_days)} hint="criação → ganho" icon={Timer} />
        )}
        <Kpi label="Negócios criados" value={int(d.period.created.count)} icon={FilePlus2}><Delta current={d.period.created.count} previous={prev.created.count} /></Kpi>
        <Kpi label="Negócios perdidos" value={int(lost.count)} icon={CircleX}><Delta current={lost.count} previous={prev.lost.count} goodWhenUp={false} /></Kpi>
        <Kpi label="Valor perdido" value={formatBRL(lost.value)} icon={TrendingDown}><Delta current={lost.value} previous={prev.lost.value} goodWhenUp={false} /></Kpi>
        <Kpi label="Propostas emitidas" value={int(d.proposals.count)} hint={formatBRL(d.proposals.value)} icon={FileText} />
      </div>

      {kinds && <p className="text-xs text-muted-foreground">Classificação pelos itens do negócio, igual ao ciclo de venda. Negócios com equipamentos e insumos contam uma vez, em Equipamentos; demais produtos e negócios sem itens ficam em Outros.</p>}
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
            <ol aria-label="Motivos de perda" className="divide-y">{d.loss_reasons.map((r, i) => (
              <li key={r.reason} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-3 py-2.5 first:pt-0 last:pb-0">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-destructive/10 text-[11px] font-semibold tabular-nums text-destructive">{i + 1}</span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" title={r.reason}>{r.reason}</p>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-destructive/70" style={{ width: `${Math.max(2, r.count / maxLoss * 100)}%` }} /></div>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold tabular-nums">{int(r.count)} <span className="text-xs font-normal text-muted-foreground">· {pct(r.count / lostTotal * 100)}</span></p>
                  <p className="text-xs tabular-nums text-muted-foreground">{formatBRL(r.value)}</p>
                </div>
              </li>
            ))}</ol>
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
        <div className={cn(STAGE_GRID, "border-b pb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground")}>
          <span>Etapa</span><span className="hidden sm:block" /><span className="text-right">Negócios</span><span className="text-right">Valor</span><span className="hidden text-right sm:block">Tempo médio</span>
        </div>
        <ul aria-label="Etapas do funil" className="divide-y">
          {stageRows.map(({ stage, t }) => {
            const count = t?.count ?? 0;
            return (
              <li key={stage.id} className={cn(STAGE_GRID, "py-2.5 text-sm", count === 0 && "text-muted-foreground")}>
                <span className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: stage.color ?? "hsl(var(--primary))" }} />
                  <span className="truncate font-medium" title={stage.display_name}>{stage.display_name}</span>
                </span>
                <div className="order-last col-span-3 flex items-center gap-2 sm:order-none sm:col-span-1">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full" style={{ width: `${count / maxStage * 100}%`, background: stage.color ?? "hsl(var(--primary))" }} />
                  </div>
                  <span className="w-11 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{pct(count / openTotal * 100)}</span>
                </div>
                <span className="text-right font-semibold tabular-nums">{int(count)}</span>
                <span className="text-right text-xs tabular-nums text-muted-foreground">{formatBRL(t?.value ?? 0)}</span>
                <span className="hidden text-right sm:block">
                  {t?.avg_days != null
                    ? <span title="Tempo médio dos negócios nesta etapa" className="inline-block rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">{int(t.avg_days)} dias</span>
                    : <span className="text-xs text-muted-foreground">—</span>}
                </span>
              </li>
            );
          })}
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
          <dl className="grid grid-cols-3 gap-3">
            <Tile label="Atrasadas" value={int(mt.overdue)} icon={AlarmClock} tone={mt.overdue > 0 ? "text-destructive" : undefined} />
            <Tile label="Para hoje" value={int(mt.today)} icon={CalendarRange} />
            <Tile label="Concluídas no período" value={int(mt.done)} icon={BadgeCheck} />
          </dl>
          <dl aria-label="Apresentações" className="mt-3 grid grid-cols-3 gap-3 border-t pt-3">
            <Tile label="Apresentações agendadas" value={int(mt.meetings_scheduled ?? 0)} icon={CalendarClock} />
            <Tile label="Apresentações realizadas" value={int(mt.meetings_done ?? 0)} icon={Presentation} />
            <Tile label="Taxa de conversão de apresentações" value={mt.meetings_deals ? pct((mt.meetings_won ?? 0) / mt.meetings_deals * 100) : "—"} icon={Target} />
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">Conta as atividades e reuniões registradas aqui no CRM. Conversão: negócios ganhos entre os que tiveram apresentação realizada no período.</p>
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
