import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export interface AdMetrics {
  spend?: number;
  impressions?: number;
  reach?: number;
  clicks?: number;
  engagement?: number;
  ctr?: number;
  cpc?: number;
  cpm?: number;
  conversions?: number;
  costPerConversion?: number;
  actions?: Record<string, number>;
  purchaseValue?: number;
  roas?: number;
  lastSyncedAt?: string;
}

export interface ZernioAd {
  _id: string;
  name: string;
  platform: string;
  status: string;
  platformStatus?: string;
  /** Chave liga/desliga do próprio anúncio (ACTIVE/PAUSED), independente da campanha. */
  configuredStatus?: string;
  platformAdId: string;
  platformAdSetId?: string;
  platformCampaignId?: string;
  platformAdAccountId?: string;
  platformAdAccountName?: string;
  accountId: string;
  profileId?: string;
  campaignName?: string;
  adSetName?: string;
  goal?: string;
  currency?: string;
  creativeType?: string;
  budget?: { amount?: number; type?: string } | null;
  campaignBudget?: { amount?: number; type?: string } | null;
  budgetLevel?: string;
  creative?: { thumbnailUrl?: string | null; imageUrl?: string | null; videoUrl?: string | null; instagramPermalinkUrl?: string | null; body?: string | null };
  platformCreatedAt?: string;
  metrics?: AdMetrics;
}

export interface ZernioAdCampaign {
  campaignName: string;
  platformCampaignId: string;
  platform: string;
  status: string;
  platformCampaignStatus?: string;
  reviewStatus?: string;
  adCount?: number;
  currency?: string;
  accountId: string;
  platformAdAccountId?: string;
  platformAdAccountName?: string;
  platformObjective?: string;
  budget?: { amount?: number; type?: string } | null;
  campaignBudget?: { amount?: number; type?: string } | null;
  budgetLevel?: string;
  earliestAd?: string;
  latestAd?: string;
  campaignIssuesInfo?: unknown;
  metrics?: AdMetrics;
}

export interface AdsFilters {
  platform?: string;
  status?: string;
  days?: number;
  search?: string;
}

async function callAds<T>(action: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('social-analytics', {
    body: { action, ...params },
  });
  if (error) throw error;
  return data as T;
}

const PAGE_SIZE = 100; // Zernio limita limit <= 100

async function fetchAllPages<T>(
  action: string,
  key: 'ads' | 'campaigns',
  params: Record<string, unknown>,
  maxPages = 10,
): Promise<T[]> {
  const out: T[] = [];
  let total = Infinity;
  for (let page = 1; page <= maxPages; page++) {
    const res = await callAds<Record<string, unknown>>(action, { ...params, limit: PAGE_SIZE, page });
    const items = (res?.[key] as T[]) ?? [];
    out.push(...items);
    const pagination = res?.pagination as { total?: number } | undefined;
    if (typeof pagination?.total === 'number') total = pagination.total;
    if (items.length < PAGE_SIZE || out.length >= total) break;
  }
  return out;
}

export function useZernioAdCampaigns(filters: AdsFilters) {
  return useQuery({
    queryKey: ['zernio-ad-campaigns', filters],
    queryFn: async () => ({
      campaigns: await fetchAllPages<ZernioAdCampaign>('ads_campaigns', 'campaigns', {
        platform: filters.platform,
        status: filters.status,
        days: filters.days,
      }),
    }),
    staleTime: 5 * 60_000,
  });
}

export function useZernioAds(filters: AdsFilters) {
  return useQuery({
    queryKey: ['zernio-ads', filters],
    queryFn: async () => ({
      ads: await fetchAllPages<ZernioAd>('ads_list', 'ads', {
        platform: filters.platform,
        status: filters.status,
        days: filters.days,
      }, 10),
    }),
    staleTime: 5 * 60_000,
  });
}

export interface DailyInsight {
  date_start: string;
  spend?: string;
  impressions?: string;
  clicks?: string;
  ctr?: string;
  cpc?: string;
  cpm?: string;
  reach?: string;
}

