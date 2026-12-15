-- Etapa 1 (padronização de eventos): fixtures transacionais, desfeitas ao final.
-- Nenhum evento, formulário ou pasta real é criado ou alterado.
DO $test$
DECLARE
  e1 uuid := gen_random_uuid(); e2 uuid := gen_random_uuid(); e3 uuid := gen_random_uuid(); e4 uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  r jsonb; n int; s text; f_before uuid[]; f_after uuid[]; ok boolean; checked boolean := false;
  ev_hash_before text; ev_hash_after text;
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SELECT md5(string_agg(id::text || coalesce(slug, '') || updated_at::text, ',' ORDER BY id)) INTO ev_hash_before FROM public.smartops_events;
  BEGIN
    -- 1) evento novo: endereço, 10 fases, planejamento em branco e 3 formulários
    INSERT INTO public.smartops_events(id, name, start_date, end_date, event_type) VALUES (e1, 'Teste Etapa 1 — Evento Universal', '2031-01-10', '2031-01-12', 'feira_congresso');
    SELECT slug INTO s FROM public.smartops_events WHERE id = e1;
    IF s <> 'teste-etapa-1-evento-universal' THEN RAISE EXCEPTION 'slug automático inesperado: %', s; END IF;
    IF (SELECT count(*) FROM public.smartops_event_phases WHERE event_id = e1) <> 10 THEN RAISE EXCEPTION 'evento novo deve ter 10 fases'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.smartops_event_planning WHERE event_id = e1 AND objectives IS NULL AND budget_amount IS NULL AND budget_currency IS NULL AND owners = '[]'::jsonb AND schedule = '[]'::jsonb) THEN
      RAISE EXCEPTION 'planejamento deve nascer vazio, sem dados fictícios'; END IF;
    IF (SELECT count(*) FROM public.smartops_event_phases WHERE event_id = e1 AND (status <> 'nao_iniciada' OR owners <> '[]'::jsonb OR due_date IS NOT NULL)) > 0 THEN
      RAISE EXCEPTION 'fases devem nascer sem responsáveis nem prazos'; END IF;
    IF (SELECT count(*) FROM public.smartops_forms WHERE event_id = e1) <> 3 THEN RAISE EXCEPTION 'evento novo deve ter 3 formulários'; END IF;
    SELECT array_agg(id ORDER BY id) INTO f_before FROM public.smartops_forms WHERE event_id = e1;

    -- 2) idempotência: execuções repetidas não criam nem alteram nada
    FOR i IN 1..3 LOOP
      r := public.fn_event_complete_structure_internal(e1, actor, 'teste@example.com');
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'results') x WHERE x ->> 'result' IN ('created', 'error')) THEN
        RAISE EXCEPTION 'reexecução % não pode criar nem falhar: %', i, r; END IF;
    END LOOP;
    SELECT array_agg(id ORDER BY id) INTO f_after FROM public.smartops_forms WHERE event_id = e1;
    IF f_before IS DISTINCT FROM f_after THEN RAISE EXCEPTION 'IDs dos formulários mudaram na reexecução'; END IF;
    IF (SELECT count(*) FROM public.smartops_event_phases WHERE event_id = e1) <> 10 OR (SELECT count(*) FROM public.smartops_event_planning WHERE event_id = e1) <> 1 THEN
      RAISE EXCEPTION 'reexecução duplicou fases ou planejamento'; END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'results') x WHERE x ->> 'resource' = 'drive' AND x ->> 'result' = 'pending') THEN
      RAISE EXCEPTION 'Drive ausente deve ficar pendente, não concluído'; END IF;

    -- 3) concorrência: as restrições impedem duplicidade mesmo sem a trava
    BEGIN
      INSERT INTO public.smartops_event_phases(event_id, phase_key, position) VALUES (e1, 'criacao', 1);
      RAISE EXCEPTION 'fase duplicada foi aceita';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN
      INSERT INTO public.smartops_event_planning(event_id) VALUES (e1);
      RAISE EXCEPTION 'planejamento duplicado foi aceito';
    EXCEPTION WHEN unique_violation THEN NULL; END;

    -- 4) recuperação parcial: só o que falta é recriado, o restante é preservado
    UPDATE public.smartops_event_phases SET status = 'em_andamento', notes = 'preservar' WHERE event_id = e1 AND phase_key = 'planejamento';
    DELETE FROM public.smartops_event_phases WHERE event_id = e1 AND phase_key IN ('divulgacao', 'execucao', 'pos_evento');
    DELETE FROM public.smartops_forms WHERE event_id = e1 AND form_purpose = 'kol_expansao';
    r := public.fn_event_complete_structure_internal(e1, actor, 'teste@example.com');
    IF (SELECT count(*) FROM public.smartops_event_phases WHERE event_id = e1) <> 10 THEN RAISE EXCEPTION 'fases pendentes não foram completadas'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.smartops_event_phases WHERE event_id = e1 AND phase_key = 'planejamento' AND status = 'em_andamento' AND notes = 'preservar') THEN
      RAISE EXCEPTION 'fase existente foi sobrescrita'; END IF;
    IF (SELECT count(*) FROM jsonb_array_elements(r -> 'results') x WHERE x ->> 'resource' = 'formularios' AND x ->> 'result' = 'created') <> 1 THEN
      RAISE EXCEPTION 'somente o formulário ausente deveria ser criado: %', r; END IF;
    IF (SELECT array_agg(id ORDER BY id) FROM public.smartops_forms WHERE event_id = e1 AND form_purpose <> 'kol_expansao')
       IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(f_before) x WHERE x IN (SELECT id FROM public.smartops_forms WHERE event_id = e1 AND form_purpose <> 'kol_expansao')) THEN
      RAISE EXCEPTION 'formulários existentes foram trocados'; END IF;

    -- 5) falha parcial registrada e retomada: nome sem letras não gera endereço, mas as fases são criadas
    INSERT INTO public.smartops_events(id, name, start_date, end_date) VALUES (e2, '!!!', '2031-02-01', '2031-02-02');
    IF (SELECT slug FROM public.smartops_events WHERE id = e2) IS NOT NULL THEN RAISE EXCEPTION 'nome inválido não deve gerar endereço'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.smartops_event_provisioning_log WHERE event_id = e2 AND resource_key = 'cadastro' AND result = 'error' AND error IS NOT NULL) THEN
      RAISE EXCEPTION 'erro do endereço não foi registrado'; END IF;
    IF (SELECT count(*) FROM public.smartops_event_phases WHERE event_id = e2) <> 10 THEN RAISE EXCEPTION 'falha parcial não pode impedir as demais etapas'; END IF;
    IF (public.fn_event_infrastructure_internal(e2) -> 'resources' -> 0 ->> 'state') <> 'erro' THEN RAISE EXCEPTION 'recurso com falha deve aparecer como erro'; END IF;
    UPDATE public.smartops_events SET name = 'Teste Etapa 1 Retomada' WHERE id = e2;
    r := public.fn_event_complete_structure_internal(e2, actor, 'teste@example.com');
    IF (SELECT slug FROM public.smartops_events WHERE id = e2) <> 'teste-etapa-1-retomada' THEN RAISE EXCEPTION 'retomada não completou o endereço'; END IF;
    IF (SELECT count(*) FROM jsonb_array_elements(r -> 'results') x WHERE x ->> 'result' = 'created') <> 1 THEN RAISE EXCEPTION 'retomada deve criar só o pendente: %', r; END IF;

    -- 6) endereço: único, validado, com histórico do anterior
    INSERT INTO public.smartops_events(id, name, start_date, end_date) VALUES (e3, 'Teste Etapa 1 — Evento Universal', '2032-01-10', '2032-01-12');
    IF (SELECT slug FROM public.smartops_events WHERE id = e3) <> 'teste-etapa-1-evento-universal-2' THEN RAISE EXCEPTION 'endereço repetido deve receber sufixo'; END IF;
    UPDATE public.smartops_events SET slug = 'Novo-Endereco-Teste' WHERE id = e1;
    IF (SELECT slug FROM public.smartops_events WHERE id = e1) <> 'novo-endereco-teste' THEN RAISE EXCEPTION 'endereço deve ser normalizado'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.smartops_event_slug_aliases WHERE slug = 'teste-etapa-1-evento-universal' AND event_id = e1) THEN RAISE EXCEPTION 'endereço anterior deve ficar guardado'; END IF;
    BEGIN UPDATE public.smartops_events SET slug = 'teste-etapa-1-evento-universal' WHERE id = e2; RAISE EXCEPTION 'endereço antigo de outro evento foi aceito';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN UPDATE public.smartops_events SET slug = 'novo-endereco-teste' WHERE id = e2; RAISE EXCEPTION 'endereço em uso foi aceito';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN UPDATE public.smartops_events SET slug = 'com espaço' WHERE id = e2; RAISE EXCEPTION 'endereço inválido foi aceito';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.smartops_events SET slug = NULL WHERE id = e1; RAISE EXCEPTION 'endereço vazio foi aceito';
    EXCEPTION WHEN check_violation THEN NULL; END;
    UPDATE public.smartops_events SET slug = 'teste-etapa-1-evento-universal' WHERE id = e1;
    IF EXISTS (SELECT 1 FROM public.smartops_event_slug_aliases WHERE slug = 'teste-etapa-1-evento-universal') THEN RAISE EXCEPTION 'voltar ao endereço antigo deve liberar o registro'; END IF;

    -- 7) formulários conforme o tipo e a configuração
    IF public.fn_event_applicable_form_purposes('campanha_promocional', '{}') <> ARRAY['distribuicao'] THEN RAISE EXCEPTION 'campanha promocional só tem distribuição'; END IF;
    IF public.fn_event_applicable_form_purposes('feira_congresso', '{"forms":{"kol_expansao":false}}') <> ARRAY['feira_evento', 'distribuicao'] THEN RAISE EXCEPTION 'formulário desligado não é aplicável'; END IF;
    INSERT INTO public.smartops_events(id, name, start_date, end_date, event_type) VALUES (e4, 'Teste Etapa 1 Campanha', '2031-03-01', '2031-03-05', 'campanha_promocional');
    IF (SELECT count(*) FROM public.smartops_forms WHERE event_id = e4) <> 1 THEN RAISE EXCEPTION 'campanha deve manter só o formulário existente hoje'; END IF;

    -- 8) painel: 13 recursos, nada homologado sozinho, homologação só com responsável
    r := public.fn_event_infrastructure_internal(e1);
    IF jsonb_array_length(r -> 'resources') <> 13 THEN RAISE EXCEPTION 'painel deve listar 13 recursos'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'resources') x WHERE x ->> 'state' IN ('homologado', 'em_validacao')) THEN RAISE EXCEPTION 'nada pode nascer homologado ou em validação'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'resources') x WHERE x ->> 'state' NOT IN ('nao_aplicavel', 'pendente', 'configurado', 'em_validacao', 'homologado', 'erro')) THEN RAISE EXCEPTION 'estado fora da lista'; END IF;
    BEGIN PERFORM public.fn_event_set_resource_state_internal(e1, 'formularios', 'homologado', NULL, NULL, NULL); RAISE EXCEPTION 'homologação sem responsável foi aceita';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN PERFORM public.fn_event_set_resource_state_internal(e1, 'formularios', 'configurado', NULL, actor, 'a@b.c'); RAISE EXCEPTION 'estado automático não pode ser marcado manualmente';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    PERFORM public.fn_event_set_resource_state_internal(e1, 'formularios', 'homologado', 'teste', actor, 'teste@example.com');
    PERFORM public.fn_event_set_resource_state_internal(e1, 'drive', 'homologado', 'teste', actor, 'teste@example.com');
    r := public.fn_event_infrastructure_internal(e1);
    IF (SELECT x ->> 'state' FROM jsonb_array_elements(r -> 'resources') x WHERE x ->> 'key' = 'formularios') <> 'homologado' THEN RAISE EXCEPTION 'homologação manual não apareceu'; END IF;
    IF (SELECT x ->> 'state' FROM jsonb_array_elements(r -> 'resources') x WHERE x ->> 'key' = 'drive') <> 'pendente' THEN RAISE EXCEPTION 'recurso ausente não pode aparecer homologado'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.smartops_event_provisioning_log WHERE event_id = e1 AND action = 'manual_state' AND executed_by = actor AND executed_by_email = 'teste@example.com') THEN
      RAISE EXCEPTION 'marcação manual precisa de responsável e horário'; END IF;

    -- 9) fases: histórico e validação
    UPDATE public.smartops_event_phases SET status = 'concluida', owners = '["Fulano"]'::jsonb WHERE event_id = e1 AND phase_key = 'criacao';
    IF (SELECT count(*) FROM public.smartops_event_phase_history WHERE event_id = e1 AND phase_key = 'criacao' AND change_type = 'alterada' AND old_values ->> 'status' = 'nao_iniciada' AND new_values ->> 'status' = 'concluida') <> 1 THEN
      RAISE EXCEPTION 'alteração de fase deve gerar histórico'; END IF;
    UPDATE public.smartops_event_phases SET status = 'concluida' WHERE event_id = e1 AND phase_key = 'criacao';
    IF (SELECT count(*) FROM public.smartops_event_phase_history WHERE event_id = e1 AND phase_key = 'criacao' AND change_type = 'alterada') <> 1 THEN RAISE EXCEPTION 'salvar sem mudar não gera histórico'; END IF;
    BEGIN UPDATE public.smartops_event_phases SET status = 'homologada' WHERE event_id = e1 AND phase_key = 'criacao'; RAISE EXCEPTION 'situação inválida de fase foi aceita';
    EXCEPTION WHEN check_violation THEN NULL; END;

    -- 10) registro de operações com responsável e horário
    IF EXISTS (SELECT 1 FROM public.smartops_event_provisioning_log WHERE event_id = e1 AND run_id IS NOT NULL AND action = 'provision' AND created_at IS NULL) THEN RAISE EXCEPTION 'registro sem horário'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.smartops_event_provisioning_log WHERE event_id = e1 AND action = 'provision' AND executed_by = actor) THEN RAISE EXCEPTION 'registro sem responsável'; END IF;

    -- 11) permissões: nada disponível para visitante sem login
    SELECT bool_or(has_function_privilege('anon', p.oid, 'execute')) INTO ok FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('fn_event_complete_structure_internal', 'fn_event_infrastructure_internal',
      'fn_event_set_resource_state_internal', 'fn_event_unique_slug', 'fn_event_slug_guard', 'fn_event_slug_history', 'fn_event_phase_guard',
      'fn_event_phase_history', 'fn_event_planning_guard', 'fn_event_autoprovision', 'fn_clone_distribuicao_form_for_event',
      'fn_clone_lead_form_for_event', 'fn_clone_kol_expansao_form_for_event');
    IF ok THEN RAISE EXCEPTION 'função administrativa executável por anônimo'; END IF;
    SELECT bool_or(has_function_privilege('authenticated', p.oid, 'execute')) INTO ok FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('fn_event_complete_structure_internal', 'fn_event_infrastructure_internal', 'fn_event_set_resource_state_internal');
    IF ok THEN RAISE EXCEPTION 'rotina interna executável por usuário comum'; END IF;
    SELECT bool_or(has_table_privilege('anon', c.oid, 'select') OR has_table_privilege('anon', c.oid, 'insert') OR has_table_privilege('anon', c.oid, 'update') OR has_table_privilege('anon', c.oid, 'delete')) INTO ok
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('smartops_event_planning', 'smartops_event_phases', 'smartops_event_phase_history',
      'smartops_event_resource_status', 'smartops_event_provisioning_log', 'smartops_event_slug_aliases');
    IF ok THEN RAISE EXCEPTION 'tabela nova acessível por anônimo'; END IF;
    IF EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'smartops\_event\_%' AND c.relkind = 'r' AND NOT c.relrowsecurity
               AND c.relname IN ('smartops_event_planning', 'smartops_event_phases', 'smartops_event_phase_history', 'smartops_event_resource_status', 'smartops_event_provisioning_log', 'smartops_event_slug_aliases')) THEN
      RAISE EXCEPTION 'tabela nova sem RLS'; END IF;

    checked := true;
    RAISE EXCEPTION USING ERRCODE = 'P0999', MESSAGE = 'rollback';
  EXCEPTION WHEN SQLSTATE 'P0999' THEN NULL;
  END;
  IF NOT checked THEN RAISE EXCEPTION 'Os testes não chegaram ao fim'; END IF;
  IF EXISTS (SELECT 1 FROM public.smartops_events WHERE id IN (e1, e2, e3, e4)) THEN RAISE EXCEPTION 'fixtures não foram desfeitas'; END IF;
  SELECT md5(string_agg(id::text || coalesce(slug, '') || updated_at::text, ',' ORDER BY id)) INTO ev_hash_after FROM public.smartops_events;
  IF ev_hash_before IS DISTINCT FROM ev_hash_after THEN RAISE EXCEPTION 'eventos reais foram alterados pelo teste'; END IF;
END $test$;
