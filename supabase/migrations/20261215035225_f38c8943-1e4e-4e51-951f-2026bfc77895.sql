CREATE OR REPLACE FUNCTION public.fn_event_record_touchpoint_internal(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_form_id uuid := fn_try_uuid(p ->> 'form_id');
  v_lead uuid := fn_try_uuid(p ->> 'lead_id');
  v_key text := NULLIF(btrim(p ->> 'submission_key'), '');
  v_name text := NULLIF(btrim(p ->> 'form_name'), '');
  f_id uuid; f_name text; f_event uuid; f_promo uuid;
  v_link event_tracked_links; v_event uuid; v_vid uuid; v_vn integer; v_tp uuid; v_dup boolean := false;
  v_when timestamptz := coalesce((p ->> 'occurred_at')::timestamptz, now());
BEGIN
  IF v_form_id IS NOT NULL THEN
    SELECT f.id, f.name, f.event_id, f.promotional_table_id INTO f_id, f_name, f_event, f_promo FROM smartops_forms f WHERE f.id = v_form_id;
  END IF;
  IF f_id IS NULL AND v_name IS NOT NULL THEN
    SELECT f.id, f.name, f.event_id, f.promotional_table_id INTO f_id, f_name, f_event, f_promo FROM smartops_forms f
     WHERE regexp_replace(btrim(f.name), '^#\s*-\s*', '') = regexp_replace(v_name, '^#\s*-\s*', '')
     ORDER BY f.created_at LIMIT 1;
  END IF;
  IF NULLIF(btrim(p ->> 'link_code'), '') IS NOT NULL THEN
    SELECT * INTO v_link FROM event_tracked_links WHERE code = lower(btrim(p ->> 'link_code'));
  END IF;
  SELECT e.id INTO v_event FROM smartops_events e WHERE e.id = fn_try_uuid(p ->> 'event_id');
  v_event := coalesce(v_event, f_event, (SELECT pt.event_id FROM promotional_tables pt WHERE pt.id = f_promo), v_link.event_id);
  IF f_id IS NOT NULL THEN
    SELECT fv.version_id, fv.version INTO v_vid, v_vn FROM fn_form_version_current(f_id) fv;
  END IF;
  IF v_event IS NOT NULL AND v_lead IS NOT NULL AND v_key IS NOT NULL
     AND EXISTS (SELECT 1 FROM lia_attendances WHERE id = v_lead) THEN
    INSERT INTO event_touchpoints (event_id, lead_id, form_id, form_name, form_version, form_version_id,
        link_id, link_code, link_kind, channel, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
        submission_key, source, occurred_at)
    VALUES (v_event, v_lead, f_id, coalesce(v_name, f_name), v_vn, v_vid,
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
  RETURN jsonb_build_object('form_id', f_id, 'form_version', v_vn, 'form_version_id', v_vid, 'event_id', v_event,
    'link_id', v_link.id, 'link_code', v_link.code, 'link_kind', v_link.kind, 'channel', v_link.channel,
    'touchpoint_id', v_tp, 'duplicate', v_dup);
END $$;
REVOKE ALL ON FUNCTION public.fn_event_record_touchpoint_internal(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_record_touchpoint_internal(jsonb) TO service_role;