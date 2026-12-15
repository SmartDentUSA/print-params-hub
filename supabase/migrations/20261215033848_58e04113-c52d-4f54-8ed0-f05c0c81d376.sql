-- ============ utilitários ============
CREATE OR REPLACE FUNCTION public.fn_try_uuid(p text) RETURNS uuid
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p::uuid END
$$;

CREATE OR REPLACE FUNCTION public.fn_tracking_slug(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT NULLIF(left(trim(both '-' from regexp_replace(lower(translate(coalesce(p, ''),
    'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñºª',
    'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnoa')), '[^a-z0-9]+', '-', 'g')), 60), '')
$$;

-- ============ links e QR Codes rastreáveis ============
CREATE TABLE public.event_tracked_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  form_id uuid NOT NULL REFERENCES public.smartops_forms(id) ON DELETE CASCADE,
  campaign_id uuid REFERENCES public.campaigns(id) ON DELETE SET NULL,
  campaign_label text,
  channel text NOT NULL CHECK (channel IN ('grupos_whatsapp','whatsapp_individual','instagram','facebook','linkedin','email','site','ecommerce','midia_paga','palestrante','kol','distribuidor','vendedor','impresso','bancada','testeira_led','outro')),
  kind text NOT NULL CHECK (kind IN ('link','qr')),
  target text NOT NULL DEFAULT 'form' CHECK (target IN ('form','landing_page')),
  label text NOT NULL DEFAULT '',
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9]{8}$'),
  utm_source text NOT NULL,
  utm_medium text NOT NULL,
  utm_campaign text NOT NULL,
  utm_content text NOT NULL,
  utm_term text,
  click_count integer NOT NULL DEFAULT 0,
  last_clicked_at timestamptz,
  archived_at timestamptz,
  created_by uuid,
  created_by_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.event_tracked_links TO service_role;
ALTER TABLE public.event_tracked_links ENABLE ROW LEVEL SECURITY;
CREATE UNIQUE INDEX event_tracked_links_identity_uidx ON public.event_tracked_links
  (event_id, form_id, channel, kind, target, lower(label),
   COALESCE(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(COALESCE(campaign_label, '')));
CREATE INDEX event_tracked_links_form_idx ON public.event_tracked_links (form_id);
CREATE INDEX event_tracked_links_campaign_idx ON public.event_tracked_links (campaign_id);

CREATE TABLE public.event_link_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES public.event_tracked_links(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  clicked_at timestamptz NOT NULL DEFAULT now(),
  session_hash text,
  device text,
  browser text,
  referrer text
);
GRANT ALL ON public.event_link_clicks TO service_role;
ALTER TABLE public.event_link_clicks ENABLE ROW LEVEL SECURITY;
CREATE INDEX event_link_clicks_link_idx ON public.event_link_clicks (link_id, clicked_at DESC);
CREATE INDEX event_link_clicks_event_idx ON public.event_link_clicks (event_id);

-- ============ versões dos formulários ============
CREATE TABLE public.smartops_form_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_id uuid NOT NULL REFERENCES public.smartops_forms(id) ON DELETE CASCADE,
  version integer NOT NULL,
  fingerprint text NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (form_id, version),
  UNIQUE (form_id, fingerprint)
);
GRANT ALL ON public.smartops_form_versions TO service_role;
ALTER TABLE public.smartops_form_versions ENABLE ROW LEVEL SECURITY;

-- ============ histórico de interações dos eventos ============
CREATE TABLE public.event_touchpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.lia_attendances(id) ON DELETE CASCADE,
  touch_type text NOT NULL DEFAULT 'form_submission' CHECK (touch_type IN ('form_submission')),
  form_id uuid REFERENCES public.smartops_forms(id) ON DELETE SET NULL,
  form_name text,
  form_version integer,
  form_version_id uuid REFERENCES public.smartops_form_versions(id) ON DELETE SET NULL,
  link_id uuid REFERENCES public.event_tracked_links(id) ON DELETE SET NULL,
  link_code text,
  link_kind text,
  channel text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  submission_key text NOT NULL UNIQUE,
  activity_id uuid,
  source text,
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.event_touchpoints TO service_role;
ALTER TABLE public.event_touchpoints ENABLE ROW LEVEL SECURITY;
CREATE INDEX event_touchpoints_event_idx ON public.event_touchpoints (event_id, occurred_at);
CREATE INDEX event_touchpoints_lead_idx ON public.event_touchpoints (lead_id);
CREATE INDEX event_touchpoints_link_idx ON public.event_touchpoints (link_id);
CREATE INDEX event_touchpoints_form_idx ON public.event_touchpoints (form_id);
CREATE INDEX event_touchpoints_version_idx ON public.event_touchpoints (form_version_id);