export function useAdDailyInsights(
  accountId: string | null,
  objectId: string | null,
  level: 'ad' | 'adset' | 'campaign',
  days: number,
) {
  return useQuery({
    queryKey: ['zernio-ad-insights', accountId, objectId, level, days],
    enabled: !!accountId && !!objectId,
    queryFn: () =>
      callAds<{ data: DailyInsight[] }>('ads_insights', {
        accountId,
        objectId,
        level,
        days,
        timeIncrement: 1,
        fields: 'spend,impressions,clicks,ctr,cpc,cpm,reach',
      }),
    staleTime: 5 * 60_000,
  });
}
// ---------------------------------------------------------------------------
// Métricas do PERÍODO (Zernio /ads e /ads/campaigns retornam métricas LIFETIME).
// Usamos /ads/insights com fromDate/toDate por conta de anúncios.
// ---------------------------------------------------------------------------

export interface PeriodMetrics {
  spend: number;
  impressions: number;
  clicks: number;
  leads: number;
  ctr?: number;
  cpc?: number;
}

export interface AdAccountRef {
  accountId: string;
  platformAdAccountId: string;
  platform: string;
}

const LEAD_ACTION_TYPES = new Set([
  'lead',
  'onsite_conversion.lead_grouped',
  'offsite_conversion.fb_pixel_lead',
]);

function num(v: unknown) {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : 0;
  return Number.isFinite(n) ? n : 0;
}

function leadsFromActions(actions: unknown): number {
  if (!Array.isArray(actions)) return 0;
  let best = 0;
  for (const a of actions as Array<{ action_type?: string; value?: string }>) {
    if (a?.action_type && LEAD_ACTION_TYPES.has(a.action_type)) best = Math.max(best, num(a.value));
  }
  return best;
}

export function localIso(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function isoDaysAgo(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - (days - 1));
  return localIso(d);
}

export interface DateRange { fromDate: string; toDate: string }

/** Insights agregados no período, por campanha (chave = platformCampaignId). */
export function useAdsPeriodInsights(accounts: AdAccountRef[], days: number, range?: DateRange) {
  // Zernio só expõe insights por conta para Meta/Facebook hoje.
  const supported = accounts.filter((a) => a.platform === 'facebook' && a.platformAdAccountId);
  const key = supported.map((a) => `${a.accountId}:${a.platformAdAccountId}`).sort().join('|');

  return useQuery({
    queryKey: ['zernio-ads-period', key, days, range?.fromDate, range?.toDate],
    enabled: supported.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const fromDate = range?.fromDate ?? isoDaysAgo(days);
      const toDate = range?.toDate ?? localIso(new Date());
      // A Meta pagina insights (25 linhas por página): seguir o cursor `after` até o fim,
      // senão o total do período cobre só as primeiras 25 campanhas.
      const fetchAccount = async (a: AdAccountRef) => {
        const data: Array<Record<string, unknown>> = [];
        let after: string | undefined;
        for (let i = 0; i < 50; i++) {
          const res = await callAds<{ data?: Array<Record<string, unknown>>; paging?: { after?: string } }>(
            'ads_insights',
            {
              accountId: a.accountId,
              objectId: a.platformAdAccountId,
              level: 'campaign',
              fromDate,
              toDate,
              fields: 'campaign_id,spend,impressions,clicks,ctr,cpc,actions',
              ...(after ? { after } : {}),
            },
          );
          const rows = res?.data ?? [];
          data.push(...rows);
          const next = res?.paging?.after;
          if (!next || next === after || rows.length === 0) break;
          after = next;
        }
        return { data };
      };
      const results = await Promise.allSettled(supported.map(fetchAccount));
      const byCampaign = new Map<string, PeriodMetrics>();
      const totals: PeriodMetrics = { spend: 0, impressions: 0, clicks: 0, leads: 0 };
      let covered = 0;
      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        covered++;
        for (const row of r.value?.data ?? []) {
          const id = String(row.campaign_id ?? '');
          const m: PeriodMetrics = {
            spend: num(row.spend),
            impressions: num(row.impressions),
            clicks: num(row.clicks),
            leads: leadsFromActions(row.actions),
            ctr: row.ctr !== undefined ? num(row.ctr) : undefined,
            cpc: row.cpc !== undefined ? num(row.cpc) : undefined,
          };
          if (id) byCampaign.set(id, m);
          totals.spend += m.spend;
          totals.impressions += m.impressions;
          totals.clicks += m.clicks;
          totals.leads += m.leads;
        }
      }
      return { byCampaign, totals, fromDate, toDate, covered, requested: supported.length };
    },
  });
}

