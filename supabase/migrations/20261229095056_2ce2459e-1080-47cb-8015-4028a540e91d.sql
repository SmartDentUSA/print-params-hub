-- 1) Equipe interna -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_is_team_member()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  /* Só fontes que o usuário não consegue editar: e-mail/telefone do login e app_metadata.
     user_metadata (team_member_id, phone) é gravável pelo próprio usuário e não concede acesso.
     E-mail (e telefone derivado do e-mail) só valem com cadastro confirmado. */
  WITH jwt AS (
    SELECT
      lower(coalesce(auth.jwt() ->> 'email', '')) AS jwt_email,
      lower(coalesce(auth.jwt() -> 'user_metadata' ->> 'tipo', '')) AS jwt_tipo,
      nullif(auth.jwt() -> 'app_metadata' ->> 'team_member_id', '') AS jwt_tm,
      regexp_replace(coalesce(nullif(auth.jwt() ->> 'phone', ''), nullif(auth.jwt() -> 'app_metadata' ->> 'phone', ''), ''), '\D', '', 'g') AS jwt_phone,
      CASE WHEN lower(coalesce(auth.jwt() ->> 'email','')) LIKE '%@phone.smartdent.local'
           THEN regexp_replace(split_part(auth.jwt() ->> 'email', '@', 1), '\D', '', 'g') ELSE '' END AS mail_phone,
      EXISTS (SELECT 1 FROM auth.users au WHERE au.id = (SELECT auth.uid()) AND au.email_confirmed_at IS NOT NULL) AS confirmed
  ), norm AS (
    SELECT jwt_email, jwt_tipo, jwt_tm, confirmed,
           CASE WHEN length(jwt_phone) >= 8 THEN right(jwt_phone, 8)
                WHEN confirmed AND length(mail_phone) >= 8 THEN right(mail_phone, 8)
                ELSE '' END AS phone_tail
    FROM jwt
  )
  SELECT (SELECT auth.uid()) IS NOT NULL
     AND EXISTS (
    SELECT 1 FROM public.team_members tm, norm n
    WHERE tm.ativo IS TRUE
      AND (
        (n.jwt_tm IS NOT NULL AND tm.id::text = n.jwt_tm)
        OR (n.phone_tail <> '' AND (
            regexp_replace(coalesce(tm.whatsapp_number,''), '\D', '', 'g') LIKE '%' || n.phone_tail
            OR regexp_replace(coalesce(tm.evolution_phone,''), '\D', '', 'g') LIKE '%' || n.phone_tail
            OR regexp_replace(coalesce(tm.notification_phone,''), '\D', '', 'g') LIKE '%' || n.phone_tail))
        OR (n.confirmed AND n.jwt_email <> '' AND n.jwt_tipo <> 'cliente'
            AND n.jwt_email NOT LIKE '%@phone.smartdent.local'
            AND lower(coalesce(tm.email,'')) = n.jwt_email)
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_manage_training_media(_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with u as (
    select
      lower(coalesce(au.email, '')) as email,
      lower(coalesce(au.raw_user_meta_data ->> 'tipo','')) as tipo,
      (au.email_confirmed_at is not null) as confirmed,
      (
        select case when length(d) >= 8 then right(d, 8) else '' end
        from (
          select regexp_replace(
            coalesce(
              nullif(au.phone,''),
              case when au.email_confirmed_at is not null and lower(coalesce(au.email,'')) like '%@phone.smartdent.local'
                   then nullif(split_part(au.email, '@', 1), '') end,
              ''
            ), '\D', '', 'g') as d
        ) x
      ) as phone_tail
    from auth.users au
    where au.id = _user_id
  )
  select
    _user_id is not null
    and _user_id = (select auth.uid())
    and (
      exists (select 1 from public.user_roles ur where ur.user_id = _user_id and ur.role = 'admin'::public.app_role)
      or exists (
        select 1
        from public.team_members tm, u
        where tm.ativo is true
          and (
            (u.phone_tail <> '' and (
                regexp_replace(coalesce(tm.whatsapp_number,''), '\D', '', 'g') like '%' || u.phone_tail
                or regexp_replace(coalesce(tm.evolution_phone,''), '\D', '', 'g') like '%' || u.phone_tail
                or regexp_replace(coalesce(tm.notification_phone,''), '\D', '', 'g') like '%' || u.phone_tail))
            or (u.confirmed and u.email <> '' and u.tipo <> 'cliente'
                and u.email not like '%@phone.smartdent.local'
                and lower(coalesce(tm.email,'')) = u.email)
          )
      )
    );
$function$;

CREATE OR REPLACE FUNCTION public.fn_is_internal_staff()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT (SELECT auth.uid()) IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid())
            AND ur.role::text IN ('admin','author','support_agent'))
    OR public.fn_is_team_member()
  );
$function$;
REVOKE EXECUTE ON FUNCTION public.fn_is_internal_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_is_internal_staff() TO authenticated, service_role;

