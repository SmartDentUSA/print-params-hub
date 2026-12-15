DROP FUNCTION public.fn_event_complete_structure(uuid);
DROP FUNCTION public.fn_event_log_external(uuid, uuid, text, text, text, text);
DROP FUNCTION public.fn_event_set_resource_state(uuid, text, text, text);
DROP FUNCTION public.fn_event_infrastructure(uuid);

CREATE OR REPLACE FUNCTION public.fn_event_set_resource_state_internal(p_event_id uuid, p_resource text, p_state text, p_note text, p_actor uuid, p_actor_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF p_resource NOT IN ('cadastro','drive','formularios','landing','links','qr_codes','campanhas','palestrantes','programacao','tv','comunidade','brindes','indicadores') THEN
    RAISE EXCEPTION 'Recurso inválido.' USING ERRCODE = '22023';
  END IF;
  IF p_state IS NOT NULL AND p_state NOT IN ('nao_aplicavel','em_validacao','homologado') THEN
    RAISE EXCEPTION 'Situação inválida.' USING ERRCODE = '22023';
  END IF;
  IF p_state = 'homologado' AND p_actor IS NULL THEN
    RAISE EXCEPTION 'A homologação precisa de um responsável identificado.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM smartops_events WHERE id = p_event_id) THEN
    RAISE EXCEPTION 'Evento não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO smartops_event_resource_status(event_id, resource_key, manual_state, note, set_by, set_by_email, set_at)
  VALUES (p_event_id, p_resource, p_state, left(p_note, 500), p_actor, p_actor_email, now())
  ON CONFLICT (event_id, resource_key) DO UPDATE
    SET manual_state = EXCLUDED.manual_state, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_by_email = EXCLUDED.set_by_email, set_at = now();
  INSERT INTO smartops_event_provisioning_log(event_id, resource_key, action, result, detail, executed_by, executed_by_email)
  VALUES (p_event_id, p_resource, 'manual_state', 'ok', coalesce(p_state, 'automático') || coalesce(' — ' || left(p_note, 300), ''), p_actor, p_actor_email);
END $$;

CREATE OR REPLACE FUNCTION public.fn_event_infrastructure_internal(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_ev public.smartops_events; v_set jsonb; v_promo boolean;
  v_purposes text[]; v_present text[]; v_missing text[];
  v_lp_pub int; v_lp_all int; v_links int; v_camp int; v_speakers int; v_invites int; v_sessions int;
  v_rows jsonb := '[]'::jsonb; v_cad_missing text[] := '{}';
  r record;
BEGIN
  SELECT * INTO v_ev FROM smartops_events WHERE id = p_event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Evento não encontrado.' USING ERRCODE = 'P0002'; END IF;
  SELECT coalesce(resource_settings, '{}'::jsonb) INTO v_set FROM smartops_event_planning WHERE event_id = p_event_id;
  v_set := coalesce(v_set, '{}'::jsonb);
  v_promo := coalesce(v_ev.event_type, '') = 'campanha_promocional';

  IF coalesce(btrim(v_ev.name), '') = '' THEN v_cad_missing := v_cad_missing || 'nome'::text; END IF;
  IF v_ev.start_date IS NULL THEN v_cad_missing := v_cad_missing || 'data de início'::text; END IF;
  IF v_ev.end_date IS NULL THEN v_cad_missing := v_cad_missing || 'data de término'::text; END IF;
  IF coalesce(btrim(v_ev.slug), '') = '' THEN v_cad_missing := v_cad_missing || 'endereço público'::text; END IF;

  v_purposes := public.fn_event_applicable_form_purposes(v_ev.event_type, v_set);
  SELECT coalesce(array_agg(DISTINCT form_purpose), '{}') INTO v_present FROM smartops_forms WHERE event_id = p_event_id AND form_purpose = ANY(v_purposes);
  SELECT coalesce(array_agg(p), '{}') INTO v_missing FROM unnest(v_purposes) p WHERE NOT (p = ANY(v_present));

  SELECT count(*) FILTER (WHERE lp.status = 'published'), count(*) INTO v_lp_pub, v_lp_all
  FROM smartops_form_landing_pages lp JOIN smartops_forms f ON f.id::text = lp.form_id::text WHERE f.event_id = p_event_id;
  SELECT count(*) INTO v_links FROM smartops_short_links sl JOIN smartops_forms f ON f.slug = sl.form_slug WHERE f.event_id = p_event_id;
  SELECT (SELECT count(*) FROM campaigns WHERE event_id = p_event_id) + (SELECT count(*) FROM campaign_sessions WHERE event_id = p_event_id)
       + (SELECT count(*) FROM push_campaigns WHERE event_id = p_event_id) INTO v_camp;
  v_speakers := CASE WHEN jsonb_typeof(v_ev.speakers) = 'array' THEN jsonb_array_length(v_ev.speakers) ELSE 0 END;
  SELECT count(*) INTO v_invites FROM kol_event_invites WHERE event_id = p_event_id;
  SELECT coalesce(sum(CASE WHEN jsonb_typeof(s -> 'sessions') = 'array' THEN jsonb_array_length(s -> 'sessions') ELSE 0 END), 0) INTO v_sessions
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_ev.speakers) = 'array' THEN v_ev.speakers ELSE '[]'::jsonb END) s;

  FOR r IN
    SELECT * FROM (VALUES
      (1, 'cadastro', CASE WHEN cardinality(v_cad_missing) = 0 THEN 'configurado' ELSE 'pendente' END,
          CASE WHEN cardinality(v_cad_missing) = 0 THEN 'Endereço: ' || v_ev.slug ELSE 'Falta: ' || array_to_string(v_cad_missing, ', ') END),
      (2, 'drive', CASE WHEN v_ev.drive_folder_id IS NOT NULL THEN 'configurado' ELSE 'pendente' END,
          CASE WHEN v_ev.drive_folder_id IS NOT NULL THEN 'Pasta criada' ELSE 'Pasta ainda não criada' END),
      (3, 'formularios', CASE WHEN cardinality(v_purposes) = 0 THEN 'nao_aplicavel' WHEN cardinality(v_missing) = 0 THEN 'configurado' ELSE 'pendente' END,
          CASE WHEN cardinality(v_purposes) = 0 THEN 'Nenhum formulário aplicável' WHEN cardinality(v_missing) = 0 THEN cardinality(v_purposes) || ' de ' || cardinality(v_purposes) || ' formulários aplicáveis'
               ELSE 'Falta: ' || array_to_string(v_missing, ', ') END),
      (4, 'landing', CASE WHEN v_lp_pub > 0 THEN 'configurado' ELSE 'pendente' END,
          v_lp_pub || ' publicada(s), ' || (v_lp_all - v_lp_pub) || ' em rascunho'),
      (5, 'links', CASE WHEN v_links > 0 THEN 'configurado' ELSE 'pendente' END, v_links || ' link(s) curto(s) dos formulários do evento'),
      (6, 'qr_codes', 'pendente', 'QR por formulário já disponível; identificação por canal prevista na Etapa 2'),
      (7, 'campanhas', CASE WHEN v_camp > 0 THEN 'configurado' ELSE 'pendente' END, v_camp || ' campanha(s) vinculada(s)'),
      (8, 'palestrantes', CASE WHEN v_promo THEN 'nao_aplicavel' WHEN v_speakers > 0 OR v_invites > 0 THEN 'configurado' ELSE 'pendente' END,
          v_speakers || ' palestrante(s), ' || v_invites || ' convite(s)'),
      (9, 'programacao', CASE WHEN v_promo THEN 'nao_aplicavel' WHEN v_sessions > 0 THEN 'configurado' ELSE 'pendente' END, v_sessions || ' sessão(ões) agendada(s)'),
      (10, 'tv', CASE WHEN v_promo THEN 'nao_aplicavel' ELSE 'configurado' END, 'Página existente, preservada: /agenda-tv/' || coalesce(nullif(btrim(v_ev.slug), ''), v_ev.id::text)),
      (11, 'comunidade', CASE WHEN coalesce(v_set ->> 'community', 'false') = 'true' THEN 'pendente' ELSE 'nao_aplicavel' END,
          CASE WHEN coalesce(v_set ->> 'community', 'false') = 'true' THEN 'Ativada; estrutura prevista na Etapa 3' ELSE 'Ativação opcional: desligada' END),
      (12, 'brindes', CASE WHEN coalesce(v_set ->> 'benefits', 'false') = 'true' THEN 'pendente' ELSE 'nao_aplicavel' END,
          CASE WHEN coalesce(v_set ->> 'benefits', 'false') = 'true' THEN 'Ativado; estrutura prevista na Etapa 3' ELSE 'Gestão opcional: desligada' END),
      (13, 'indicadores', 'configurado', 'Indicadores do card do evento ativos; painel consolidado previsto no P1')
    ) AS t(pos, key, detected, detail) ORDER BY pos
  LOOP
    v_rows := v_rows || (
      SELECT jsonb_build_object(
        'key', r.key, 'position', r.pos, 'detected', r.detected, 'detail', r.detail,
        'manual_state', m.manual_state, 'manual_note', m.note, 'manual_by', m.set_by_email, 'manual_at', m.set_at,
        'last_error', e.error,
        'state', CASE
          WHEN m.manual_state = 'nao_aplicavel' OR r.detected = 'nao_aplicavel' THEN 'nao_aplicavel'
          WHEN r.detected = 'pendente' AND e.error IS NOT NULL THEN 'erro'
          WHEN r.detected = 'pendente' THEN 'pendente'
          WHEN m.manual_state IN ('em_validacao', 'homologado') THEN m.manual_state
          ELSE 'configurado' END)
      FROM (SELECT 1) one
      LEFT JOIN smartops_event_resource_status m ON m.event_id = p_event_id AND m.resource_key = r.key
      LEFT JOIN LATERAL (
        SELECT CASE WHEN l.result = 'error' THEN coalesce(l.error, 'Erro') END AS error
        FROM smartops_event_provisioning_log l
        WHERE l.event_id = p_event_id AND l.resource_key = r.key AND l.action = 'provision'
        ORDER BY l.created_at DESC LIMIT 1
      ) e ON true
    );
  END LOOP;

  RETURN jsonb_build_object(
    'event', jsonb_build_object('id', v_ev.id, 'name', v_ev.name, 'slug', v_ev.slug, 'event_type', v_ev.event_type,
      'start_date', v_ev.start_date, 'end_date', v_ev.end_date, 'drive_folder_url', v_ev.drive_folder_url),
    'applicable_forms', to_jsonb(v_purposes),
    'resources', v_rows);
