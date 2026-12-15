-- Fase P0.2 (rastreabilidade dos eventos): fixtures transacionais, desfeitas ao final.
-- Nenhum evento, formulário, lead, negócio ou link real é criado ou alterado.
DO $test$
DECLARE
  ev1 uuid := gen_random_uuid(); ev2 uuid := gen_random_uuid(); actor uuid := gen_random_uuid();
  f1 uuid; f2 uuid; l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid();
  d_before uuid := gen_random_uuid(); d_next uuid := gen_random_uuid(); d_later uuid := gen_random_uuid(); d_two uuid := gen_random_uuid(); d_open uuid := gen_random_uuid();
  r jsonb; r2 jsonb; code_link text; code_qr text; v1 int; v2 int; v3 int; n int; x record; checked boolean := false;
  hash_before text; hash_after text; origem_before text; origem_after text;
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  SELECT md5(string_agg(id::text || name || coalesce(slug, '') || updated_at::text, ',' ORDER BY id)) INTO hash_before FROM public.smartops_forms;
  BEGIN
    INSERT INTO public.smartops_events(id, name, short_name, start_date, end_date, event_type) VALUES
      (ev1, 'Teste P0.2 — Evento A', 'TESTE A 2031', '2031-01-10', '2031-01-12', 'feira_congresso'),
      (ev2, 'Teste P0.2 — Evento B', 'TESTE B 2031', '2031-03-10', '2031-03-12', 'feira_congresso');
    SELECT id INTO f1 FROM public.smartops_forms WHERE event_id = ev1 AND form_purpose = 'feira_evento';
    SELECT id INTO f2 FROM public.smartops_forms WHERE event_id = ev2 AND form_purpose = 'feira_evento';
    IF f1 IS NULL OR f2 IS NULL THEN RAISE EXCEPTION 'formulários de teste não foram criados'; END IF;

    -- 1) link e QR Code têm identificador e código próprios, com os UTMs gravados
    r := public.fn_event_create_tracked_links_internal(ev1, f1, 'grupos_whatsapp', 'Grupo VIP', NULL, 'Lançamento', 'form', ARRAY['link','qr'], actor, 'teste@example.com');
    IF jsonb_array_length(r -> 'results') <> 2 OR EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'results') e WHERE e ->> 'result' <> 'created') THEN
      RAISE EXCEPTION 'link e QR deveriam ser criados: %', r; END IF;
    SELECT code INTO code_link FROM public.event_tracked_links WHERE event_id = ev1 AND kind = 'link';
    SELECT code INTO code_qr FROM public.event_tracked_links WHERE event_id = ev1 AND kind = 'qr';
    IF code_link = code_qr OR code_link !~ '^[a-z0-9]{8}$' OR code_qr !~ '^[a-z0-9]{8}$' THEN RAISE EXCEPTION 'códigos inválidos: % %', code_link, code_qr; END IF;
    SELECT * INTO x FROM public.event_tracked_links WHERE code = code_qr;
    IF x.utm_source <> 'grupos' OR x.utm_medium <> 'qr' OR x.utm_campaign <> 'teste-a-2031_lancamento' OR x.utm_content <> 'grupo-vip-qr-' || code_qr THEN
      RAISE EXCEPTION 'UTMs do QR inesperados: % % % %', x.utm_source, x.utm_medium, x.utm_campaign, x.utm_content; END IF;

    -- 2) duplicidade: repetir a mesma combinação não cria outro link
    r2 := public.fn_event_create_tracked_links_internal(ev1, f1, 'grupos_whatsapp', 'grupo vip', NULL, 'lançamento', 'form', ARRAY['link','qr','qr'], actor, NULL);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(r2 -> 'results') e WHERE e ->> 'result' <> 'existing') OR (SELECT count(*) FROM public.event_tracked_links WHERE event_id = ev1) <> 2 THEN
      RAISE EXCEPTION 'repetição criou duplicado: %', r2; END IF;
    -- outra identificação = outro link; canal personalizado exige nome; formulário de outro evento é recusado
    PERFORM public.fn_event_create_tracked_links_internal(ev1, f1, 'kol', 'Dra. Ana', NULL, NULL, 'form', ARRAY['link'], actor, NULL);
    IF (SELECT count(*) FROM public.event_tracked_links WHERE event_id = ev1) <> 3 THEN RAISE EXCEPTION 'link de outro canal não foi criado'; END IF;
    BEGIN PERFORM public.fn_event_create_tracked_links_internal(ev1, f1, 'outro', '', NULL, NULL, 'form', ARRAY['link'], actor, NULL); RAISE EXCEPTION 'canal personalizado sem nome foi aceito';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'Informe o nome%' THEN RAISE; END IF; END;
    BEGIN PERFORM public.fn_event_create_tracked_links_internal(ev1, f2, 'site', '', NULL, NULL, 'form', ARRAY['link'], actor, NULL); RAISE EXCEPTION 'formulário de outro evento foi aceito';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'O formulário não pertence%' THEN RAISE; END IF; END;

    -- 3) clique: conta acesso real, não conta robô de prévia, código desconhecido não devolve nada
    r := public.fn_event_tracked_link_click_internal(code_qr, 'sessao1', 'mobile', 'chrome', NULL, true);
    PERFORM public.fn_event_tracked_link_click_internal(code_qr, 'sessao1', 'mobile', 'chrome', NULL, false);
    IF (SELECT click_count FROM public.event_tracked_links WHERE code = code_qr) <> 1 OR (SELECT count(*) FROM public.event_link_clicks c JOIN public.event_tracked_links l ON l.id = c.link_id WHERE l.code = code_qr) <> 1 THEN
      RAISE EXCEPTION 'contagem de cliques incorreta'; END IF;
    IF r ->> 'utm_content' IS NULL OR r ->> 'form_slug' IS NULL THEN RAISE EXCEPTION 'clique não devolveu destino: %', r; END IF;
    IF public.fn_event_tracked_link_click_internal('zzzzzzz9', 's', 'd', 'b', NULL, true) IS NOT NULL THEN RAISE EXCEPTION 'código desconhecido devolveu destino'; END IF;

    -- 4) versionamento: mudar pergunta cria versão nova; voltar ao que era reaproveita a versão
    SELECT version INTO v1 FROM public.fn_form_version_current(f1);
    UPDATE public.smartops_form_fields SET label = label || ' (alterada)' WHERE id = (SELECT id FROM public.smartops_form_fields WHERE form_id = f1 ORDER BY order_index LIMIT 1);
    SELECT version INTO v2 FROM public.fn_form_version_current(f1);
    UPDATE public.smartops_form_fields SET label = replace(label, ' (alterada)', '') WHERE form_id = f1;
    SELECT version INTO v3 FROM public.fn_form_version_current(f1);
    IF v2 <> v1 + 1 OR v3 <> v1 OR (SELECT count(*) FROM public.smartops_form_versions WHERE form_id = f1) <> 2 THEN
      RAISE EXCEPTION 'versionamento inesperado: v1=% v2=% v3=%', v1, v2, v3; END IF;
    -- renomear o formulário não cria versão (o nome não é estrutura) e o identificador não muda
    UPDATE public.smartops_forms SET name = name || ' renomeado' WHERE id = f1;
    IF (SELECT version FROM public.fn_form_version_current(f1)) <> v1 THEN RAISE EXCEPTION 'renomear criou versão'; END IF;

    -- 5) interação: grava versão respondida, link, canal e os cinco UTMs; reenvio não duplica
    INSERT INTO public.lia_attendances(id, nome, email, origem_primeiro_contato, source) VALUES
      (l1, 'Teste P0.2 Um', 'teste-p02-1-' || l1 || '@example.com', 'ORIGEM ORIGINAL', 'teste'),
      (l2, 'Teste P0.2 Dois', 'teste-p02-2-' || l2 || '@example.com', 'ORIGEM ORIGINAL', 'teste'),
      (l3, 'Teste P0.2 Três', 'teste-p02-3-' || l3 || '@example.com', 'ORIGEM ORIGINAL', 'teste');
    r := public.fn_event_record_touchpoint_internal(jsonb_build_object('lead_id', l1, 'form_id', f1, 'link_code', code_qr, 'submission_key', 'sub:t1',
      'utm_source', 'grupos', 'utm_medium', 'qr', 'utm_campaign', 'teste-a-2031', 'utm_content', 'conteudo-x', 'utm_term', 'termo-y',
      'occurred_at', '2031-01-10T12:00:00Z'));
    r2 := public.fn_event_record_touchpoint_internal(jsonb_build_object('lead_id', l1, 'form_id', f1, 'link_code', code_qr, 'submission_key', 'sub:t1', 'occurred_at', '2031-01-10T12:00:05Z'));
    IF (r2 ->> 'duplicate')::boolean IS NOT TRUE OR (SELECT count(*) FROM public.event_touchpoints WHERE lead_id = l1) <> 1 THEN RAISE EXCEPTION 'reenvio duplicou a interação: %', r2; END IF;
    SELECT * INTO x FROM public.event_touchpoints WHERE lead_id = l1;
    IF x.event_id <> ev1 OR x.form_id <> f1 OR x.form_version <> v1 OR x.link_code <> code_qr OR x.link_kind <> 'qr' OR x.channel <> 'grupos_whatsapp'
       OR x.utm_source <> 'grupos' OR x.utm_medium <> 'qr' OR x.utm_campaign <> 'teste-a-2031' OR x.utm_content <> 'conteudo-x' OR x.utm_term <> 'termo-y' THEN
      RAISE EXCEPTION 'interação gravada incompleta: %', to_jsonb(x); END IF;
    -- formulário renomeado continua ligado pelo identificador; sem identificador, o nome serve de reserva
    r := public.fn_event_record_touchpoint_internal(jsonb_build_object('lead_id', l2, 'form_name', (SELECT name FROM public.smartops_forms WHERE id = f1), 'submission_key', 'sub:t2', 'occurred_at', '2031-01-10T13:00:00Z'));
    IF (r ->> 'form_id')::uuid <> f1 OR (r ->> 'event_id')::uuid <> ev1 THEN RAISE EXCEPTION 'reserva pelo nome falhou: %', r; END IF;
    -- origem original do lead não muda
    IF (SELECT count(*) FROM public.lia_attendances WHERE id IN (l1, l2, l3) AND origem_primeiro_contato = 'ORIGEM ORIGINAL') <> 3 THEN RAISE EXCEPTION 'origem original do lead foi alterada'; END IF;

    -- 6) receita: originada × influenciada, sem contar o mesmo negócio duas vezes
    -- lead 1: negócio que já existia (influenciada), próximo negócio (originada), negócio seguinte (influenciada)
    INSERT INTO public.deals(id, piperun_deal_id, lead_id, status, value, piperun_created_at, closed_at, deal_title) VALUES
      (d_before, 'teste-p02-' || d_before, l1, 'ganha', 1000, '2031-01-05T10:00:00Z', '2031-01-20T10:00:00Z', 'já existia'),
      (d_next,   'teste-p02-' || d_next,   l1, 'ganha', 2000, '2031-01-15T10:00:00Z', '2031-02-01T10:00:00Z', 'próximo'),
      (d_later,  'teste-p02-' || d_later,  l1, 'ganha', 4000, '2031-06-01T10:00:00Z', '2031-06-10T10:00:00Z', 'seguinte'),
      (d_open,   'teste-p02-' || d_open,   l1, 'aberta', 9000, '2031-07-01T10:00:00Z', NULL, 'aberto não conta');
    -- lead 3: dois eventos antes do mesmo negócio — originado só pelo último contato, influenciado pelo outro
    PERFORM public.fn_event_record_touchpoint_internal(jsonb_build_object('lead_id', l3, 'form_id', f1, 'submission_key', 'sub:t3a', 'occurred_at', '2031-01-11T12:00:00Z'));
    PERFORM public.fn_event_record_touchpoint_internal(jsonb_build_object('lead_id', l3, 'form_id', f2, 'submission_key', 'sub:t3b', 'occurred_at', '2031-03-11T12:00:00Z'));
    INSERT INTO public.deals(id, piperun_deal_id, lead_id, status, value, piperun_created_at, closed_at, deal_title) VALUES
      (d_two, 'teste-p02-' || d_two, l3, 'ganha', 8000, '2031-03-20T10:00:00Z', '2031-04-01T10:00:00Z', 'dois eventos');

    IF (SELECT attribution FROM public.fn_event_attribution_core(ev1) WHERE deal_id = d_before) <> 'influenciada' THEN RAISE EXCEPTION 'negócio que já existia deveria ser influenciado'; END IF;
    IF (SELECT attribution FROM public.fn_event_attribution_core(ev1) WHERE deal_id = d_next) <> 'originada' THEN RAISE EXCEPTION 'próximo negócio deveria ser originado'; END IF;
    IF (SELECT attribution FROM public.fn_event_attribution_core(ev1) WHERE deal_id = d_later) <> 'influenciada' THEN RAISE EXCEPTION 'negócio seguinte deveria ser influenciado'; END IF;
    IF EXISTS (SELECT 1 FROM public.fn_event_attribution_core() WHERE deal_id = d_open) THEN RAISE EXCEPTION 'negócio aberto entrou na receita'; END IF;
    IF (SELECT attribution FROM public.fn_event_attribution_core(ev2) WHERE deal_id = d_two) <> 'originada'
       OR (SELECT attribution FROM public.fn_event_attribution_core(ev1) WHERE deal_id = d_two) <> 'influenciada' THEN RAISE EXCEPTION 'negócio de dois eventos atribuído errado'; END IF;
    -- canal do negócio originado vem do link do contato
    IF (SELECT channel FROM public.fn_event_attribution_core(ev1) WHERE deal_id = d_next) <> 'grupos_whatsapp' THEN RAISE EXCEPTION 'canal da receita originada não veio do link'; END IF;
    -- cada negócio uma vez por evento e originado por um único evento
    IF EXISTS (SELECT 1 FROM public.fn_event_attribution_core() GROUP BY event_id, deal_id HAVING count(*) > 1) THEN RAISE EXCEPTION 'negócio repetido no mesmo evento'; END IF;
    IF EXISTS (SELECT 1 FROM public.fn_event_attribution_core() WHERE attribution = 'originada' GROUP BY deal_id HAVING count(*) > 1) THEN RAISE EXCEPTION 'negócio originado por mais de um evento'; END IF;

    -- 7) visão do painel: totais do evento e consolidado sem repetição
    r := public.fn_event_tracking_overview_internal(ev1, NULL);
    IF (r #>> '{totals,originada_valor}')::numeric <> 2000 OR (r #>> '{totals,influenciada_valor}')::numeric <> 13000 THEN RAISE EXCEPTION 'totais do evento A: %', r -> 'totals'; END IF;
    IF (r #>> '{totals,interacoes}')::int <> 3 OR (r #>> '{totals,leads}')::int <> 3 OR (r #>> '{totals,cliques}')::int <> 1 THEN RAISE EXCEPTION 'contagens do evento A: %', r -> 'totals'; END IF;
    IF jsonb_array_length(r -> 'links') <> 3 OR jsonb_array_length(r -> 'forms') <> 3 THEN RAISE EXCEPTION 'listas do painel: % links, % formulários', jsonb_array_length(r -> 'links'), jsonb_array_length(r -> 'forms'); END IF;
    r2 := public.fn_event_tracking_overview_internal(ev2, NULL);
    IF (r2 #>> '{totals,originada_valor}')::numeric <> 8000 OR (r2 #>> '{totals,influenciada_valor}')::numeric <> 0 THEN RAISE EXCEPTION 'totais do evento B: %', r2 -> 'totals'; END IF;
    -- soma ingênua por evento repetiria o negócio de dois eventos (8000); o consolidado não repete
    SELECT count(*) INTO n FROM public.fn_event_attribution_core() WHERE deal_id IN (d_before, d_next, d_later, d_two);
    IF n <> 5 OR (SELECT count(DISTINCT deal_id) FROM public.fn_event_attribution_core() WHERE deal_id IN (d_before, d_next, d_later, d_two)) <> 4 THEN RAISE EXCEPTION 'esperadas 5 linhas para 4 negócios, vieram %', n; END IF;
    IF (r #>> '{consolidated,soma_por_evento}')::numeric - (r #>> '{consolidated,valor_unico}')::numeric < 8000 THEN RAISE EXCEPTION 'consolidado não removeu a repetição: %', r -> 'consolidated'; END IF;

    -- 8) arquivar não quebra o endereço; reativar volta para a lista
    PERFORM public.fn_event_archive_tracked_link_internal((SELECT id FROM public.event_tracked_links WHERE code = code_link), true);
    IF public.fn_event_tracked_link_click_internal(code_link, 's2', 'desktop', 'chrome', NULL, true) IS NULL THEN RAISE EXCEPTION 'link arquivado parou de funcionar'; END IF;
    r := public.fn_event_create_tracked_links_internal(ev1, f1, 'grupos_whatsapp', 'Grupo VIP', NULL, 'Lançamento', 'form', ARRAY['link'], actor, NULL);
    IF r #>> '{results,0,result}' <> 'restored' THEN RAISE EXCEPTION 'link arquivado deveria ser reativado: %', r; END IF;

    -- 9) infraestrutura detecta links e QR Codes rastreáveis
    r := public.fn_event_infrastructure_internal(ev1);
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'resources') e WHERE e ->> 'key' = 'qr_codes' AND e ->> 'detected' = 'configurado') THEN RAISE EXCEPTION 'QR Codes não detectados: %', r -> 'resources'; END IF;

    checked := true;
    RAISE EXCEPTION 'ROLLBACK_FIXTURES';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'ROLLBACK_FIXTURES' THEN RAISE; END IF;
  END;
  IF NOT checked THEN RAISE EXCEPTION 'verificações não foram concluídas'; END IF;
  SELECT md5(string_agg(id::text || name || coalesce(slug, '') || updated_at::text, ',' ORDER BY id)) INTO hash_after FROM public.smartops_forms;
  IF hash_before <> hash_after THEN RAISE EXCEPTION 'formulários reais foram alterados pelo teste'; END IF;
  IF EXISTS (SELECT 1 FROM public.smartops_events WHERE id IN (ev1, ev2)) OR EXISTS (SELECT 1 FROM public.lia_attendances WHERE id IN (l1, l2, l3))
     OR EXISTS (SELECT 1 FROM public.deals WHERE id IN (d_before, d_next, d_later, d_two, d_open)) THEN RAISE EXCEPTION 'fixtures não foram desfeitas'; END IF;
END $test$;
