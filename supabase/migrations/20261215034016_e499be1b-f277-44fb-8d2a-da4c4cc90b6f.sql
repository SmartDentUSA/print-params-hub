CREATE OR REPLACE FUNCTION public.fn_event_attribution_core(p_event_id uuid DEFAULT NULL, p_window_days integer DEFAULT NULL)
RETURNS TABLE(event_id uuid, deal_id uuid, lead_id uuid, attribution text, value numeric, closed_at timestamptz,
              deal_created_at timestamptz, touch_id uuid, touch_at timestamptz, form_id uuid, link_id uuid, channel text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH t AS (
    SELECT tp.id, tp.event_id, COALESCE(l.merged_into, l.id) AS lead_id, tp.occurred_at, tp.form_id, tp.link_id, tp.channel
    FROM event_touchpoints tp JOIN lia_attendances l ON l.id = tp.lead_id
  ),
  alld AS (
    SELECT d.id, COALESCE(l.merged_into, l.id) AS lead_id, COALESCE(d.value, 0) AS value, d.status, d.closed_at,
           COALESCE(d.piperun_created_at, d.created_at) AS created_at
    FROM deals d JOIN lia_attendances l ON l.id = d.lead_id
    WHERE COALESCE(d.is_deleted, false) = false
      AND COALESCE(l.merged_into, l.id) IN (SELECT t.lead_id FROM t)
  ),
  d AS (SELECT * FROM alld WHERE status = 'ganha' AND closed_at IS NOT NULL),
  -- Origem: o contato origina o próximo negócio criado para o lead; havendo outro negócio
  -- criado entre o contato e este, a origem já foi usada e este negócio é só influenciado.
  orig AS (
    SELECT DISTINCT ON (d.id) d.id AS deal_id, t.id AS touch_id, t.event_id
    FROM d JOIN t ON t.lead_id = d.lead_id
      AND t.occurred_at <= d.created_at + interval '10 minutes'
      AND (p_window_days IS NULL OR t.occurred_at >= d.created_at - make_interval(days => p_window_days))
      AND NOT EXISTS (
        SELECT 1 FROM alld o WHERE o.lead_id = d.lead_id AND o.id <> d.id
          AND o.created_at >= t.occurred_at - interval '10 minutes'
          AND (o.created_at, o.id) < (d.created_at, d.id))
    ORDER BY d.id, t.occurred_at DESC, t.id
  ),
  pair AS (
    SELECT DISTINCT ON (d.id, t.event_id) d.id AS deal_id, t.event_id, t.id AS touch_id, d.lead_id, d.value, d.closed_at, d.created_at
    FROM d JOIN t ON t.lead_id = d.lead_id AND t.occurred_at <= GREATEST(d.closed_at, d.created_at + interval '10 minutes')
    ORDER BY d.id, t.event_id, t.occurred_at DESC, t.id
  )
  SELECT p.event_id, p.deal_id, p.lead_id,
         CASE WHEN o.event_id = p.event_id THEN 'originada' ELSE 'influenciada' END,
         p.value, p.closed_at, p.created_at, x.id, x.occurred_at, x.form_id, x.link_id, x.channel
  FROM pair p
  LEFT JOIN orig o ON o.deal_id = p.deal_id
  JOIN t x ON x.id = CASE WHEN o.event_id = p.event_id THEN o.touch_id ELSE p.touch_id END
  WHERE p_event_id IS NULL OR p.event_id = p_event_id
$$;
REVOKE ALL ON FUNCTION public.fn_event_attribution_core(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_attribution_core(uuid, integer) TO service_role;