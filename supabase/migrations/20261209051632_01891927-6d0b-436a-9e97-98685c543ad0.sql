CREATE OR REPLACE FUNCTION public.fn_crm_dashboard(
  p_all boolean, p_owner_id integer, p_owner_name text,
  p_from timestamptz, p_to timestamptz, p_prev_from timestamptz,
  p_pipeline integer, p_bucket text DEFAULT 'day')
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path TO 'public', 'extensions'
AS $function$
WITH cfg AS (SELECT CASE WHEN p_bucket IN ('day','week','month') THEN p_bucket ELSE 'day' END AS b, 'America/Sao_Paulo'::text AS tz),
own AS MATERIALIZED (
  SELECT d.id, d.status, coalesce(d.value, 0) AS value, d.pipeline_id, d.stage_id, d.stage_name, d.closed_at,
         coalesce(d.piperun_created_at, d.created_at) AS created_at, d.owner_name,
         coalesce(nullif(btrim(d.loss_reason), ''), 'Sem motivo informado') AS loss_reason,
         coalesce(nullif(btrim(d.piperun_origin_name), ''), nullif(btrim(d.origin_name), ''), 'Sem origem') AS origin,
         coalesce(d.last_stage_updated_at, d.piperun_updated_at, d.updated_at) AS stage_at
  FROM public.deals d
  WHERE coalesce(d.is_deleted, false) = false
    AND (p_all
         OR (p_owner_id IS NOT NULL AND d.owner_id = p_owner_id)
         OR (d.owner_id IS NULL AND nullif(btrim(coalesce(p_owner_name, '')), '') IS NOT NULL
             AND public.fn_crm_norm(d.owner_name) = public.fn_crm_norm(p_owner_name)))
    AND ((d.status = 'aberta' AND d.pipeline_id = p_pipeline)
         OR (d.closed_at >= p_prev_from AND d.closed_at < p_to)
         OR (coalesce(d.piperun_created_at, d.created_at) >= p_prev_from AND coalesce(d.piperun_created_at, d.created_at) < p_to))
),
won AS (SELECT * FROM own WHERE status = 'ganha' AND closed_at >= p_from AND closed_at < p_to),
lost AS (SELECT * FROM own WHERE status = 'perdida' AND closed_at >= p_from AND closed_at < p_to),
created AS (SELECT * FROM own WHERE created_at >= p_from AND created_at < p_to),
opened AS (SELECT o.*, public.fn_crm_resolve_stage(o.pipeline_id, o.stage_id, o.stage_name) AS stage_uuid FROM own o WHERE o.status = 'aberta' AND o.pipeline_id = p_pipeline),
buckets AS (
  SELECT g AS b FROM cfg, generate_series(
    date_trunc(cfg.b, p_from AT TIME ZONE cfg.tz),
    date_trunc(cfg.b, (p_to - interval '1 second') AT TIME ZONE cfg.tz),
    ('1 ' || cfg.b)::interval) g
),
acts AS (
  SELECT a.due_at, a.done_at FROM public.crm_activities a JOIN public.deals d ON d.id = a.deal_id
  WHERE p_all
     OR (p_owner_id IS NOT NULL AND d.owner_id = p_owner_id)
     OR (d.owner_id IS NULL AND nullif(btrim(coalesce(p_owner_name, '')), '') IS NOT NULL
         AND public.fn_crm_norm(d.owner_name) = public.fn_crm_norm(p_owner_name))
),
props AS (
  SELECT coalesce((p.totals->>'total')::numeric, 0) AS total FROM public.crm_proposals p JOIN public.deals d ON d.id = p.deal_id
  WHERE p.status <> 'cancelada' AND p.created_at >= p_from AND p.created_at < p_to
    AND (p_all
     OR (p_owner_id IS NOT NULL AND d.owner_id = p_owner_id)
     OR (d.owner_id IS NULL AND nullif(btrim(coalesce(p_owner_name, '')), '') IS NOT NULL
         AND public.fn_crm_norm(d.owner_name) = public.fn_crm_norm(p_owner_name)))
)
SELECT jsonb_build_object(
  'period', jsonb_build_object(
    'won', (SELECT jsonb_build_object('count', count(*), 'value', coalesce(sum(value), 0)) FROM won),
    'lost', (SELECT jsonb_build_object('count', count(*), 'value', coalesce(sum(value), 0)) FROM lost),
    'created', (SELECT jsonb_build_object('count', count(*)) FROM created),
    'cycle_days', (SELECT round(avg(extract(epoch FROM closed_at - created_at) / 86400)::numeric, 1) FROM won WHERE created_at IS NOT NULL AND closed_at >= created_at)),
  'previous', jsonb_build_object(
    'won', (SELECT jsonb_build_object('count', count(*), 'value', coalesce(sum(value), 0)) FROM own WHERE status = 'ganha' AND closed_at >= p_prev_from AND closed_at < p_from),
    'lost', (SELECT jsonb_build_object('count', count(*), 'value', coalesce(sum(value), 0)) FROM own WHERE status = 'perdida' AND closed_at >= p_prev_from AND closed_at < p_from),
    'created', (SELECT jsonb_build_object('count', count(*)) FROM own WHERE created_at >= p_prev_from AND created_at < p_from)),
  'open', jsonb_build_object(
    'count', (SELECT count(*) FROM opened), 'value', (SELECT coalesce(sum(value), 0) FROM opened),
    'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('stage_id', stage_uuid, 'count', n, 'value', v, 'avg_days', dd))
       FROM (SELECT stage_uuid, count(*) n, coalesce(sum(value), 0) v, round(avg(extract(epoch FROM now() - stage_at) / 86400)::numeric) dd FROM opened GROUP BY 1) x), '[]'::jsonb)),
  'series', coalesce((SELECT jsonb_agg(jsonb_build_object('bucket', to_char(bk.b, 'YYYY-MM-DD'),
       'revenue', coalesce(w.v, 0), 'won', coalesce(w.n, 0), 'created', coalesce(c.n, 0)) ORDER BY bk.b)
     FROM buckets bk
     LEFT JOIN (SELECT date_trunc(cfg.b, closed_at AT TIME ZONE cfg.tz) b, count(*) n, sum(value) v FROM won, cfg GROUP BY 1) w ON w.b = bk.b
     LEFT JOIN (SELECT date_trunc(cfg.b, created_at AT TIME ZONE cfg.tz) b, count(*) n FROM created, cfg GROUP BY 1) c ON c.b = bk.b), '[]'::jsonb),
  'loss_reasons', coalesce((SELECT jsonb_agg(jsonb_build_object('reason', loss_reason, 'count', n, 'value', v) ORDER BY n DESC)
     FROM (SELECT loss_reason, count(*) n, sum(value) v FROM lost GROUP BY 1 ORDER BY 2 DESC LIMIT 8) x), '[]'::jsonb),
  'origins', coalesce((SELECT jsonb_agg(jsonb_build_object('origin', origin, 'count', n) ORDER BY n DESC)
     FROM (SELECT origin, count(*) n FROM created GROUP BY 1 ORDER BY 2 DESC LIMIT 8) x), '[]'::jsonb),
  'sellers', CASE WHEN p_all THEN coalesce((SELECT jsonb_agg(jsonb_build_object('name', nm, 'won', won_n, 'revenue', rev, 'lost', lost_n, 'created', created_n) ORDER BY rev DESC, won_n DESC)
     FROM (SELECT max(owner_name) nm,
                  count(*) FILTER (WHERE status = 'ganha' AND closed_at >= p_from AND closed_at < p_to) won_n,
                  coalesce(sum(value) FILTER (WHERE status = 'ganha' AND closed_at >= p_from AND closed_at < p_to), 0) rev,
                  count(*) FILTER (WHERE status = 'perdida' AND closed_at >= p_from AND closed_at < p_to) lost_n,
                  count(*) FILTER (WHERE created_at >= p_from AND created_at < p_to) created_n
           FROM own WHERE nullif(btrim(coalesce(owner_name, '')), '') IS NOT NULL
           GROUP BY public.fn_crm_norm(owner_name)
           HAVING count(*) FILTER (WHERE (status IN ('ganha','perdida') AND closed_at >= p_from AND closed_at < p_to) OR (created_at >= p_from AND created_at < p_to)) > 0
           ORDER BY 3 DESC, 2 DESC LIMIT 20) x), '[]'::jsonb) ELSE '[]'::jsonb END,
  'activities', (SELECT jsonb_build_object(
       'overdue', count(*) FILTER (WHERE done_at IS NULL AND due_at < now()),
       'today', count(*) FILTER (WHERE done_at IS NULL AND due_at >= now() AND (due_at AT TIME ZONE 'America/Sao_Paulo')::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date),
       'done', count(*) FILTER (WHERE done_at >= p_from AND done_at < p_to)) FROM acts),
  'proposals', (SELECT jsonb_build_object('count', count(*), 'value', coalesce(sum(total), 0)) FROM props)
)
$function$;

REVOKE ALL ON FUNCTION public.fn_crm_dashboard(boolean, integer, text, timestamptz, timestamptz, timestamptz, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_crm_dashboard(boolean, integer, text, timestamptz, timestamptz, timestamptz, integer, text) TO service_role;