END $$;

REVOKE ALL ON FUNCTION public.fn_event_set_resource_state_internal(uuid, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_set_resource_state_internal(uuid, text, text, text, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.fn_event_infrastructure_internal(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_infrastructure_internal(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.fn_event_unique_slug(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_unique_slug(text, uuid) TO service_role;

DROP POLICY "Admins read event slug aliases" ON public.smartops_event_slug_aliases;
CREATE POLICY "Admins read event slug aliases" ON public.smartops_event_slug_aliases
  FOR SELECT TO authenticated USING (public.has_role((select auth.uid()), 'admin'));
DROP POLICY "Admins read event planning" ON public.smartops_event_planning;
DROP POLICY "Admins insert event planning" ON public.smartops_event_planning;
DROP POLICY "Admins update event planning" ON public.smartops_event_planning;
CREATE POLICY "Admins read event planning" ON public.smartops_event_planning
  FOR SELECT TO authenticated USING (public.has_role((select auth.uid()), 'admin'));
CREATE POLICY "Admins insert event planning" ON public.smartops_event_planning
  FOR INSERT TO authenticated WITH CHECK (public.has_role((select auth.uid()), 'admin'));
CREATE POLICY "Admins update event planning" ON public.smartops_event_planning
  FOR UPDATE TO authenticated USING (public.has_role((select auth.uid()), 'admin')) WITH CHECK (public.has_role((select auth.uid()), 'admin'));
DROP POLICY "Admins read event phases" ON public.smartops_event_phases;
DROP POLICY "Admins update event phases" ON public.smartops_event_phases;
CREATE POLICY "Admins read event phases" ON public.smartops_event_phases
  FOR SELECT TO authenticated USING (public.has_role((select auth.uid()), 'admin'));
CREATE POLICY "Admins update event phases" ON public.smartops_event_phases
  FOR UPDATE TO authenticated USING (public.has_role((select auth.uid()), 'admin')) WITH CHECK (public.has_role((select auth.uid()), 'admin'));
DROP POLICY "Admins read event phase history" ON public.smartops_event_phase_history;
CREATE POLICY "Admins read event phase history" ON public.smartops_event_phase_history
  FOR SELECT TO authenticated USING (public.has_role((select auth.uid()), 'admin'));
DROP POLICY "Admins read event resource status" ON public.smartops_event_resource_status;
CREATE POLICY "Admins read event resource status" ON public.smartops_event_resource_status
  FOR SELECT TO authenticated USING (public.has_role((select auth.uid()), 'admin'));
DROP POLICY "Admins read event provisioning log" ON public.smartops_event_provisioning_log;
CREATE POLICY "Admins read event provisioning log" ON public.smartops_event_provisioning_log
  FOR SELECT TO authenticated USING (public.has_role((select auth.uid()), 'admin'));