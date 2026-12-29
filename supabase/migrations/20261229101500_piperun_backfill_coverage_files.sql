-- Conferência por código: guarda o que o PipeRun informou em cada passagem.
ALTER TABLE public.piperun_mirror_backfill_seen
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS stage_id integer,
  ADD COLUMN IF NOT EXISTS owner_id integer,
  ADD COLUMN IF NOT EXISTS person_id bigint,
  ADD COLUMN IF NOT EXISTS company_id bigint,
  ADD COLUMN IF NOT EXISTS remote_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS seen_at timestamptz;

CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_backfill_enqueue(p_pipeline integer, p_pass integer, p_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_n integer;
BEGIN
  INSERT INTO piperun_mirror_backfill_seen (pipeline_id, piperun_deal_id, pass, status, stage_id, owner_id, person_id, company_id, remote_updated_at, seen_at)
  SELECT DISTINCT ON (r->>'id') p_pipeline, r->>'id', p_pass, r->>'status', (r->>'stage_id')::int, (r->>'owner_id')::int,
         (r->>'person_id')::bigint, (r->>'company_id')::bigint, public.fn_safe_timestamptz(r->>'updated_at'), now()
    FROM jsonb_array_elements(p_rows) r WHERE r->>'id' ~ '^\d+$'
  ON CONFLICT (pipeline_id, piperun_deal_id) DO UPDATE SET pass = EXCLUDED.pass, status = EXCLUDED.status, stage_id = EXCLUDED.stage_id,
    owner_id = EXCLUDED.owner_id, person_id = EXCLUDED.person_id, company_id = EXCLUDED.company_id,
    remote_updated_at = EXCLUDED.remote_updated_at, seen_at = EXCLUDED.seen_at;

  UPDATE deals d SET is_deleted = false FROM jsonb_array_elements(p_rows) r
   WHERE d.piperun_deal_id = r->>'id' AND d.is_deleted = true;

  WITH diff AS (
    SELECT DISTINCT ON (r->>'id') r->>'id' AS id, CASE WHEN d.id IS NULL THEN 'missing' ELSE 'history_or_stale' END AS reason
      FROM jsonb_array_elements(p_rows) r
      LEFT JOIN deals d ON d.piperun_deal_id = r->>'id'
     WHERE r->>'id' ~ '^\d+$'
       AND (d.id IS NULL OR d.pipeline_id IS DISTINCT FROM p_pipeline
            OR d.status IS DISTINCT FROM r->>'status'
            OR (r->>'stage_id' IS NOT NULL AND d.stage_id IS DISTINCT FROM (r->>'stage_id')::int)
            OR NOT EXISTS (
              SELECT 1 FROM lia_attendances l
               WHERE l.id = d.lead_id AND l.merged_into IS NULL
                 AND l.piperun_deals_history @> jsonb_build_array(jsonb_build_object('deal_id', r->>'id', 'backfill_archive_v1', true))))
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

-- O que está aqui e não apareceu na listagem é conferido de novo por código em cada passagem.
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
    ON CONFLICT (piperun_deal_id) DO UPDATE
      SET status='pending', attempts=0, reason=EXCLUDED.reason, enqueued_at=now(), last_error=NULL
      WHERE piperun_mirror_backfill_queue.status='done'
    RETURNING 1
  )
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END $$;

-- Divergências por código da passagem. Negócio atualizado aqui depois da listagem não conta.
CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_backfill_divergences(p_pass integer)
RETURNS TABLE(piperun_deal_id text, pipeline_id integer, tipo text, no_piperun text, no_sistema text, bloqueia boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$
  WITH b AS (
    SELECT s.*, d.id AS did, d.pipeline_id AS d_pipe, d.status AS d_status, d.stage_id AS d_stage, d.owner_id AS d_owner,
           l.id AS lid, l.merged_into, l.pessoa_piperun_id AS l_person
      FROM piperun_mirror_backfill_seen s
      LEFT JOIN deals d ON d.piperun_deal_id = s.piperun_deal_id
      LEFT JOIN lia_attendances l ON l.id = d.lead_id
     WHERE s.pass = p_pass
       AND (d.id IS NULL OR d.piperun_updated_at IS NULL OR s.remote_updated_at IS NULL OR d.piperun_updated_at <= s.remote_updated_at)
  )
  SELECT b.piperun_deal_id, b.pipeline_id, v.tipo, v.r, v.l, v.bloqueia
    FROM b CROSS JOIN LATERAL (VALUES
      ('ausente',  b.piperun_deal_id, NULL::text, b.did IS NULL, true),
      ('funil',    b.pipeline_id::text, b.d_pipe::text, b.did IS NOT NULL AND b.d_pipe IS DISTINCT FROM b.pipeline_id, true),
      ('situacao', b.status, b.d_status, b.did IS NOT NULL AND b.d_status IS DISTINCT FROM b.status, true),
      ('etapa',    b.stage_id::text, b.d_stage::text, b.did IS NOT NULL AND b.stage_id IS NOT NULL AND b.d_stage IS DISTINCT FROM b.stage_id, true),
      ('contato_unido', NULL, b.lid::text, b.did IS NOT NULL AND (b.lid IS NULL OR b.merged_into IS NOT NULL), true),
      ('vendedor', b.owner_id::text, b.d_owner::text, b.did IS NOT NULL AND b.owner_id IS NOT NULL AND b.d_owner IS DISTINCT FROM b.owner_id, false),
      ('pessoa',   b.person_id::text, b.l_person::text, b.did IS NOT NULL AND b.person_id IS NOT NULL AND b.l_person IS DISTINCT FROM b.person_id, false)
    ) v(tipo, r, l, diverge, bloqueia)
   WHERE v.diverge
$f$;

-- Cópia dos anexos para o arquivo privado do CRM (aparecem na aba de arquivos do negócio).
CREATE TABLE IF NOT EXISTS public.piperun_file_archive (
  file_key text PRIMARY KEY,
  piperun_deal_id text NOT NULL,
  file_name text NOT NULL,
  url text NOT NULL,
  source_created_at timestamptz,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  storage_path text,
  size_bytes bigint,
  claimed_at timestamptz,
  copied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.piperun_file_archive TO service_role;
ALTER TABLE public.piperun_file_archive ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service only" ON public.piperun_file_archive FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX IF NOT EXISTS idx_piperun_file_archive_status ON public.piperun_file_archive (status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_deal_files_piperun ON public.crm_deal_files (storage_path) WHERE storage_path LIKE 'piperun/%';

CREATE OR REPLACE FUNCTION public.fn_claim_piperun_file_archive(p_limit integer)
RETURNS SETOF public.piperun_file_archive LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE piperun_file_archive f SET status = 'processing', attempts = f.attempts + 1, claimed_at = now()
   WHERE f.file_key IN (
     SELECT x.file_key FROM piperun_file_archive x
      WHERE x.status = 'pending' OR (x.status = 'processing' AND x.claimed_at < now() - interval '10 minutes')
      ORDER BY x.created_at LIMIT greatest(1, least(p_limit, 50)) FOR UPDATE SKIP LOCKED)
  RETURNING f.*;
$$;

REVOKE ALL ON FUNCTION public.fn_piperun_mirror_backfill_enqueue(integer, integer, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_piperun_mirror_backfill_close_pass(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_piperun_mirror_backfill_divergences(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_claim_piperun_file_archive(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_backfill_enqueue(integer, integer, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_backfill_close_pass(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_backfill_divergences(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_claim_piperun_file_archive(integer) TO service_role;
