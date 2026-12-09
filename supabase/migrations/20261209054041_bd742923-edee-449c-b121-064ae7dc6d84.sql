DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.fn_crm_dashboard(boolean, integer, text, timestamptz, timestamptz, timestamptz, integer, text)'::regprocedure);
  n := replace(d, $a$SELECT a.due_at, a.done_at FROM public.crm_activities a JOIN$a$,
                  $a$SELECT a.due_at, a.done_at, a.kind, a.deal_id, d.status AS deal_status FROM public.crm_activities a JOIN$a$);
  n := replace(n, $a$'done', count(*) FILTER (WHERE done_at >= p_from AND done_at < p_to)) FROM acts)$a$,
                  $a$'done', count(*) FILTER (WHERE done_at >= p_from AND done_at < p_to),
       'meetings_scheduled', count(*) FILTER (WHERE kind = 'reuniao' AND due_at >= p_from AND due_at < p_to),
       'meetings_done', count(*) FILTER (WHERE kind = 'reuniao' AND done_at >= p_from AND done_at < p_to),
       'meetings_deals', count(DISTINCT deal_id) FILTER (WHERE kind = 'reuniao' AND done_at >= p_from AND done_at < p_to),
       'meetings_won', count(DISTINCT deal_id) FILTER (WHERE kind = 'reuniao' AND done_at >= p_from AND done_at < p_to AND deal_status = 'ganha')) FROM acts)$a$);
  IF position('deal_status FROM public.crm_activities' in n) = 0 OR position('meetings_won' in n) = 0 OR position('meetings_won' in d) > 0 THEN
    RAISE EXCEPTION 'fn_crm_dashboard: trecho esperado não encontrado';
  END IF;
  EXECUTE n;
END
$do$;