-- 2) Regras "sempre sim" passam a exigir equipe interna --------------------------
DO $$
DECLARE p record; s text := '(SELECT public.fn_is_internal_staff())';
BEGIN
  FOR p IN
    SELECT tablename, policyname, cmd, qual, with_check FROM pg_policies
    WHERE schemaname = 'public'
      AND NOT (roles = ARRAY['service_role']::name[])
      AND (qual = 'true' OR with_check = 'true')
      AND tablename = ANY (ARRAY['agent_embeddings','attendance_channel_events','campaign_links','campaign_sessions','campaigns','catalog_kit_components','catalog_product_variations','commercial_faqs','dealer_price_list_snapshots','email_audiences','email_flow_enrollments','email_flow_events','email_flows','email_sequence_dispatches','email_sequence_steps','email_sequences','enrichment_safety_queue','event_raffle_draws','event_raffle_entries','event_raffles','event_store','google_reviews','graph_link_skips','graph_maintenance_runs','intelligence_score_config','kol_commission_template_items','kol_commission_templates','lead_origin_classification','ltv_reactivation_rules','ltv_reactivation_runs','meta_form_mappings','omie_vendedores','operational_flow_shadow_log','operational_flow_versions','operational_flows','operational_settings','painel_comercial_cache','parameter_views','platform_support_config','post_group_instance_config','products_catalog','professional_portal_tokens','promotional_coupons','promotional_tables','rayshape_manual_owners','seller_briefing_config','sentinela_config','sentinela_insights','sentinela_instances','smartops_automation_runs','smartops_automations','smartops_nps_demo_overrides','smartops_nps_responses','smartops_turma_days','smartops_turma_waitlist','social_zernio_accounts','stripe_payment_units','success_stories','system_integration_checks','system_integration_registry','training_factory_assets','training_factory_runs','trigger_automations','wa_contact_sync_queue','wa_provider_session_health','wa_send_log','wa_verify_queue'])
  LOOP
    IF p.cmd = 'INSERT' THEN
      EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)', p.policyname, p.tablename, s);
    ELSIF p.cmd IN ('SELECT','DELETE') THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', p.policyname, p.tablename, s);
    ELSE
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s) WITH CHECK (%s)', p.policyname, p.tablename, s, s);
    END IF;
    EXECUTE format('ALTER POLICY %I ON public.%I TO authenticated', p.policyname, p.tablename);
  END LOOP;
END $$;

ALTER POLICY knowledge_contents_select_authenticated ON public.knowledge_contents
  TO authenticated USING ((SELECT public.fn_is_internal_staff()));

-- Leituras públicas que só valiam para visitante sem login: valem também para quem está logado
ALTER POLICY "anon_read_public_days" ON public.smartops_turma_days TO anon, authenticated;
ALTER POLICY "Publico le sorteio ativo" ON public.event_raffles TO anon, authenticated;
ALTER POLICY "Publico le resultado liberado" ON public.event_raffle_draws TO anon, authenticated;

-- 3) Tabelas sem proteção --------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ddd_referencia','boas_vindas_locks','campaign_produto_map','copa_comentarios','campaign_content_posts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "staff_read" ON public.%I', t);
    EXECUTE format('CREATE POLICY "staff_read" ON public.%I FOR SELECT TO authenticated USING ((SELECT public.fn_is_internal_staff()))', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
  END LOOP;
END $$;

-- 4) Arquivos --------------------------------------------------------------------
ALTER POLICY "Authenticated update distributor logos" ON storage.objects
  USING (bucket_id = 'distributor-logos' AND (SELECT public.fn_is_internal_staff()));
ALTER POLICY "Authenticated delete distributor logos" ON storage.objects
  USING (bucket_id = 'distributor-logos' AND (SELECT public.fn_is_internal_staff()));
ALTER POLICY "wa-media authenticated update" ON storage.objects
  USING (bucket_id = 'wa-media' AND (SELECT public.fn_is_internal_staff()));
ALTER POLICY "wa-media authenticated delete" ON storage.objects
  USING (bucket_id = 'wa-media' AND (SELECT public.fn_is_internal_staff()));
ALTER POLICY "Authenticated atualiza datasheets" ON storage.objects
  USING (bucket_id = 'product-datasheets' AND (SELECT public.fn_is_internal_staff()));
ALTER POLICY "Authenticated deleta datasheets" ON storage.objects
  USING (bucket_id = 'product-datasheets' AND (SELECT public.fn_is_internal_staff()));
ALTER POLICY "landing-page-media auth update" ON storage.objects
  USING (bucket_id = 'landing-page-media' AND (SELECT public.fn_is_internal_staff()))
  WITH CHECK (bucket_id = 'landing-page-media' AND (SELECT public.fn_is_internal_staff()));
ALTER POLICY "landing-page-media auth delete" ON storage.objects
  USING (bucket_id = 'landing-page-media' AND (SELECT public.fn_is_internal_staff()));
ALTER POLICY "landing-page-media public read" ON storage.objects
  TO authenticated USING (bucket_id = 'landing-page-media' AND (SELECT public.fn_is_internal_staff()));

