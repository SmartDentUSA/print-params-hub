CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_is_backfill(p_deal text, p_history jsonb DEFAULT NULL, p_lead uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$
  WITH q AS MATERIALIZED (
    SELECT piperun_deal_id AS id FROM piperun_mirror_backfill_queue
     WHERE status = 'processing' AND claimed_at > now() - interval '10 minutes')
  SELECT EXISTS (SELECT 1 FROM q WHERE q.id = p_deal
            OR (jsonb_typeof(p_history) = 'array' AND p_history @> jsonb_build_array(jsonb_build_object('deal_id', q.id))))
      -- Pelo lead: o negócio em carga que já existe aqui é achado pelo índice; a ficha (que pode
      -- ter megabytes) só é lida para negócio ainda não gravado.
      OR (p_lead IS NOT NULL AND (
            EXISTS (SELECT 1 FROM q JOIN deals d ON d.piperun_deal_id = q.id
                      JOIN lia_attendances o ON o.id = d.lead_id
                     WHERE o.id = p_lead OR o.merged_into = p_lead)
         OR EXISTS (SELECT 1 FROM lia_attendances l
                      JOIN q ON l.piperun_deals_history @> jsonb_build_array(jsonb_build_object('deal_id', q.id))
                     WHERE l.id = p_lead AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.piperun_deal_id = q.id))))
$f$;
