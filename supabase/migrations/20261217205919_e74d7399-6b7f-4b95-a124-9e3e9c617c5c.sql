CREATE OR REPLACE FUNCTION public.fn_daily_sales_report(p_day date DEFAULT ((now() AT TIME ZONE 'America/Sao_Paulo'::text))::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with b as (select (p_day::timestamp at time zone 'America/Sao_Paulo') d0,
                    ((p_day + 1)::timestamp at time zone 'America/Sao_Paulo') d1,
                    (date_trunc('month', p_day)::timestamp at time zone 'America/Sao_Paulo') m0),
  ltv as (select d.lead_id from deals d, b
          where (coalesce(d.origin_name,'') || ' ' || coalesce(d.piperun_origin_name,'')) ilike '%ltv%'
            and coalesce(d.piperun_created_at, d.created_at) >= m0 and coalesce(d.piperun_created_at, d.created_at) < d1)
  select jsonb_build_object(
    'day', p_day,
    'leads_total', (select count(*) from lia_attendances, b where merged_into is null and created_at >= d0 and created_at < d1),
    'leads_month_total', (select count(*) from lia_attendances, b where merged_into is null and created_at >= m0 and created_at < d1),
    'ltv_month_deals', (select count(*) from ltv),
    'ltv_month_leads', (select count(distinct lead_id) from ltv),
    -- Origem = última conversão (mesma cascata do card do CRM); rótulo técnico de ingestão só quando não há nenhuma origem real.
    'leads_by_origin', coalesce((select jsonb_agg(jsonb_build_object('origem', o, 'total', n) order by n desc) from (
        select coalesce(nullif(trim(origem_campanha), ''), nullif(trim(form_name), ''), nullif(trim(piperun_origin_name), ''),
                        case when trim(origem_primeiro_contato) ~ '^[a-z0-9_-]+$' then null else nullif(trim(origem_primeiro_contato), '') end,
                        nullif(trim(source), ''), nullif(trim(origem_primeiro_contato), ''), 'Sem origem') o, count(*) n
        from lia_attendances, b where merged_into is null and created_at >= d0 and created_at < d1 group by 1) x), '[]'::jsonb),
    'won_day_count', (select count(*) from deals, b where status = 'ganha' and closed_at >= d0 and closed_at < d1),
    'won_day_value', (select coalesce(sum(value),0) from deals, b where status = 'ganha' and closed_at >= d0 and closed_at < d1),
    'won_month_count', (select count(*) from deals, b where status = 'ganha' and closed_at >= m0 and closed_at < d1),
    'won_month_value', (select coalesce(sum(value),0) from deals, b where status = 'ganha' and closed_at >= m0 and closed_at < d1)
  );
$function$;