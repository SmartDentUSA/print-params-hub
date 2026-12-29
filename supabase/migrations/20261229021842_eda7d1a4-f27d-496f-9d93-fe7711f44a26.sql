CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_backfill_enqueue(p_pipeline integer, p_pass integer, p_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_n integer;
BEGIN
  INSERT INTO piperun_mirror_backfill_seen (pipeline_id, piperun_deal_id, pass)
  SELECT p_pipeline, r->>'id', p_pass FROM jsonb_array_elements(p_rows) r WHERE r->>'id' ~ '^\d+$'
  ON CONFLICT (pipeline_id, piperun_deal_id) DO UPDATE SET pass = EXCLUDED.pass;

  UPDATE deals d SET is_deleted = false FROM jsonb_array_elements(p_rows) r
   WHERE d.piperun_deal_id = r->>'id' AND d.is_deleted = true;

  WITH diff AS (
    SELECT r->>'id' AS id, CASE WHEN d.id IS NULL THEN 'missing' ELSE 'history_or_stale' END AS reason
      FROM jsonb_array_elements(p_rows) r
      LEFT JOIN deals d ON d.piperun_deal_id = r->>'id'
     WHERE r->>'id' ~ '^\d+$'
       AND (d.id IS NULL OR d.pipeline_id IS DISTINCT FROM p_pipeline
            OR d.status IS DISTINCT FROM r->>'status'
            OR (r->>'stage_id' IS NOT NULL AND d.stage_id IS DISTINCT FROM (r->>'stage_id')::int)
            OR NOT EXISTS (
              SELECT 1 FROM lia_attendances l,
                LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l.piperun_deals_history)='array' THEN l.piperun_deals_history ELSE '[]'::jsonb END) h
              WHERE l.id=d.lead_id AND l.merged_into IS NULL AND h->>'deal_id'=r->>'id' AND h->>'backfill_archive_v1'='true'))
  ), ins AS (
    INSERT INTO piperun_mirror_backfill_queue (piperun_deal_id, pipeline_id, reason)
    SELECT id, p_pipeline, reason FROM diff
    ON CONFLICT (piperun_deal_id) DO UPDATE
      SET status='pending', attempts=0, reason=EXCLUDED.reason, enqueued_at=now(), last_error=NULL
      WHERE piperun_mirror_backfill_queue.status='done'
    RETURNING 1
  ) SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END $$;
REVOKE ALL ON FUNCTION public.fn_piperun_mirror_backfill_enqueue(integer,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_backfill_enqueue(integer,integer,jsonb) TO service_role;

-- Guardas estritamente da importação; não mudam a regra das vendas normais.
DO $guard$
DECLARE n text; def text;
BEGIN
  FOREACH n IN ARRAY ARRAY['fn_trigger_meta_capi_purchase','fn_platform_plan_on_piperun_ganha'] LOOP
    SELECT pg_get_functiondef(p.oid) INTO def FROM pg_proc p
     WHERE p.pronamespace='public'::regnamespace AND p.proname=n AND p.pronargs=0;
    IF def IS NULL THEN RAISE EXCEPTION 'Função ausente: %',n; END IF;
    IF position('piperun_mirror_backfill_queue' in def)=0 THEN
      def:=regexp_replace(def, 'BEGIN', E'BEGIN\n  IF EXISTS (SELECT 1 FROM public.piperun_mirror_backfill_queue q WHERE q.piperun_deal_id = NEW.piperun_deal_id AND q.status = ''processing'') THEN RETURN NEW; END IF;');
      EXECUTE def;
    END IF;
  END LOOP;
END $guard$;
DROP TRIGGER IF EXISTS trg_meta_capi_purchase ON public.deals;
CREATE TRIGGER trg_meta_capi_purchase AFTER INSERT OR UPDATE OF status ON public.deals
 FOR EACH ROW EXECUTE FUNCTION fn_trigger_meta_capi_purchase();
DROP TRIGGER IF EXISTS trg_platform_plan_piperun_ganha ON public.deals;
CREATE TRIGGER trg_platform_plan_piperun_ganha AFTER INSERT OR UPDATE OF status ON public.deals
 FOR EACH ROW EXECUTE FUNCTION fn_platform_plan_on_piperun_ganha();