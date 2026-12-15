ALTER TABLE public.smartops_events ADD COLUMN IF NOT EXISTS short_name text;
COMMENT ON COLUMN public.smartops_events.short_name IS 'Nome abreviado do evento, usado nos nomes dos formulários criados automaticamente.';

CREATE OR REPLACE FUNCTION public.fn_event_form_label(p_event_id uuid)
RETURNS text LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT coalesce(nullif(btrim(short_name), ''), name) FROM public.smartops_events WHERE id = p_event_id
$$;
REVOKE ALL ON FUNCTION public.fn_event_form_label(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_form_label(uuid) TO authenticated, service_role;

UPDATE public.smartops_events SET short_name = CASE name
  WHEN 'Colombia 4.0 - Territorios Digitales' THEN 'Colombia 4.0'
  WHEN 'Expodental Rimini' THEN 'Expodental Rimini'
  WHEN 'CILAD (Congreso Intl de Laboratoristas dentales)' THEN 'CILAD'
  WHEN '19º CIPRO – Congresso Internacional de Técnicos em Prótese Odontológica' THEN 'CIPRO'
  WHEN 'IN26 (Latin American Osseointegration Congress)' THEN 'IN26'
  WHEN 'Congreso Internacional de Tecnología en Prótesis Dental MEGATEC' THEN 'MEGATEC'
  WHEN 'Curso EasyFlow em lentes de contato de dentais' THEN 'VIOTTO'
  WHEN 'DenTech China 2026' THEN 'DenTech China 2026'
  WHEN 'Encontro de Estação da SBRO -SOCIEDADE BRASILEIRA DE REABILITAÇÃO ORAL' THEN 'SBRO'
  WHEN 'Odonto Fest - Teixeira de Freitas' THEN 'Odonto Fest'
  WHEN 'Black Friday 2026' THEN 'Black Friday 2026'
  WHEN 'ABO US — Brazilian Dental Association' THEN 'ABO US'
  WHEN 'Greater New York Dental Meeting' THEN 'GNYDM'
  WHEN '44º Congresso Internacional de Odontologia de São Paulo' THEN 'CIOSP 2027'
  WHEN 'The International Dental Show (IDS) 2027' THEN 'IDS 2027'
  ELSE short_name END
WHERE short_name IS NULL;

CREATE OR REPLACE FUNCTION public.fn_clone_distribuicao_form_for_event(p_event_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_tpl public.smartops_forms; v_ev public.smartops_events; v_new uuid; v_slug text;
BEGIN
 SELECT * INTO v_ev FROM smartops_events WHERE id=p_event_id; IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT id INTO v_new FROM smartops_forms WHERE event_id=p_event_id AND form_purpose='distribuicao' LIMIT 1; IF v_new IS NOT NULL THEN RETURN v_new; END IF;
 SELECT * INTO v_tpl FROM smartops_forms WHERE slug='distribuicao-cadastro'; IF NOT FOUND THEN RETURN NULL; END IF;
 v_slug:=public.distribution_event_slug(v_ev.name);
 IF EXISTS(SELECT 1 FROM smartops_forms WHERE slug=v_slug) THEN v_slug:=v_slug||'-'||coalesce(to_char(v_ev.start_date,'YYYY-MM-DD'),left(p_event_id::text,8)); END IF;
 IF EXISTS(SELECT 1 FROM smartops_forms WHERE slug=v_slug) THEN v_slug:=v_slug||'-'||left(p_event_id::text,8); END IF;
 INSERT INTO smartops_forms(name,slug,title,subtitle,form_purpose,active,display_mode,success_message,forced_seller_team_member_id,event_id,theme_color)
 VALUES('# - [Distribuição] - '||public.fn_event_form_label(p_event_id),v_slug,v_tpl.title,v_tpl.subtitle,'distribuicao',true,v_tpl.display_mode,v_tpl.success_message,v_tpl.forced_seller_team_member_id,p_event_id,v_tpl.theme_color) RETURNING id INTO v_new;
 INSERT INTO smartops_form_fields(form_id,label,field_type,db_column,custom_field_name,options,required,placeholder,order_index,help_text)
 SELECT v_new,label,field_type,db_column,custom_field_name,options,required,placeholder,order_index,help_text FROM smartops_form_fields WHERE form_id=v_tpl.id;
 RETURN v_new;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_clone_kol_expansao_form_for_event(p_event_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_tpl public.smartops_forms; v_ev public.smartops_events; v_new uuid;
BEGIN
  SELECT * INTO v_ev FROM smartops_events WHERE id = p_event_id; IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT id INTO v_new FROM smartops_forms WHERE event_id = p_event_id AND form_purpose = 'kol_expansao' LIMIT 1;
  IF v_new IS NOT NULL THEN RETURN v_new; END IF;
  SELECT * INTO v_tpl FROM smartops_forms WHERE slug = 'kol-expansao-modelo'; IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO smartops_forms(name, slug, title, subtitle, description, form_purpose, active, display_mode, success_message, event_id, theme_color, theme_mode,
    tracking_ga4_id, tracking_gtm_id, tracking_meta_pixel_id, tracking_tiktok_pixel_id, show_progress)
  VALUES ('# - [KOLEXPANSÃO] - ' || public.fn_event_form_label(p_event_id), public.fn_event_form_slug('kol', p_event_id), v_tpl.title, v_tpl.subtitle, v_tpl.description,
    'kol_expansao', true, v_tpl.display_mode, v_tpl.success_message, p_event_id, v_tpl.theme_color, v_tpl.theme_mode,
    v_tpl.tracking_ga4_id, v_tpl.tracking_gtm_id, v_tpl.tracking_meta_pixel_id, v_tpl.tracking_tiktok_pixel_id, v_tpl.show_progress)
  RETURNING id INTO v_new;
  PERFORM public.fn_copy_form_fields_remapped(v_tpl.id, v_new);
  RETURN v_new;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_clone_lead_form_for_event(p_event_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_tpl public.smartops_forms; v_ev public.smartops_events; v_new uuid;
BEGIN
  SELECT * INTO v_ev FROM smartops_events WHERE id = p_event_id; IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT id INTO v_new FROM smartops_forms WHERE event_id = p_event_id AND form_purpose = 'feira_evento' LIMIT 1;
  IF v_new IS NOT NULL THEN RETURN v_new; END IF;
  SELECT * INTO v_tpl FROM smartops_forms WHERE slug = 'cipro-cadastro-de-leads'; IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO smartops_forms(name, slug, title, subtitle, form_purpose, active, display_mode, success_message, event_id, theme_color, theme_mode,
    event_categories, event_consultant_ids, tracking_ga4_id, tracking_gtm_id, tracking_meta_pixel_id, tracking_tiktok_pixel_id,
    brand_color_h, brand_color_s, brand_color_l, bg_type, bg_color, bg_color_to, layout_variant, show_progress, font_body, font_heading)
  VALUES ('# - [' || public.fn_event_form_label(p_event_id) || '] - Cadastro de leads', public.fn_event_form_slug('cadastro-de-leads', p_event_id), v_tpl.title, v_tpl.subtitle,
    'feira_evento', true, v_tpl.display_mode, v_tpl.success_message, p_event_id, v_tpl.theme_color, v_tpl.theme_mode,
    v_tpl.event_categories, v_tpl.event_consultant_ids, v_tpl.tracking_ga4_id, v_tpl.tracking_gtm_id, v_tpl.tracking_meta_pixel_id, v_tpl.tracking_tiktok_pixel_id,
    v_tpl.brand_color_h, v_tpl.brand_color_s, v_tpl.brand_color_l, v_tpl.bg_type, v_tpl.bg_color, v_tpl.bg_color_to, v_tpl.layout_variant, v_tpl.show_progress, v_tpl.font_body, v_tpl.font_heading)
  RETURNING id INTO v_new;
  PERFORM public.fn_copy_form_fields_remapped(v_tpl.id, v_new);
  RETURN v_new;
END $function$;