-- 5) Consultas privilegiadas -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_audience_count(_def jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '25s'
AS $function$
DECLARE w text; total bigint; with_email bigint; with_phone bigint;
BEGIN
  IF NOT (coalesce(auth.role(),'') = 'service_role' OR public.fn_is_internal_staff()) THEN RAISE EXCEPTION 'not allowed'; END IF;
  w := public.fn_audience_where(_def);
  IF coalesce(_def->>'source','leads') = 'distributors' THEN
    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE coalesce(nullif(d.owner_email,''''), d.buyer_email) IS NOT NULL), count(*) FILTER (WHERE d.owner_whatsapp IS NOT NULL) FROM distributors d WHERE %s', w) INTO total, with_email, with_phone;
  ELSE
    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE l.email IS NOT NULL AND l.email <> '''' AND coalesce(l.email_bounced,false) = false), count(*) FILTER (WHERE l.telefone_normalized IS NOT NULL) FROM lia_attendances l WHERE l.merged_into IS NULL AND %s', w) INTO total, with_email, with_phone;
  END IF;
  RETURN jsonb_build_object('total', total, 'with_email', with_email, 'with_phone', with_phone);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_audience_resolve(_def jsonb, _limit integer DEFAULT 20, _offset integer DEFAULT 0)
 RETURNS TABLE(contact_type text, contact_id uuid, nome text, email text, phone text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '25s'
AS $function$
DECLARE w text;
BEGIN
  IF NOT (coalesce(auth.role(),'') = 'service_role' OR public.fn_is_internal_staff()) THEN RAISE EXCEPTION 'not allowed'; END IF;
  w := public.fn_audience_where(_def);
  IF coalesce(_def->>'source','leads') = 'distributors' THEN
    RETURN QUERY EXECUTE format('SELECT ''distributor''::text, d.id, coalesce(d.nome_fantasia, d.razao_social, d.owner_name), coalesce(nullif(d.owner_email,''''), d.buyer_email), nullif(regexp_replace(coalesce(d.owner_whatsapp_ddi,'''') || coalesce(d.owner_whatsapp,''''), ''\D'', '''', ''g''), '''') FROM distributors d WHERE %s ORDER BY d.created_at DESC LIMIT %s OFFSET %s', w, greatest(_limit,0), greatest(_offset,0));
  ELSE
    RETURN QUERY EXECUTE format('SELECT ''lead''::text, l.id, l.nome, l.email, l.telefone_normalized FROM lia_attendances l WHERE l.merged_into IS NULL AND %s ORDER BY l.created_at DESC LIMIT %s OFFSET %s', w, greatest(_limit,0), greatest(_offset,0));
  END IF;
END $function$;

REVOKE EXECUTE ON FUNCTION public.fn_audience_count(jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.fn_audience_resolve(jsonb, integer, integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.fn_audience_where(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_audience_count(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_audience_resolve(jsonb, integer, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_audience_where(jsonb) TO service_role;

REVOKE EXECUTE ON FUNCTION public.apply_variation_specs(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_variation_specs(uuid, jsonb) TO service_role;

-- Convites de clientes e receita por campanha: mesma consulta, só para a equipe
ALTER FUNCTION public.fn_client_access_invites() RENAME TO fn_client_access_invites_unsafe;
ALTER FUNCTION public.fn_campaign_revenue_detail(text, date, date) RENAME TO fn_campaign_revenue_detail_unsafe;
REVOKE EXECUTE ON FUNCTION public.fn_client_access_invites_unsafe() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fn_campaign_revenue_detail_unsafe(text, date, date) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.fn_client_access_invites()
 RETURNS TABLE(destino text, nome text, lead_id uuid, canal text, sent_at timestamp with time zone, status text, confirmed_at timestamp with time zone, last_seen_at timestamp with time zone, online boolean)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (coalesce(auth.role(),'') = 'service_role' OR public.is_admin((SELECT auth.uid()))) THEN RAISE EXCEPTION 'not allowed'; END IF;
  RETURN QUERY SELECT * FROM public.fn_client_access_invites_unsafe();
END $function$;

CREATE FUNCTION public.fn_campaign_revenue_detail(p_campaign_id text, p_from date, p_to date)
 RETURNS TABLE(lead_id uuid, lead_name text, deal_id uuid, piperun_deal_id text, deal_title text, pipeline_name text, deal_value numeric, converted_at timestamp with time zone, closed_at timestamp with time zone, vendas_at timestamp with time zone, cs_at timestamp with time zone, lead_time_days numeric, campaign_product text, purchased_products text[], cross_sell boolean)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (coalesce(auth.role(),'') = 'service_role' OR public.fn_is_internal_staff()) THEN RAISE EXCEPTION 'not allowed'; END IF;
  RETURN QUERY SELECT * FROM public.fn_campaign_revenue_detail_unsafe(p_campaign_id, p_from, p_to);
END $function$;

REVOKE EXECUTE ON FUNCTION public.fn_client_access_invites() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.fn_campaign_revenue_detail(text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_client_access_invites() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_campaign_revenue_detail(text, date, date) TO authenticated, service_role;