-- ============ versão atual do formulário (registra quando a estrutura muda) ============
CREATE OR REPLACE FUNCTION public.fn_form_version_current(p_form_id uuid)
RETURNS TABLE(version_id uuid, version integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_struct jsonb; v_fp text; v_name text; v_slug text; v_id uuid; v_n integer;
BEGIN
  SELECT jsonb_build_object(
      'form_purpose', f.form_purpose,
      'capture_buttons', CASE WHEN f.capture_buttons_enabled THEN f.capture_buttons END,
      'capture_buttons_question', CASE WHEN f.capture_buttons_enabled THEN f.capture_buttons_question END,
      'event_categories', f.event_categories,
      'event_product_buttons', f.event_product_buttons,
      'fields', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', ff.id, 'label', ff.label, 'field_type', ff.field_type, 'db_column', ff.db_column,
          'custom_field_name', ff.custom_field_name, 'options', ff.options, 'required', ff.required,
          'order_index', ff.order_index, 'conditions', ff.conditions,
          'show_when_especialidade', to_jsonb(ff.show_when_especialidade),
          'placeholder', ff.placeholder, 'help_text', ff.help_text) ORDER BY ff.order_index, ff.id)
        FROM smartops_form_fields ff WHERE ff.form_id = f.id), '[]'::jsonb)),
    f.name, f.slug
  INTO v_struct, v_name, v_slug FROM smartops_forms f WHERE f.id = p_form_id;
  IF v_struct IS NULL THEN RETURN; END IF;
  v_fp := md5(v_struct::text);
  PERFORM pg_advisory_xact_lock(hashtext('smartops_form_versions:' || p_form_id::text));
  SELECT fv.id, fv.version INTO v_id, v_n FROM smartops_form_versions fv WHERE fv.form_id = p_form_id AND fv.fingerprint = v_fp;
  IF NOT FOUND THEN
    SELECT COALESCE(max(fv.version), 0) + 1 INTO v_n FROM smartops_form_versions fv WHERE fv.form_id = p_form_id;
    INSERT INTO smartops_form_versions (form_id, version, fingerprint, snapshot)
    VALUES (p_form_id, v_n, v_fp, v_struct || jsonb_build_object('form_name', v_name, 'slug', v_slug))
    RETURNING id INTO v_id;
  END IF;
  version_id := v_id; version := v_n; RETURN NEXT;
END $$;

