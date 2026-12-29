-- Primeiro os negócios que já têm ficha aqui; os que podem abrir ficha nova ficam por último.
CREATE OR REPLACE FUNCTION public.fn_claim_piperun_mirror_backfill(p_limit integer)
RETURNS TABLE(deal_id text, reason text, attempts integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
  UPDATE piperun_mirror_backfill_queue q
     SET status = 'processing', attempts = q.attempts + 1, claimed_at = now()
   WHERE q.piperun_deal_id IN (
     SELECT x.piperun_deal_id FROM piperun_mirror_backfill_queue x
      WHERE x.status = 'pending' OR (x.status = 'processing' AND x.claimed_at < now() - interval '10 minutes')
      ORDER BY (x.reason = 'missing'), x.attempts, x.enqueued_at
      LIMIT greatest(1, least(p_limit, 50))
      FOR UPDATE SKIP LOCKED)
  RETURNING q.piperun_deal_id, q.reason, q.attempts;
END $$;
REVOKE ALL ON FUNCTION public.fn_claim_piperun_mirror_backfill(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_piperun_mirror_backfill(integer) TO service_role;