// ---------------------------------------------------------------------------
// Receita (propostas ganhas) por campanha — vem do CRM (deals ganhas), não da Zernio.
// ---------------------------------------------------------------------------

export function useCampaignRevenue(days: number | null, range?: DateRange) {
  const fromDate = range?.fromDate ?? (days === null ? '2000-01-01' : isoDaysAgo(days));
  const toDate = range?.toDate ?? localIso(new Date());
  return useQuery({
    queryKey: ['campaign-revenue', fromDate, toDate],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_campaign_revenue', {
        p_from: fromDate,
        p_to: toDate,
      });
      if (error) throw error;
      const byCampaign = new Map<
        string,
        { revenue: number; wonDeals: number; wonLeads: number; leadsConverted: number; leadTimeDays: number | null }
      >();
      let total = 0;
      let wonDealsTotal = 0;
      for (const row of (data ?? []) as Array<{
        platform_campaign_id: string;
        revenue: number;
        won_deals: number;
        won_leads: number;
        leads_converted: number;
        avg_lead_time_days: number | null;
      }>) {
        const revenue = num(row.revenue);
        byCampaign.set(String(row.platform_campaign_id), {
          revenue,
          wonDeals: num(row.won_deals),
          wonLeads: num(row.won_leads),
          leadsConverted: num(row.leads_converted),
          leadTimeDays: row.avg_lead_time_days === null ? null : num(row.avg_lead_time_days),
        });
        total += revenue;
        wonDealsTotal += num(row.won_deals);
      }
      return { byCampaign, total, wonDealsTotal, fromDate, toDate };
    },
  });
}

// ---------------------------------------------------------------------------
// Detalhe da receita de uma campanha: negócios ganhos após a conversão do lead,
// com produto da campanha vs produtos realmente comprados (cross-sell).
// ---------------------------------------------------------------------------

export interface CampaignRevenueDeal {
  lead_id: string;
  lead_name: string | null;
  deal_id: string;
  piperun_deal_id: string | null;
  deal_title: string | null;
  pipeline_name: string | null;
  deal_value: number | null;
  converted_at: string | null;
  closed_at: string | null;
  vendas_at: string | null;
  cs_at: string | null;
  lead_time_days: number | null;
  campaign_product: string | null;
  purchased_products: string[] | null;
  cross_sell: boolean | null;
}

export function useCampaignRevenueDetail(campaignId: string | null, days: number | null, range?: DateRange) {
  const fromDate = range?.fromDate ?? (days === null ? '2000-01-01' : isoDaysAgo(days));
  const toDate = range?.toDate ?? localIso(new Date());
  return useQuery({
    queryKey: ['campaign-revenue-detail', campaignId, fromDate, toDate],
    enabled: !!campaignId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_campaign_revenue_detail', {
        p_campaign_id: campaignId,
        p_from: fromDate,
        p_to: toDate,
      });
      if (error) throw error;
      return (data ?? []) as CampaignRevenueDeal[];
    },
  });
}

// ---------------------------------------------------------------------------
// Controle: pausar, ativar e mudar orçamento (só administradores, validado no servidor).
// ---------------------------------------------------------------------------

export type AdControlRequest =
  | { action: 'campaign_status'; campaignId: string; platform: string; status: 'active' | 'paused' }
  | { action: 'ad_status'; adId: string; status: 'active' | 'paused' }
  | { action: 'campaign_budget'; campaignId: string; platform: string; amount: number; budgetType: 'daily' | 'lifetime' }
  | { action: 'adset_budget'; adSetId: string; platform: string; amount: number; budgetType: 'daily' | 'lifetime' };

export function useAdControl() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (request: AdControlRequest) => {
      const { data, error } = await supabase.functions.invoke('ads-control', { body: request });
      if (error) {
        let message = 'Não foi possível concluir a alteração.';
        try {
          const body = await (error as { context?: Response }).context?.json();
          if (body?.error) message = String(body.error);
        } catch { /* mantém a mensagem padrão */ }
        throw new Error(message);
      }
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['zernio-ad-campaigns'] });
      qc.invalidateQueries({ queryKey: ['zernio-ads'] });
    },
  });
}