-- ============ criação idempotente de links e QR Codes ============
CREATE OR REPLACE FUNCTION public.fn_event_create_tracked_links_internal(
  p_event_id uuid, p_form_id uuid, p_channel text, p_label text, p_campaign_id uuid, p_campaign_label text,
  p_target text, p_kinds text[], p_actor uuid, p_actor_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ev smartops_events; v_form smartops_forms; v_row event_tracked_links;
  v_label text := left(btrim(coalesce(p_label, '')), 80);
  v_camp_label text := NULLIF(left(btrim(coalesce(p_campaign_label, '')), 80), '');
  v_target text := coalesce(NULLIF(btrim(p_target), ''), 'form');
  v_zero constant uuid := '00000000-0000-0000-0000-000000000000';
  v_abc constant text := 'abcdefghijkmnopqrstuvwxyz23456789';
  v_kinds text[]; v_kind text; v_code text; v_src text; v_evslug text; v_campaign text; v_result text;
  v_out jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO v_ev FROM smartops_events WHERE id = p_event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Evento não encontrado.' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_form FROM smartops_forms WHERE id = p_form_id AND event_id = p_event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'O formulário não pertence a este evento.'; END IF;
  IF p_channel IS NULL OR p_channel NOT IN ('grupos_whatsapp','whatsapp_individual','instagram','facebook','linkedin','email','site','ecommerce','midia_paga','palestrante','kol','distribuidor','vendedor','impresso','bancada','testeira_led','outro') THEN
    RAISE EXCEPTION 'Canal inválido.'; END IF;
  IF p_channel = 'outro' AND v_label = '' THEN RAISE EXCEPTION 'Informe o nome do canal personalizado.'; END IF;
  IF v_target NOT IN ('form', 'landing_page') THEN RAISE EXCEPTION 'Destino inválido.'; END IF;
  IF v_target = 'landing_page' AND NOT EXISTS (
      SELECT 1 FROM smartops_form_landing_pages lp WHERE lp.form_id::text = v_form.id::text AND lp.status = 'published') THEN
    RAISE EXCEPTION 'Este formulário não tem página publicada.'; END IF;
  IF p_campaign_id IS NOT NULL THEN
    SELECT COALESCE(v_camp_label, NULLIF(btrim(c.nome), '')) INTO v_camp_label FROM campaigns c WHERE c.id = p_campaign_id AND c.event_id = p_event_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'A campanha não pertence a este evento.'; END IF;
  END IF;
  SELECT array_agg(DISTINCT k) INTO v_kinds FROM unnest(coalesce(p_kinds, '{}'::text[])) k;
  IF v_kinds IS NULL OR EXISTS (SELECT 1 FROM unnest(v_kinds) k WHERE k NOT IN ('link', 'qr')) THEN
    RAISE EXCEPTION 'Escolha link, QR Code ou os dois.'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('event_tracked_links:' || p_event_id::text));
  v_src := CASE p_channel WHEN 'grupos_whatsapp' THEN 'grupos' WHEN 'whatsapp_individual' THEN 'whatsapp'
             WHEN 'outro' THEN coalesce(fn_tracking_slug(v_label), 'outro') ELSE p_channel END;
  v_evslug := coalesce(fn_tracking_slug(v_ev.short_name), fn_tracking_slug(v_ev.slug), fn_tracking_slug(v_ev.name), 'evento');
  v_campaign := v_evslug || coalesce('_' || fn_tracking_slug(v_camp_label), '');

  FOREACH v_kind IN ARRAY v_kinds LOOP
    SELECT * INTO v_row FROM event_tracked_links l
     WHERE l.event_id = p_event_id AND l.form_id = p_form_id AND l.channel = p_channel AND l.kind = v_kind AND l.target = v_target
       AND lower(l.label) = lower(v_label) AND COALESCE(l.campaign_id, v_zero) = COALESCE(p_campaign_id, v_zero)
       AND lower(COALESCE(l.campaign_label, '')) = lower(COALESCE(v_camp_label, ''));
    IF FOUND THEN
      v_result := 'existing';
      IF v_row.archived_at IS NOT NULL THEN
        UPDATE event_tracked_links SET archived_at = NULL, updated_at = now() WHERE id = v_row.id RETURNING * INTO v_row;
        v_result := 'restored';
      END IF;
    ELSE
      LOOP
        SELECT string_agg(substr(v_abc, 1 + floor(random() * length(v_abc))::int, 1), '') INTO v_code FROM generate_series(1, 8);
        EXIT WHEN NOT EXISTS (SELECT 1 FROM event_tracked_links WHERE code = v_code)
              AND NOT EXISTS (SELECT 1 FROM smartops_short_links WHERE short_code = v_code);
      END LOOP;
      INSERT INTO event_tracked_links (event_id, form_id, campaign_id, campaign_label, channel, kind, target, label, code,
          utm_source, utm_medium, utm_campaign, utm_content, created_by, created_by_email)
      VALUES (p_event_id, p_form_id, p_campaign_id, v_camp_label, p_channel, v_kind, v_target, v_label, v_code,
          v_src, v_kind, v_campaign, concat_ws('-', coalesce(fn_tracking_slug(v_label), fn_tracking_slug(v_form.form_purpose)), v_kind, v_code),
          p_actor, p_actor_email)
      RETURNING * INTO v_row;
      v_result := 'created';
    END IF;
    v_out := v_out || jsonb_build_object('kind', v_kind, 'id', v_row.id, 'code', v_row.code, 'result', v_result);
  END LOOP;
  RETURN jsonb_build_object('results', v_out);
END $$;

