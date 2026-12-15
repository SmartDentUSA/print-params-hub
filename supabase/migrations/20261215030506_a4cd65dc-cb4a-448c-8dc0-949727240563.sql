-- P0.0 — exposição anônima dos eventos
REVOKE ALL ON FUNCTION public.fn_event_lead_stats_legacy(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_lead_stats_legacy(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.fn_event_extra_stats(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_extra_stats(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_agenda_event_drive_folders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agenda_event_drive_folders() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fn_event_form_slug(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_form_slug(text, uuid) TO authenticated, service_role;

-- Leitura anônima de smartops_events: somente colunas públicas
REVOKE ALL ON TABLE public.smartops_events FROM anon;
GRANT SELECT (
  id, name, short_name, slug, event_type, country, start_date, end_date, start_time, end_time, days_count,
  location, location_en, location_es, company_stand, website_url,
  cover_image_url, cover_image_pt, cover_image_en, cover_image_es,
  event_logo_url, instagram_handle, speakers, is_active, display_order,
  title_en, title_es, description_en, description_es,
  about_event_pt, about_event_en, about_event_es,
  schema_json, knowledge_content_id, marketing_art_url, marketing_hero_url, partner_brands,
  created_at, updated_at, last_published_at
) ON public.smartops_events TO anon;