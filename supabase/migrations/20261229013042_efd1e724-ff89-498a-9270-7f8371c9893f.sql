CREATE TABLE public.piperun_mirror_backfill_queue (
  piperun_deal_id text PRIMARY KEY,
  pipeline_id integer NOT NULL,
  reason text NOT NULL DEFAULT 'missing',
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  enqueued_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  processed_at timestamptz
);
GRANT ALL ON public.piperun_mirror_backfill_queue TO service_role;
ALTER TABLE public.piperun_mirror_backfill_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service only" ON public.piperun_mirror_backfill_queue FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX idx_piperun_mirror_backfill_queue_status ON public.piperun_mirror_backfill_queue (status, enqueued_at);

CREATE TABLE public.piperun_mirror_backfill_seen (
  pipeline_id integer NOT NULL,
  piperun_deal_id text NOT NULL,
  pass integer NOT NULL DEFAULT 1,
  PRIMARY KEY (pipeline_id, piperun_deal_id)
);
GRANT ALL ON public.piperun_mirror_backfill_seen TO service_role;
ALTER TABLE public.piperun_mirror_backfill_seen ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service only" ON public.piperun_mirror_backfill_seen FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE public.piperun_mirror_backfill_ticks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz
);
GRANT ALL ON public.piperun_mirror_backfill_ticks TO service_role;
ALTER TABLE public.piperun_mirror_backfill_ticks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service only" ON public.piperun_mirror_backfill_ticks FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Bilhete de uso único, válido por 3 minutos
CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_backfill_use_tick(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ok boolean;
BEGIN
  UPDATE piperun_mirror_backfill_ticks SET used_at = now()
   WHERE id = p_id AND used_at IS NULL AND created_at > now() - interval '3 minutes'
  RETURNING true INTO v_ok;
  DELETE FROM piperun_mirror_backfill_ticks WHERE created_at < now() - interval '1 day';
  RETURN coalesce(v_ok, false);
END $$;

-- Uma rodada por vez (a trava vence sozinha em 100 segundos)
CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_backfill_lock(p_take boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ok boolean;
BEGIN
  INSERT INTO cron_state (key, value, updated_at) VALUES ('piperun_mirror_backfill:lock', 'free', 'epoch')
  ON CONFLICT (key) DO NOTHING;
  IF NOT p_take THEN
    UPDATE cron_state SET value = 'free', updated_at = 'epoch' WHERE key = 'piperun_mirror_backfill:lock';
    RETURN true;
  END IF;
  UPDATE cron_state SET value = 'busy', updated_at = now()
   WHERE key = 'piperun_mirror_backfill:lock' AND updated_at < now() - interval '100 seconds'
  RETURNING true INTO v_ok;
  RETURN coalesce(v_ok, false);
END $$;

-- Recebe uma página da listagem do PipeRun e põe na fila o que falta ou difere aqui
CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_backfill_enqueue(p_pipeline integer, p_pass integer, p_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_n integer;
BEGIN
  INSERT INTO piperun_mirror_backfill_seen (pipeline_id, piperun_deal_id, pass)
  SELECT p_pipeline, r->>'id', p_pass FROM jsonb_array_elements(p_rows) r WHERE r->>'id' ~ '^\d+$'
  ON CONFLICT (pipeline_id, piperun_deal_id) DO UPDATE SET pass = EXCLUDED.pass;

  -- PipeRun confirma que não está excluído: volta a aparecer
  UPDATE deals d SET is_deleted = false
    FROM jsonb_array_elements(p_rows) r
   WHERE d.piperun_deal_id = r->>'id' AND d.is_deleted = true;

  WITH diff AS (
    SELECT r->>'id' AS id, CASE WHEN d.id IS NULL THEN 'missing' ELSE 'stale' END AS reason
      FROM jsonb_array_elements(p_rows) r
      LEFT JOIN deals d ON d.piperun_deal_id = r->>'id'
     WHERE r->>'id' ~ '^\d+$'
       AND (d.id IS NULL
            OR d.pipeline_id IS DISTINCT FROM p_pipeline
            OR d.status IS DISTINCT FROM r->>'status'
            OR (r->>'stage_id' IS NOT NULL AND d.stage_id IS DISTINCT FROM (r->>'stage_id')::int))
  ), ins AS (
    INSERT INTO piperun_mirror_backfill_queue (piperun_deal_id, pipeline_id, reason)
    SELECT id, p_pipeline, reason FROM diff
    ON CONFLICT (piperun_deal_id) DO UPDATE
      SET status = 'pending', attempts = 0, reason = EXCLUDED.reason, enqueued_at = now(), last_error = NULL
      WHERE piperun_mirror_backfill_queue.status = 'done'
    RETURNING 1
  )
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END $$;

-- Fim da listagem de um funil: o que está aqui e não apareceu no PipeRun é conferido pelo código
CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_backfill_close_pass(p_pipeline integer, p_pass integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_n integer;
BEGIN
  WITH ins AS (
    INSERT INTO piperun_mirror_backfill_queue (piperun_deal_id, pipeline_id, reason)
    SELECT d.piperun_deal_id, p_pipeline, 'not_in_remote'
      FROM deals d
     WHERE d.pipeline_id = p_pipeline AND NOT coalesce(d.is_deleted, false)
       AND d.piperun_deal_id ~ '^\d+$'
       AND NOT EXISTS (SELECT 1 FROM piperun_mirror_backfill_seen s
                        WHERE s.pipeline_id = p_pipeline AND s.piperun_deal_id = d.piperun_deal_id AND s.pass = p_pass)
    ON CONFLICT (piperun_deal_id) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END $$;

CREATE OR REPLACE FUNCTION public.fn_claim_piperun_mirror_backfill(p_limit integer)
RETURNS TABLE(deal_id text, reason text, attempts integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
  UPDATE piperun_mirror_backfill_queue q
     SET status = 'processing', attempts = q.attempts + 1, claimed_at = now()
   WHERE q.piperun_deal_id IN (
     SELECT x.piperun_deal_id FROM piperun_mirror_backfill_queue x
      WHERE x.status = 'pending' OR (x.status = 'processing' AND x.claimed_at < now() - interval '10 minutes')
      ORDER BY x.enqueued_at
      LIMIT greatest(1, least(p_limit, 50))
      FOR UPDATE SKIP LOCKED)
  RETURNING q.piperun_deal_id, q.reason, q.attempts;
END $$;

-- Desliga o agendamento temporário quando a carga termina
CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_backfill_stop()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'piperun-mirror-backfill';
END $$;

REVOKE ALL ON FUNCTION public.fn_piperun_mirror_backfill_use_tick(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_piperun_mirror_backfill_lock(boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_piperun_mirror_backfill_enqueue(integer, integer, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_piperun_mirror_backfill_close_pass(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_claim_piperun_mirror_backfill(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_piperun_mirror_backfill_stop() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_backfill_use_tick(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_backfill_lock(boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_backfill_enqueue(integer, integer, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_backfill_close_pass(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_claim_piperun_mirror_backfill(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_backfill_stop() TO service_role;

-- Negócio ganho há mais de 30 dias que entra agora não é compra nova
DROP TRIGGER IF EXISTS trg_meta_capi_purchase ON public.deals;
CREATE TRIGGER trg_meta_capi_purchase AFTER INSERT OR UPDATE OF status ON public.deals
  FOR EACH ROW WHEN (NEW.closed_at IS NULL OR NEW.closed_at > now() - interval '30 days')
  EXECUTE FUNCTION fn_trigger_meta_capi_purchase();
DROP TRIGGER IF EXISTS trg_platform_plan_piperun_ganha ON public.deals;
CREATE TRIGGER trg_platform_plan_piperun_ganha AFTER INSERT OR UPDATE OF status ON public.deals
  FOR EACH ROW WHEN (NEW.closed_at IS NULL OR NEW.closed_at > now() - interval '30 days')
  EXECUTE FUNCTION fn_platform_plan_on_piperun_ganha();