CREATE OR REPLACE FUNCTION public.fn_event_archive_tracked_link_internal(p_link_id uuid, p_archived boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE event_tracked_links SET archived_at = CASE WHEN p_archived THEN coalesce(archived_at, now()) END, updated_at = now() WHERE id = p_link_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link não encontrado.' USING ERRCODE = 'P0002'; END IF;
END $$;

-- ============ acesso por link ou QR Code ============
CREATE OR REPLACE FUNCTION public.fn_event_tracked_link_click_internal(
  p_code text, p_session_hash text, p_device text, p_browser text, p_referrer text, p_count boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v record;
BEGIN
  SELECT l.id, l.event_id, l.form_id, l.target, l.kind, l.channel, l.code,
         l.utm_source, l.utm_medium, l.utm_campaign, l.utm_content, l.utm_term, f.slug AS form_slug
    INTO v FROM event_tracked_links l JOIN smartops_forms f ON f.id = l.form_id WHERE l.code = lower(btrim(p_code));
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF coalesce(p_count, true) THEN
    UPDATE event_tracked_links SET click_count = click_count + 1, last_clicked_at = now() WHERE id = v.id;
    INSERT INTO event_link_clicks (link_id, event_id, session_hash, device, browser, referrer)
    VALUES (v.id, v.event_id, left(p_session_hash, 64), left(p_device, 20), left(p_browser, 20), left(p_referrer, 500));
  END IF;
  RETURN to_jsonb(v);
END $$;

-- ============ registro da interação (uma por envio; repetição é ignorada) ============
CREATE OR REPLACE FUNCTION public.fn_event_record_touchpoint_internal(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_form_id uuid := fn_try_uuid(p ->> 'form_id');
  v_lead uuid := fn_try_uuid(p ->> 'lead_id');
  v_key text := NULLIF(btrim(p ->> 'submission_key'), '');
  v_form record; v_link event_tracked_links; v_event uuid; v_vid uuid; v_vn integer; v_tp uuid; v_dup boolean := false;
  v_when timestamptz := coalesce((p ->> 'occurred_at')::timestamptz, now());
BEGIN
  IF v_form_id IS NOT NULL THEN
    SELECT f.id, f.name, f.event_id, f.promotional_table_id INTO v_form FROM smartops_forms f WHERE f.id = v_form_id;
  END IF;
  IF v_form.id IS NULL AND NULLIF(btrim(p ->> 'form_name'), '') IS NOT NULL THEN
    SELECT f.id, f.name, f.event_id, f.promotional_table_id INTO v_form FROM smartops_forms f
     WHERE regexp_replace(btrim(f.name), '^#\s*-\s*', '') = regexp_replace(btrim(p ->> 'form_name'), '^#\s*-\s*', '')
     ORDER BY f.created_at LIMIT 1;
  END IF;
  IF NULLIF(btrim(p ->> 'link_code'), '') IS NOT NULL THEN
    SELECT * INTO v_link FROM event_tracked_links WHERE code = lower(btrim(p ->> 'link_code'));
  END IF;
  SELECT e.id INTO v_event FROM smartops_events e WHERE e.id = fn_try_uuid(p ->> 'event_id');
  v_event := coalesce(v_event, v_form.event_id,
    (SELECT pt.event_id FROM promotional_tables pt WHERE pt.id = v_form.promotional_table_id), v_link.event_id);
  IF v_form.id IS NOT NULL THEN
    SELECT fv.version_id, fv.version INTO v_vid, v_vn FROM fn_form_version_current(v_form.id) fv;
  END IF;
  IF v_event IS NOT NULL AND v_lead IS NOT NULL AND v_key IS NOT NULL
     AND EXISTS (SELECT 1 FROM lia_attendances WHERE id = v_lead) THEN
    INSERT INTO event_touchpoints (event_id, lead_id, form_id, form_name, form_version, form_version_id,
        link_id, link_code, link_kind, channel, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
        submission_key, source, occurred_at)
    VALUES (v_event, v_lead, v_form.id, coalesce(NULLIF(btrim(p ->> 'form_name'), ''), v_form.name), v_vn, v_vid,
        v_link.id, v_link.code, v_link.kind, v_link.channel,
        left(coalesce(NULLIF(p ->> 'utm_source', ''), v_link.utm_source), 200), left(coalesce(NULLIF(p ->> 'utm_medium', ''), v_link.utm_medium), 200),
        left(coalesce(NULLIF(p ->> 'utm_campaign', ''), v_link.utm_campaign), 200), left(coalesce(NULLIF(p ->> 'utm_content', ''), v_link.utm_content), 200),
        left(coalesce(NULLIF(p ->> 'utm_term', ''), v_link.utm_term), 200),
        left(v_key, 300), left(p ->> 'source', 80), v_when)
    ON CONFLICT (submission_key) DO NOTHING RETURNING id INTO v_tp;
    IF v_tp IS NULL THEN
      v_dup := true;
      SELECT id INTO v_tp FROM event_touchpoints WHERE submission_key = left(v_key, 300);
    END IF;
  END IF;
  RETURN jsonb_build_object('form_id', v_form.id, 'form_version', v_vn, 'form_version_id', v_vid, 'event_id', v_event,
    'link_id', v_link.id, 'link_code', v_link.code, 'link_kind', v_link.kind, 'channel', v_link.channel,
    'touchpoint_id', v_tp, 'duplicate', v_dup);
END $$;

-- ============ receita originada × influenciada (cada negócio uma vez) ============
CREATE OR REPLACE FUNCTION public.fn_event_attribution_core(p_event_id uuid DEFAULT NULL, p_window_days integer DEFAULT 30)
RETURNS TABLE(event_id uuid, deal_id uuid, lead_id uuid, attribution text, value numeric, closed_at timestamptz,
              deal_created_at timestamptz, touch_id uuid, touch_at timestamptz, form_id uuid, link_id uuid, channel text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH t AS (
    SELECT tp.id, tp.event_id, COALESCE(l.merged_into, l.id) AS lead_id, tp.occurred_at, tp.form_id, tp.link_id, tp.channel
    FROM event_touchpoints tp JOIN lia_attendances l ON l.id = tp.lead_id
  ),
  d AS (
    SELECT d.id, COALESCE(l.merged_into, l.id) AS lead_id, COALESCE(d.value, 0) AS value, d.closed_at,
           COALESCE(d.piperun_created_at, d.created_at) AS created_at
    FROM deals d JOIN lia_attendances l ON l.id = d.lead_id
    WHERE d.status = 'ganha' AND COALESCE(d.is_deleted, false) = false AND d.closed_at IS NOT NULL
      AND COALESCE(l.merged_into, l.id) IN (SELECT t.lead_id FROM t)
  ),
  orig AS (
    SELECT DISTINCT ON (d.id) d.id AS deal_id, t.id AS touch_id, t.event_id
    FROM d JOIN t ON t.lead_id = d.lead_id
      AND t.occurred_at <= d.created_at + interval '10 minutes'
      AND (p_window_days IS NULL OR t.occurred_at >= d.created_at - make_interval(days => p_window_days))
    ORDER BY d.id, t.occurred_at DESC, t.id
  ),
  pair AS (
    SELECT DISTINCT ON (d.id, t.event_id) d.id AS deal_id, t.event_id, t.id AS touch_id, d.lead_id, d.value, d.closed_at, d.created_at
    FROM d JOIN t ON t.lead_id = d.lead_id AND t.occurred_at <= GREATEST(d.closed_at, d.created_at + interval '10 minutes')
    ORDER BY d.id, t.event_id, t.occurred_at DESC, t.id
  )
  SELECT p.event_id, p.deal_id, p.lead_id,
         CASE WHEN o.event_id = p.event_id THEN 'originada' ELSE 'influenciada' END,
         p.value, p.closed_at, p.created_at, x.id, x.occurred_at, x.form_id, x.link_id, x.channel
  FROM pair p
  LEFT JOIN orig o ON o.deal_id = p.deal_id
  JOIN t x ON x.id = CASE WHEN o.event_id = p.event_id THEN o.touch_id ELSE p.touch_id END
  WHERE p_event_id IS NULL OR p.event_id = p_event_id
$$;

-- ============ visão do painel (equipe interna, via função do servidor) ============
CREATE OR REPLACE FUNCTION public.fn_event_tracking_overview_internal(p_event_id uuid, p_window_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v jsonb; r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM smartops_events WHERE id = p_event_id) THEN
    RAISE EXCEPTION 'Evento não encontrado.' USING ERRCODE = 'P0002'; END IF;
  FOR r IN SELECT id FROM smartops_forms WHERE event_id = p_event_id LOOP
    PERFORM fn_form_version_current(r.id);
  END LOOP;

  WITH attr AS MATERIALIZED (SELECT * FROM fn_event_attribution_core(NULL, p_window_days)),
  ev AS (SELECT * FROM attr a WHERE a.event_id = p_event_id),
  tp AS (
    SELECT t.*, COALESCE(l.merged_into, l.id) AS canon FROM event_touchpoints t
    JOIN lia_attendances l ON l.id = t.lead_id WHERE t.event_id = p_event_id),
  ch AS (
    SELECT k.channel,
      (SELECT count(*) FROM tp WHERE coalesce(tp.channel, 'sem_link') = k.channel) AS interacoes,
      (SELECT count(DISTINCT canon) FROM tp WHERE coalesce(tp.channel, 'sem_link') = k.channel) AS leads,
      (SELECT coalesce(sum(l.click_count), 0) FROM event_tracked_links l WHERE l.event_id = p_event_id AND l.channel = k.channel) AS cliques,
      (SELECT count(*) FROM event_tracked_links l WHERE l.event_id = p_event_id AND l.channel = k.channel AND l.archived_at IS NULL) AS links,
      (SELECT coalesce(sum(e.value), 0) FROM ev e WHERE coalesce(e.channel, 'sem_link') = k.channel AND e.attribution = 'originada') AS originada_valor,
      (SELECT count(*) FROM ev e WHERE coalesce(e.channel, 'sem_link') = k.channel AND e.attribution = 'originada') AS originada_negocios,
      (SELECT coalesce(sum(e.value), 0) FROM ev e WHERE coalesce(e.channel, 'sem_link') = k.channel AND e.attribution = 'influenciada') AS influenciada_valor,
      (SELECT count(*) FROM ev e WHERE coalesce(e.channel, 'sem_link') = k.channel AND e.attribution = 'influenciada') AS influenciada_negocios
    FROM (SELECT coalesce(channel, 'sem_link') AS channel FROM tp
          UNION SELECT channel FROM event_tracked_links WHERE event_id = p_event_id) k)
  SELECT jsonb_build_object(
    'event', (SELECT jsonb_build_object('id', e.id, 'name', e.name, 'short_name', e.short_name, 'slug', e.slug) FROM smartops_events e WHERE e.id = p_event_id),
    'window_days', p_window_days,
    'forms', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.name, 'slug', f.slug, 'form_purpose', f.form_purpose, 'active', f.active,
        'has_landing', EXISTS (SELECT 1 FROM smartops_form_landing_pages lp WHERE lp.form_id::text = f.id::text AND lp.status = 'published'),
        'current_version', (SELECT c.version FROM fn_form_version_current(f.id) c),
        'responses', (SELECT count(*) FROM tp WHERE tp.form_id = f.id),
        'versions', (SELECT coalesce(jsonb_agg(jsonb_build_object('version', fv.version, 'created_at', fv.created_at,
              'fields', jsonb_array_length(fv.snapshot -> 'fields'),
              'responses', (SELECT count(*) FROM tp WHERE tp.form_version_id = fv.id)) ORDER BY fv.version DESC), '[]'::jsonb)
            FROM smartops_form_versions fv WHERE fv.form_id = f.id)) ORDER BY f.created_at, f.name), '[]'::jsonb)
      FROM smartops_forms f WHERE f.event_id = p_event_id),
    'campaigns', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.nome, 'canal', c.canal) ORDER BY c.created_at DESC), '[]'::jsonb)
      FROM campaigns c WHERE c.event_id = p_event_id),
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'kind', l.kind, 'code', l.code, 'channel', l.channel, 'label', l.label, 'target', l.target,
        'form_id', l.form_id, 'form_name', f.name, 'campaign_id', l.campaign_id, 'campaign_label', l.campaign_label,
        'utm_source', l.utm_source, 'utm_medium', l.utm_medium, 'utm_campaign', l.utm_campaign, 'utm_content', l.utm_content, 'utm_term', l.utm_term,
        'click_count', l.click_count, 'last_clicked_at', l.last_clicked_at, 'archived_at', l.archived_at,
        'created_at', l.created_at, 'created_by_email', l.created_by_email,
        'visitors', (SELECT count(DISTINCT c.session_hash) FROM event_link_clicks c WHERE c.link_id = l.id),
        'responses', (SELECT count(*) FROM tp WHERE tp.link_id = l.id),
        'leads', (SELECT count(DISTINCT canon) FROM tp WHERE tp.link_id = l.id),
        'originada_valor', (SELECT coalesce(sum(e.value), 0) FROM ev e WHERE e.link_id = l.id AND e.attribution = 'originada'),
        'influenciada_valor', (SELECT coalesce(sum(e.value), 0) FROM ev e WHERE e.link_id = l.id AND e.attribution = 'influenciada')
      ) ORDER BY l.created_at DESC, l.kind), '[]'::jsonb)
      FROM event_tracked_links l JOIN smartops_forms f ON f.id = l.form_id WHERE l.event_id = p_event_id),
    'channels', (SELECT coalesce(jsonb_agg(to_jsonb(ch) ORDER BY ch.interacoes DESC, ch.channel), '[]'::jsonb) FROM ch),
    'totals', jsonb_build_object(
        'interacoes', (SELECT count(*) FROM tp),
        'leads', (SELECT count(DISTINCT canon) FROM tp),
        'cliques', (SELECT coalesce(sum(click_count), 0) FROM event_tracked_links WHERE event_id = p_event_id),
        'originada_valor', (SELECT coalesce(sum(value), 0) FROM ev WHERE attribution = 'originada'),
        'originada_negocios', (SELECT count(*) FROM ev WHERE attribution = 'originada'),
        'influenciada_valor', (SELECT coalesce(sum(value), 0) FROM ev WHERE attribution = 'influenciada'),
        'influenciada_negocios', (SELECT count(*) FROM ev WHERE attribution = 'influenciada')),
    'consolidated', jsonb_build_object(
        'originada_valor', (SELECT coalesce(sum(value), 0) FROM attr WHERE attribution = 'originada'),
        'originada_negocios', (SELECT count(*) FROM attr WHERE attribution = 'originada'),
        'influenciada_valor', (SELECT coalesce(sum(x.value), 0) FROM (SELECT DISTINCT a.deal_id, a.value FROM attr a
              WHERE NOT EXISTS (SELECT 1 FROM attr o WHERE o.deal_id = a.deal_id AND o.attribution = 'originada')) x),
        'negocios_unicos', (SELECT count(DISTINCT deal_id) FROM attr),
        'valor_unico', (SELECT coalesce(sum(x.value), 0) FROM (SELECT DISTINCT deal_id, value FROM attr) x),
        'soma_por_evento', (SELECT coalesce(sum(value), 0) FROM attr)),
    'opportunities', (SELECT coalesce(jsonb_agg(o ORDER BY (o ->> 'closed_at') DESC), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('deal_id', e.deal_id, 'attribution', e.attribution, 'value', e.value, 'closed_at', e.closed_at,
          'deal_created_at', e.deal_created_at, 'touch_at', e.touch_at, 'channel', e.channel,
          'deal_title', d.deal_title, 'owner_name', d.owner_name, 'origin_name', d.origin_name, 'lead_name', la.nome,
          'form_name', (SELECT f.name FROM smartops_forms f WHERE f.id = e.form_id),
          'link_label', (SELECT l.label FROM event_tracked_links l WHERE l.id = e.link_id),
          'other_events', (SELECT count(*) FROM attr a2 WHERE a2.deal_id = e.deal_id AND a2.event_id <> p_event_id)) AS o
        FROM ev e JOIN deals d ON d.id = e.deal_id JOIN lia_attendances la ON la.id = e.lead_id
        ORDER BY e.closed_at DESC LIMIT 200) q)
  ) INTO v;
  RETURN v;
