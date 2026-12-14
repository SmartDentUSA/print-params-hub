import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Megaphone, RefreshCw, AlertTriangle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { AdDetailDialog } from './ZernioAdDetailDialog';
import { CampaignRevenueDialog } from './CampaignRevenueDialog';
import { AdControls } from './AdControls';
import {
  useZernioAdCampaigns,
  useZernioAds,
  useAdsPeriodInsights,
  useCampaignRevenue,
  type AdAccountRef,
  type ZernioAd,
  type ZernioAdCampaign,
  localIso,
  type DateRange,
} from '@/hooks/social/useZernioAds';

const PERIODS = [
  { value: '7', label: 'Últimos 7 dias' },
  { value: '30', label: 'Últimos 30 dias' },
  { value: '90', label: 'Últimos 90 dias' },
  { value: '365', label: 'Últimos 12 meses' },
  { value: 'mes_atual', label: 'Mês atual' },
  { value: 'mes_passado', label: 'Mês passado' },
  { value: 'ano_atual', label: 'Ano atual' },
  { value: 'ano_passado', label: 'Ano passado' },
  { value: '1100', label: 'Histórico (todo o período)' },
];

/** Valor de "days" que representa o histórico completo (limite Meta ~37 meses). */
const ALL_TIME = '1100';

/** Períodos de calendário: intervalo fechado de datas + nº de dias equivalente (para listas lifetime). */
function calendarRange(v: string): (DateRange & { days: number }) | undefined {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  let from: Date, to: Date;
  if (v === 'mes_atual') { from = new Date(y, m, 1); to = now; }
  else if (v === 'mes_passado') { from = new Date(y, m - 1, 1); to = new Date(y, m, 0); }
  else if (v === 'ano_atual') { from = new Date(y, 0, 1); to = now; }
  else if (v === 'ano_passado') { from = new Date(y - 1, 0, 1); to = new Date(y - 1, 11, 31); }
  else return undefined;
  const days = Math.max(1, Math.round((now.getTime() - from.getTime()) / 86400000) + 1);
  return { fromDate: localIso(from), toDate: localIso(to), days };
}

export function fmtMoney(v?: number | null, currency = 'BRL') {
  if (v === undefined || v === null) return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(v);
}
export function fmtInt(v?: number | null) {
  if (v === undefined || v === null) return '—';
  return new Intl.NumberFormat('pt-BR').format(v);
}
export function fmtPct(v?: number | null) {
  if (v === undefined || v === null) return '—';
  return `${v.toFixed(2)}%`;
}
export function fmtRoi(revenue?: number, spend?: number) {
  if (spend === undefined || spend === null || revenue === undefined || revenue === null) return '—';
  if (spend <= 0) return revenue > 0 ? '∞' : '—';
  const roi = ((revenue - spend) / spend) * 100;
  return `${roi > 0 ? '+' : ''}${roi.toFixed(0)}%`;
}

function StatusBadge({ status }: { status?: string }) {
  const s = (status ?? '').toLowerCase();
  const variant = s === 'active' ? 'default' : s === 'paused' ? 'secondary' : 'outline';
  return <Badge variant={variant as never}>{s || '—'}</Badge>;
}

/** Chave liga/desliga: true ligado, false pausado, null quando o item não pode ser alternado (encerrado, recusado…). */
function switchOf(status?: string): boolean | null {
  const s = (status ?? '').toLowerCase();
  if (s === 'active' || s === 'enabled' || s === 'enable') return true;
  if (s === 'paused' || s === 'disable' || s === 'disabled') return false;
  return null;
}

function budgetLabel(ad: { budget?: { amount?: number; type?: string } | null; currency?: string }) {
  const b = ad.budget;
  if (!b?.amount) return '—';
  const suffix = b.type === 'daily' ? '/dia' : b.type === 'lifetime' ? '/total' : '';
  return `${fmtMoney(b.amount, ad.currency ?? 'BRL')}${suffix}`;
}

