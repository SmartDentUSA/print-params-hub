-- 1) Indicador estático do painel: passa a ser detectado
DO $mig$
DECLARE v_def text; v_new text;
  v_old constant text := $o$(13, 'indicadores', 'configurado', 'Indicadores do card do evento ativos; painel consolidado previsto no P1')$o$;
  v_rep constant text := $n$(13, 'indicadores', CASE WHEN cardinality(v_present) > 0 THEN 'configurado' ELSE 'pendente' END,
          CASE WHEN cardinality(v_present) > 0 THEN cardinality(v_present) || ' formulário(s) alimentam o card do evento; painel consolidado previsto no P1' ELSE 'Nenhum formulário do evento alimenta o card ainda' END)$n$;
BEGIN
  v_def := pg_get_functiondef('public.fn_event_infrastructure_internal(uuid)'::regprocedure);
  v_new := replace(v_def, v_old, v_rep);
  IF v_new = v_def THEN RAISE EXCEPTION 'Trecho do indicador não encontrado em fn_event_infrastructure_internal'; END IF;
  EXECUTE v_new;
END $mig$;
REVOKE ALL ON FUNCTION public.fn_event_infrastructure_internal(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_infrastructure_internal(uuid) TO service_role;

-- 2) Verificação de acesso dos indicadores de evento (falha = rollback)
DO $test$
DECLARE v_admin uuid; v_norole uuid; v_event uuid; n_admin int; n_norole int; j_admin jsonb; j_norole jsonb;
BEGIN
  SELECT user_id INTO v_admin FROM public.user_roles WHERE role = 'admin' LIMIT 1;
  SELECT u.id INTO v_norole FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = u.id) LIMIT 1;
  SELECT (a.event_data->>'event_id')::uuid INTO v_event FROM public.lead_activity_log a
   WHERE a.event_type = 'form_submission' AND a.event_data->>'event_id' IS NOT NULL
     AND a.event_timestamp > now() - interval '60 days' LIMIT 1;
  IF v_admin IS NULL OR v_norole IS NULL OR v_event IS NULL THEN RETURN; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n_admin FROM public.fn_event_lead_stats(v_event);
  SELECT public.fn_event_extra_stats(v_event) INTO j_admin;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_norole, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_norole::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n_norole FROM public.fn_event_lead_stats(v_event);
  SELECT public.fn_event_extra_stats(v_event) INTO j_norole;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);

  IF n_admin < 1 OR j_admin IS NULL THEN RAISE EXCEPTION 'Administrador deixou de ver os indicadores (linhas=%, extra nulo=%)', n_admin, j_admin IS NULL; END IF;
  IF n_norole <> 0 OR j_norole IS NOT NULL THEN RAISE EXCEPTION 'Pessoa sem função interna ainda vê indicadores (linhas=%)', n_norole; END IF;
END $test$;