END $$;

-- ============ acesso: nada disso é público ============
DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.fn_try_uuid(text)', 'public.fn_tracking_slug(text)', 'public.fn_form_version_current(uuid)',
    'public.fn_event_create_tracked_links_internal(uuid,uuid,text,text,uuid,text,text,text[],uuid,text)',
    'public.fn_event_archive_tracked_link_internal(uuid,boolean)',
    'public.fn_event_tracked_link_click_internal(text,text,text,text,text,boolean)',
    'public.fn_event_record_touchpoint_internal(jsonb)',
    'public.fn_event_attribution_core(uuid,integer)',
    'public.fn_event_tracking_overview_internal(uuid,integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $grants$;
-- fn_try_uuid é usada dentro de rotinas chamadas pela equipe logada
GRANT EXECUTE ON FUNCTION public.fn_try_uuid(text) TO authenticated;

-- ============ indicadores do card: formulário pelo identificador, nome só como reserva ============
DO $patch$
DECLARE d text; old_join text := E'LEFT JOIN public.smartops_forms ef ON regexp_replace(btrim(ef.name),''^#\\s*-\\s*'','''') = regexp_replace(btrim(a.event_data->>''form_name''),''^#\\s*-\\s*'','''')';
  new_join text := E'LEFT JOIN public.smartops_forms efi ON efi.id = public.fn_try_uuid(a.event_data->>''form_id'')\n    LEFT JOIN public.smartops_forms efn ON efi.id IS NULL AND regexp_replace(btrim(efn.name),''^#\\s*-\\s*'','''') = regexp_replace(btrim(a.event_data->>''form_name''),''^#\\s*-\\s*'','''')\n    LEFT JOIN LATERAL (SELECT COALESCE(efi.event_id, efn.event_id) AS event_id, COALESCE(efi.promotional_table_id, efn.promotional_table_id) AS promotional_table_id) ef ON true';
