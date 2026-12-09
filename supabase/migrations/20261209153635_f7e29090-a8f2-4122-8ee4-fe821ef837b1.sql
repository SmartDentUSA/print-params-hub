DO $mig$
DECLARE
  def text := pg_get_functiondef('public.fn_crm_dashboard'::regproc);
  old_txt text := $o$opened AS (SELECT o.*, public.fn_crm_resolve_stage(o.pipeline_id, o.stage_id, o.stage_name) AS stage_uuid FROM own o WHERE o.status = 'aberta' AND o.pipeline_id = p_pipeline),$o$;
  new_txt text := $n$opened AS (
  -- Etapa resolvida uma vez por par (stage_id, stage_name), não por negócio (funis grandes estouravam o tempo).
  WITH sm AS MATERIALIZED (
    SELECT x.stage_id, x.stage_name, public.fn_crm_resolve_stage(p_pipeline, x.stage_id, x.stage_name) AS stage_uuid
    FROM (SELECT DISTINCT o2.stage_id, o2.stage_name FROM own o2 WHERE o2.status = 'aberta' AND o2.pipeline_id = p_pipeline) x
  )
  SELECT o.*, sm.stage_uuid FROM own o
  LEFT JOIN sm ON sm.stage_id IS NOT DISTINCT FROM o.stage_id AND sm.stage_name IS NOT DISTINCT FROM o.stage_name
  WHERE o.status = 'aberta' AND o.pipeline_id = p_pipeline),$n$;
BEGIN
  IF position(old_txt in def) = 0 THEN
    RAISE EXCEPTION 'fn_crm_dashboard: trecho "opened" não encontrado';
  END IF;
  EXECUTE replace(def, old_txt, new_txt);
END
$mig$;