ALTER TABLE public.crm_agents ADD COLUMN IF NOT EXISTS conversion_origin text;

CREATE TABLE public.crm_agent_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES public.crm_agents(id) ON DELETE SET NULL,
  conversation_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('opened','lead_created','handoff','human_reply','meeting_scheduled','link_ecommerce','link_knowledge','coupon_sent','resolved_ai','resolved_human','reopened')),
  lead_id uuid,
  deal_id uuid,
  instance_id uuid,
  contact_name text,
  member_name text,
  reason text,
  outside_hours boolean NOT NULL DEFAULT false,
  origin text,
  url text,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.crm_agent_events TO service_role;
ALTER TABLE public.crm_agent_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_agent_events service only" ON public.crm_agent_events FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX crm_agent_events_agent_time ON public.crm_agent_events (agent_id, created_at);
CREATE INDEX crm_agent_events_time ON public.crm_agent_events (created_at);
CREATE INDEX crm_agent_events_conv ON public.crm_agent_events (conversation_id, created_at);

CREATE OR REPLACE FUNCTION public.fn_crm_agent_dashboard(p_agent uuid, p_from timestamptz, p_to timestamptz, p_prev_from timestamptz, p_bucket text DEFAULT 'day')
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
WITH cfg AS (SELECT 'America/Sao_Paulo'::text AS tz, CASE WHEN p_bucket IN ('day', 'week', 'month') THEN p_bucket ELSE 'day' END AS b),
ev AS MATERIALIZED (
  SELECT e.* FROM public.crm_agent_events e
  WHERE (p_agent IS NULL OR e.agent_id = p_agent) AND e.created_at >= p_prev_from AND e.created_at < p_to
),
cur AS (SELECT * FROM ev WHERE created_at >= p_from),
prev AS (SELECT * FROM ev WHERE created_at < p_from),
conv AS (
  SELECT o.conversation_id, o.created_at AS opened_at,
    (SELECT min(h.created_at) FROM ev h WHERE h.conversation_id = o.conversation_id AND h.kind = 'human_reply' AND h.created_at >= o.created_at) AS first_human,
    (SELECT min(r.created_at) FROM ev r WHERE r.conversation_id = o.conversation_id AND r.kind IN ('resolved_ai', 'resolved_human') AND r.created_at >= o.created_at) AS resolved_at
  FROM cur o WHERE o.kind = 'opened'
),
-- Fila de agora: conversas cujo último passo foi "passado para pessoa" (independe do período).
queue AS (
  SELECT x.* FROM (
    SELECT DISTINCT ON (e.conversation_id) e.conversation_id, e.kind, e.created_at, e.contact_name, e.reason
    FROM public.crm_agent_events e
    WHERE (p_agent IS NULL OR e.agent_id = p_agent) AND e.kind IN ('handoff', 'human_reply', 'resolved_ai', 'resolved_human')
    ORDER BY e.conversation_id, e.created_at DESC
  ) x WHERE x.kind = 'handoff'
),
buckets AS (
  SELECT g AS b FROM cfg, generate_series(
    date_trunc(cfg.b, p_from AT TIME ZONE cfg.tz),
    date_trunc(cfg.b, (p_to - interval '1 second') AT TIME ZONE cfg.tz),
    ('1 ' || cfg.b)::interval) g
)
SELECT jsonb_build_object(
  'totals', (SELECT coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) FROM (SELECT kind, count(*) n FROM cur GROUP BY 1) x),
  'previous', (SELECT coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) FROM (SELECT kind, count(*) n FROM prev GROUP BY 1) x),
  'outside_hours', (SELECT count(*) FROM cur WHERE kind = 'opened' AND outside_hours),
  'first_human_seconds', (SELECT round(avg(extract(epoch FROM first_human - opened_at))) FROM conv WHERE first_human IS NOT NULL),
  'resolution_seconds', (SELECT round(avg(extract(epoch FROM resolved_at - opened_at))) FROM conv WHERE resolved_at IS NOT NULL),
  'queue_count', (SELECT count(*) FROM queue),
  'waiting', coalesce((SELECT jsonb_agg(jsonb_build_object('conversation_id', conversation_id, 'name', contact_name, 'reason', reason, 'since', created_at) ORDER BY created_at)
                       FROM (SELECT * FROM queue ORDER BY created_at LIMIT 20) w), '[]'::jsonb),
  'reasons', coalesce((SELECT jsonb_agg(jsonb_build_object('label', label, 'count', n) ORDER BY n DESC)
                       FROM (SELECT coalesce(nullif(btrim(reason), ''), 'Sem classificação') label, count(*) n FROM cur WHERE kind = 'opened' GROUP BY 1) x), '[]'::jsonb),
  'channels', coalesce((SELECT jsonb_agg(jsonb_build_object('label', label, 'count', n) ORDER BY n DESC)
                        FROM (SELECT coalesce(tm.nome_completo, 'Sem instância') label, count(*) n FROM cur c LEFT JOIN public.team_members tm ON tm.id = c.instance_id WHERE c.kind = 'opened' GROUP BY 1) x), '[]'::jsonb),
  'people', coalesce((SELECT jsonb_agg(jsonb_build_object('label', label, 'count', n) ORDER BY n DESC)
                      FROM (SELECT coalesce(nullif(btrim(member_name), ''), 'Sem nome') label, count(*) n FROM cur WHERE kind = 'human_reply' GROUP BY 1) x), '[]'::jsonb),
  'origins', coalesce((SELECT jsonb_agg(jsonb_build_object('label', label, 'leads', leads, 'handoffs', handoffs, 'meetings', meetings) ORDER BY leads + handoffs + meetings DESC)
                       FROM (SELECT coalesce(nullif(btrim(origin), ''), 'Sem origem') label,
                                    count(*) FILTER (WHERE kind = 'lead_created') leads,
                                    count(*) FILTER (WHERE kind = 'handoff') handoffs,
                                    count(*) FILTER (WHERE kind = 'meeting_scheduled') meetings
                             FROM cur WHERE kind IN ('lead_created', 'handoff', 'meeting_scheduled') GROUP BY 1) x), '[]'::jsonb),
  'heatmap', coalesce((SELECT jsonb_agg(jsonb_build_object('dow', dow, 'hour', hr, 'count', n))
                       FROM (SELECT extract(isodow FROM c.created_at AT TIME ZONE cfg.tz)::int dow, extract(hour FROM c.created_at AT TIME ZONE cfg.tz)::int hr, count(*) n
                             FROM cur c, cfg WHERE c.kind = 'opened' GROUP BY 1, 2) x), '[]'::jsonb),
  'series', coalesce((SELECT jsonb_agg(jsonb_build_object('bucket', to_char(bk.b, 'YYYY-MM-DD'),
                        'opened', (SELECT count(*) FROM cur c, cfg WHERE c.kind = 'opened' AND date_trunc(cfg.b, c.created_at AT TIME ZONE cfg.tz) = bk.b),
                        'resolved', (SELECT count(*) FROM cur c, cfg WHERE c.kind IN ('resolved_ai', 'resolved_human') AND date_trunc(cfg.b, c.created_at AT TIME ZONE cfg.tz) = bk.b),
                        'reopened', (SELECT count(*) FROM cur c, cfg WHERE c.kind = 'reopened' AND date_trunc(cfg.b, c.created_at AT TIME ZONE cfg.tz) = bk.b)
                      ) ORDER BY bk.b) FROM buckets bk), '[]'::jsonb)
);
$function$;
REVOKE ALL ON FUNCTION public.fn_crm_agent_dashboard(uuid, timestamptz, timestamptz, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_crm_agent_dashboard(uuid, timestamptz, timestamptz, timestamptz, text) TO service_role;