BEGIN
  d := pg_get_functiondef('public.fn_event_lead_stats_core(uuid)'::regprocedure);
  IF (length(d) - length(replace(d, old_join, ''))) / length(old_join) <> 1 THEN
    RAISE EXCEPTION 'fn_event_lead_stats_core: trecho esperado não encontrado exatamente uma vez'; END IF;
  EXECUTE replace(d, old_join, new_join);
END $patch$;

-- ============ painel de infraestrutura: links e QR Codes rastreáveis ============
DO $patch$
DECLARE d text;
  old5 text := E'(5, ''links'', CASE WHEN v_links > 0 THEN ''configurado'' ELSE ''pendente'' END, v_links || '' link(s) curto(s) dos formulários do evento''),';
  old6 text := E'(6, ''qr_codes'', ''pendente'', ''QR por formulário já disponível; identificação por canal prevista na Etapa 2''),';
  new5 text := E'(5, ''links'', CASE WHEN v_links + (SELECT count(*) FROM event_tracked_links tl WHERE tl.event_id = p_event_id AND tl.kind = ''link'' AND tl.archived_at IS NULL) > 0 THEN ''configurado'' ELSE ''pendente'' END, v_links || '' link(s) curto(s) de formulário, '' || (SELECT count(*) FROM event_tracked_links tl WHERE tl.event_id = p_event_id AND tl.kind = ''link'' AND tl.archived_at IS NULL) || '' link(s) rastreável(is) por canal''),';
  new6 text := E'(6, ''qr_codes'', CASE WHEN (SELECT count(*) FROM event_tracked_links tl WHERE tl.event_id = p_event_id AND tl.kind = ''qr'' AND tl.archived_at IS NULL) > 0 THEN ''configurado'' ELSE ''pendente'' END, (SELECT count(*) FROM event_tracked_links tl WHERE tl.event_id = p_event_id AND tl.kind = ''qr'' AND tl.archived_at IS NULL) || '' QR Code(s) rastreável(is) por canal''),';
