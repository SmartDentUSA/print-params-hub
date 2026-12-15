DO $mig$
DECLARE r record;
  keep constant text[] := ARRAY['fn_increment_course_view','fn_kol_form_coupons','fn_public_event_combos','fn_public_event_consultants','fn_public_raffle',
    'fn_link_page_views_to_lead','fn_public_course_professionals','fn_submit_course_rating','increment_listing_view','kb_catalog_resin_colors','merge_tags_crm',
    'fn_agenda_drive_folders','fn_search_testimonial_client','fn_is_team_member','get_user_role','has_panel_access','has_role','is_admin','is_author',
    'get_brand_distribution','increment_faq_views','increment_wa_click','fn_is_cliente','fn_smartops_parse_timestamp','fn_can_manage_event_media'];
  system_only constant text[] := ARRAY['vault_update_secret','fn_test_vault_access','fn_test_net_post'];
  keep_views constant text[] := ARRAY['v_turmas_com_vagas'];
BEGIN
  -- Funções SECURITY DEFINER executáveis por visitantes
  FOR r IN
    SELECT p.oid::regprocedure AS sig, p.proname, has_function_privilege('authenticated', p.oid, 'execute') AS auth
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef AND p.prokind = 'f'
      AND pg_get_function_result(p.oid) !~* 'trigger'
      AND has_function_privilege('anon', p.oid, 'execute')
      AND NOT (p.proname = ANY(keep))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
    IF r.proname = ANY(system_only) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig);
    ELSIF r.auth THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig);
    END IF;
  END LOOP;

  -- Visões que rodam com permissão do dono e a visão materializada
  FOR r IN
    SELECT c.oid::regclass AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('v','m') AND has_table_privilege('anon', c.oid, 'select')
      AND NOT (c.relname = ANY(keep_views))
      AND (c.relkind = 'm' OR NOT coalesce((SELECT bool_or(o LIKE 'security_invoker=%' AND o NOT LIKE '%false' AND o NOT LIKE '%off') FROM unnest(c.reloptions) o), false))
  LOOP
    EXECUTE format('REVOKE ALL ON %s FROM anon', r.rel);
  END LOOP;

  -- Tabelas sem regra de acesso por linha
  FOR r IN
    SELECT c.oid::regclass AS rel, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
  LOOP
    IF r.relname = 'ddd_referencia' THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON %s FROM anon', r.rel);
    ELSE
      EXECUTE format('REVOKE ALL ON %s FROM anon', r.rel);
      IF r.relname LIKE '\_bkp\_%' OR r.relname = 'landing_html_backup' THEN
        EXECUTE format('REVOKE ALL ON %s FROM authenticated', r.rel);
      END IF;
    END IF;
  END LOOP;
END $mig$;