export default function ZernioAdsTab() {
  const [platform, setPlatform] = useState('all');
  const [status, setStatus] = useState('active');
  const [days, setDays] = useState('30');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [detail, setDetail] = useState<ZernioAd | null>(null);
  const [revDetail, setRevDetail] = useState<{ id: string; name?: string } | null>(null);

  const range = calendarRange(days);
  const numDays = range ? range.days : Number(days);
  const filters = {
    platform: platform === 'all' ? undefined : platform,
    status: status === 'all' ? undefined : status,
    days: days === ALL_TIME ? undefined : numDays,
  };
  const campaignsQ = useZernioAdCampaigns(filters);
  const adsQ = useZernioAds(filters);

  const campaigns: ZernioAdCampaign[] = campaignsQ.data?.campaigns ?? [];
  const ads: ZernioAd[] = adsQ.data?.ads ?? [];

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return campaigns;
    return campaigns.filter((c) => (c.campaignName ?? '').toLowerCase().includes(term));
  }, [campaigns, search]);

  const adsByCampaign = useMemo(() => {
    const map = new Map<string, ZernioAd[]>();
    for (const a of ads) {
      const k = a.platformCampaignId ?? a.campaignName ?? '';
      map.set(k, [...(map.get(k) ?? []), a]);
    }
    return map;
  }, [ads]);

  const adAccounts = useMemo<AdAccountRef[]>(() => {
    const map = new Map<string, AdAccountRef>();
    for (const c of campaigns) {
      if (!c.platformAdAccountId) continue;
      map.set(`${c.accountId}:${c.platformAdAccountId}`, {
        accountId: c.accountId,
        platformAdAccountId: c.platformAdAccountId,
        platform: c.platform,
      });
    }
    return [...map.values()];
  }, [campaigns]);

  const periodQ = useAdsPeriodInsights(adAccounts, numDays, range);
  const periodByCampaign = periodQ.data?.byCampaign;
  const revenueQ = useCampaignRevenue(days === ALL_TIME ? null : numDays, range);
  const revenueByCampaign = revenueQ.data?.byCampaign;
  const revenueLoaded = !!revenueQ.data;

  /** Conta Meta coberta pelos insights do período: ausência de linha = R$ 0 no período (não o acumulado). */
  const periodCovers = (c: ZernioAdCampaign) =>
    !!periodQ.data && c.platform === 'facebook' && !!c.platformAdAccountId;
  /** Investido da campanha: insights do período; só usa o acumulado quando a plataforma não tem insights por período. */
  const spendOf = (c: ZernioAdCampaign) => {
    const pm = periodByCampaign?.get(c.platformCampaignId ?? '');
    if (pm) return pm.spend;
    if (periodCovers(c)) return 0;
    return c.metrics?.spend;
  };

  const totals = useMemo(() => {
    const acc = { spend: 0, impressions: 0, clicks: 0, conversions: 0 };
    if (!periodByCampaign) return acc;
    const term = search.trim().toLowerCase();
    if (!term) {
      const t = periodQ.data!.totals;
      return { spend: t.spend, impressions: t.impressions, clicks: t.clicks, conversions: t.leads };
    }
    for (const c of filtered) {
      const m = periodByCampaign.get(c.platformCampaignId ?? '');
      if (!m) continue;
      acc.spend += m.spend;
      acc.impressions += m.impressions;
      acc.clicks += m.clicks;
      acc.conversions += m.leads;
    }
    return acc;
  }, [filtered, periodByCampaign, periodQ.data, search]);

  const revenueTotal = useMemo(() => {
    if (!revenueByCampaign) return undefined;
    const term = search.trim().toLowerCase();
    if (!term) return revenueQ.data?.total ?? 0;
    let sum = 0;
    for (const c of filtered) sum += revenueByCampaign.get(c.platformCampaignId ?? '')?.revenue ?? 0;
    return sum;
  }, [filtered, revenueByCampaign, revenueQ.data, search]);

  const loading = campaignsQ.isLoading || adsQ.isLoading || periodQ.isLoading;
  const err = (campaignsQ.error ?? adsQ.error) as Error | null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={platform} onValueChange={setPlatform}>
          <SelectTrigger className="w-[170px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as plataformas</SelectItem>
            <SelectItem value="facebook">Facebook / Instagram</SelectItem>
            <SelectItem value="google">Google</SelectItem>
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos os status</SelectItem>
            <SelectItem value="active">Ativos</SelectItem>
            <SelectItem value="paused">Pausados</SelectItem>
          </SelectContent>
        </Select>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-[220px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {PERIODS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input
          className="w-[240px]"
          placeholder="Buscar campanha..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button
          variant="outline"
          size="sm"
          onClick={() => { campaignsQ.refetch(); adsQ.refetch(); periodQ.refetch(); revenueQ.refetch(); }}
          disabled={loading}
        >
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
          Atualizar
        </Button>
      </div>

      {err && (
        <Card className="border-destructive/40">
          <CardContent className="flex items-start gap-2 py-4 text-sm text-destructive">
            <AlertTriangle className="w-4 h-4 mt-0.5" />
            <span>Não foi possível ler os anúncios na Zernio: {err.message}</span>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-7">
        {[
          { label: 'Investimento', value: fmtMoney(totals.spend) },
          { label: 'Impressões', value: fmtInt(totals.impressions) },
          { label: 'Cliques', value: fmtInt(totals.clicks) },
          { label: 'Leads', value: fmtInt(totals.conversions) },
          { label: 'Custo por lead', value: fmtMoney(totals.conversions > 0 ? totals.spend / totals.conversions : undefined) },
          { label: 'Faturamento (CRM)', value: fmtMoney(revenueTotal) },
          { label: 'ROI', value: periodByCampaign ? fmtRoi(revenueTotal, totals.spend) : '—' },
        ].map((k) => (
          <Card key={k.label}>
            <CardContent className="py-4">
              <p className="text-xs text-muted-foreground">{k.label}</p>
              <p className="text-xl font-bold">{k.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Métricas do período selecionado ({PERIODS.find((p) => p.value === days)?.label.toLowerCase()})
        {periodQ.data ? `: ${periodQ.data.fromDate} a ${periodQ.data.toDate}` : ''}. Somente contas Meta
        possuem insights por período na Zernio; valores dos anúncios (linhas filhas) são acumulados desde o início.
      </p>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Megaphone className="w-4 h-4 text-primary" />
            Campanhas de anúncios ({filtered.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : filtered.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">Nenhuma campanha para os filtros escolhidos.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left">Nome</th>
                    <th className="px-3 py-2 text-left">Conta</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-3 py-2 text-left">Controle</th>
                    <th className="px-3 py-2 text-right">Orçamento</th>
                    <th className="px-3 py-2 text-right">Investido</th>
                    <th className="px-3 py-2 text-right">Receita</th>
                    <th className="px-3 py-2 text-right">ROI</th>
                    <th className="px-3 py-2 text-right">Vendas</th>
                    <th className="px-3 py-2 text-right" title="Média de dias entre a criação do negócio e a primeira entrada ganha no funil de CS/Onboarding">
                      Lead time (Deal criado → Ganho CS)
                    </th>
                    <th className="px-3 py-2 text-right">Impressões</th>
                    <th className="px-3 py-2 text-right">Cliques</th>
                    <th className="px-3 py-2 text-right">CTR</th>
                    <th className="px-3 py-2 text-right">CPC</th>
                    <th className="px-3 py-2 text-right">Leads</th>
                    <th className="px-3 py-2 text-right">Custo/lead</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((c) => {
                    const key = c.platformCampaignId ?? c.campaignName;
                    const children = adsByCampaign.get(c.platformCampaignId ?? '') ?? [];
                    const isOpen = !!open[key];
                    const pm = periodByCampaign?.get(c.platformCampaignId ?? '');
                    const pLeads = pm?.leads;
                    const pCpl = pm && pLeads ? pm.spend / pLeads : undefined;
                    const spend = spendOf(c);
                    const rev = revenueLoaded
                      ? revenueByCampaign?.get(c.platformCampaignId ?? '')?.revenue ?? 0
                      : undefined;
                    const rq = revenueByCampaign?.get(c.platformCampaignId ?? '');
                    return (
                      <>
                        <tr key={key} className="border-b hover:bg-muted/30">
                          <td className="px-3 py-2">
                            <button
                              className="flex items-center gap-1 text-left font-medium"
                              onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))}
                            >
                              {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                              <span className="line-clamp-1">{c.campaignName}</span>
                              <Badge variant="outline" className="ml-2">{children.length || c.adCount || 0} anúncios</Badge>
                            </button>
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">{c.platformAdAccountName ?? '—'}</td>
                          <td className="px-3 py-2"><StatusBadge status={c.status} /></td>
                          <td className="px-3 py-2">
                            <AdControls
                              target={{
                                kind: 'campaign',
                                name: c.campaignName,
                                platform: c.platform,
                                switchedOn: switchOf(c.status),
                                campaignId: c.platformCampaignId,
                                budget: c.budget,
                                budgetLevel: c.budgetLevel,
                                currency: c.currency,
                              }}
                            />
                          </td>
                          <td className="px-3 py-2 text-right">{budgetLabel(c)}</td>
                          <td className="px-3 py-2 text-right font-medium">{fmtMoney(spend, c.currency)}</td>
                          <td className="px-3 py-2 text-right font-medium">
                            <button
                              className="underline-offset-2 hover:underline disabled:no-underline"
                              disabled={!c.platformCampaignId}
                              onClick={() =>
                                c.platformCampaignId &&
                                setRevDetail({ id: c.platformCampaignId, name: c.campaignName })
                              }
                            >
                              {fmtMoney(rev, c.currency)}
                            </button>
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-medium ${
                              rev !== undefined && spend
                                ? rev - spend >= 0
                                  ? 'text-emerald-600'
                                  : 'text-destructive'
                                : ''
                            }`}
                          >
                            {fmtRoi(rev, spend)}
                          </td>
                          <td className="px-3 py-2 text-right">{fmtInt(rq?.wonDeals)}</td>
                          <td className="px-3 py-2 text-right">
                            {rq?.leadTimeDays === null || rq?.leadTimeDays === undefined ? '—' : `${rq.leadTimeDays} d`}
                          </td>
                          <td className="px-3 py-2 text-right">{fmtInt(pm?.impressions)}</td>
                          <td className="px-3 py-2 text-right">{fmtInt(pm?.clicks)}</td>
                          <td className="px-3 py-2 text-right">{fmtPct(pm?.ctr)}</td>
                          <td className="px-3 py-2 text-right">{fmtMoney(pm?.cpc, c.currency)}</td>
                          <td className="px-3 py-2 text-right">{fmtInt(pLeads)}</td>
                          <td className="px-3 py-2 text-right">{fmtMoney(pCpl, c.currency)}</td>
                        </tr>
                        {isOpen &&
                          children.map((a) => (
                            <tr key={a._id} className="border-b bg-muted/10 text-xs hover:bg-muted/30">
                              <td className="px-3 py-2 pl-10">
                                <button className="flex items-center gap-2 text-left" onClick={() => setDetail(a)}>
                                  {a.creative?.thumbnailUrl ? (
                                    <img src={a.creative.thumbnailUrl} alt={a.name} className="h-8 w-8 rounded object-cover" loading="lazy" />
                                  ) : (
                                    <span className="h-8 w-8 rounded bg-muted" />
                                  )}
                                  <span>
                                    <span className="block font-medium underline-offset-2 hover:underline">{a.name}</span>
                                    <span className="block text-muted-foreground">{a.adSetName}</span>
                                  </span>
                                </button>
                              </td>
                              <td className="px-3 py-2 text-muted-foreground">{a.platform}</td>
                              <td className="px-3 py-2"><StatusBadge status={a.status} /></td>
                              <td className="px-3 py-2">
                                <AdControls
                                  target={{
                                    kind: 'ad',
                                    name: a.name,
                                    platform: a.platform,
                                    switchedOn: switchOf(a.configuredStatus ?? a.status),
                                    adId: a._id,
                                    adSetId: a.platformAdSetId,
                                    budget: a.budget,
                                    budgetLevel: a.budgetLevel,
                                    currency: a.currency,
                                  }}
                                />
                              </td>
                              <td className="px-3 py-2 text-right">{budgetLabel(a)}</td>
                              <td className="px-3 py-2 text-right">{fmtMoney(a.metrics?.spend, a.currency)}</td>
                              <td className="px-3 py-2 text-right text-muted-foreground">—</td>
                              <td className="px-3 py-2 text-right text-muted-foreground">—</td>
                              <td className="px-3 py-2 text-right text-muted-foreground">—</td>
                              <td className="px-3 py-2 text-right text-muted-foreground">—</td>
                              <td className="px-3 py-2 text-right">{fmtInt(a.metrics?.impressions)}</td>
                              <td className="px-3 py-2 text-right">{fmtInt(a.metrics?.clicks)}</td>
                              <td className="px-3 py-2 text-right">{fmtPct(a.metrics?.ctr)}</td>
                              <td className="px-3 py-2 text-right">{fmtMoney(a.metrics?.cpc, a.currency)}</td>
                              <td className="px-3 py-2 text-right">{fmtInt(a.metrics?.actions?.lead ?? a.metrics?.conversions)}</td>
                              <td className="px-3 py-2 text-right">
                                {(() => {
                                  const adLeads = a.metrics?.actions?.lead ?? a.metrics?.conversions ?? 0;
                                  const adSpend = a.metrics?.spend;
                                  if (!adLeads || !adSpend) return <span className="text-muted-foreground">—</span>;
                                  return fmtMoney(adSpend / adLeads, a.currency);
                                })()}
                              </td>
                            </tr>
                          ))}
                      </>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <AdDetailDialog ad={detail} days={numDays} onClose={() => setDetail(null)} />
      <CampaignRevenueDialog
        campaignId={revDetail?.id ?? null}
        campaignName={revDetail?.name}
        days={days === ALL_TIME ? null : numDays}
        range={range}
        onClose={() => setRevDetail(null)}
      />
    </div>
  );
}