BEGIN
  d := pg_get_functiondef('public.fn_event_infrastructure_internal(uuid)'::regprocedure);
  IF position(old5 in d) = 0 OR position(old6 in d) = 0 THEN
    RAISE EXCEPTION 'fn_event_infrastructure_internal: trechos esperados não encontrados'; END IF;
  EXECUTE replace(replace(d, old5, new5), old6, new6);
END $patch$;

-- ============ versão 1 de todos os formulários existentes ============
DO $v1$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.smartops_forms LOOP PERFORM public.fn_form_version_current(r.id); END LOOP;
END $v1$;

-- ============ histórico: respostas antigas dos eventos entram como interações ============
WITH fn AS (
  SELECT DISTINCT ON (nn) regexp_replace(btrim(name), '^#\s*-\s*', '') AS nn, id, event_id, promotional_table_id
  FROM public.smartops_forms ORDER BY regexp_replace(btrim(name), '^#\s*-\s*', ''), created_at
)
INSERT INTO public.event_touchpoints (event_id, lead_id, form_id, form_name, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
    submission_key, activity_id, source, occurred_at)
SELECT e.id, a.lead_id, COALESCE(fi.id, fn.id), NULLIF(btrim(a.event_data ->> 'form_name'), ''),
       left(a.event_data ->> 'utm_source', 200), left(a.event_data ->> 'utm_medium', 200), left(a.event_data ->> 'utm_campaign', 200),
       left(a.event_data ->> 'utm_content', 200), left(a.event_data ->> 'utm_term', 200),
       'activity:' || a.id::text, a.id, 'historico', a.event_timestamp
FROM public.lead_activity_log a
JOIN public.lia_attendances l ON l.id = a.lead_id
LEFT JOIN public.smartops_forms fi ON fi.id = public.fn_try_uuid(a.event_data ->> 'form_id')
LEFT JOIN fn ON fi.id IS NULL AND fn.nn = regexp_replace(btrim(a.event_data ->> 'form_name'), '^#\s*-\s*', '')
LEFT JOIN public.promotional_tables pt ON pt.id = COALESCE(fi.promotional_table_id, fn.promotional_table_id)
JOIN public.smartops_events e ON e.id = COALESCE(public.fn_try_uuid(a.event_data ->> 'event_id'), fi.event_id, fn.event_id, pt.event_id)
WHERE a.event_type = 'form_submission' AND a.event_timestamp IS NOT NULL
ON CONFLICT (submission_key) DO NOTHING;