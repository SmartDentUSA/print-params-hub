REVOKE ALL ON public.beyond_digital_settings, public.beyond_digital_terms, public.beyond_digital_members,
  public.beyond_digital_participations, public.beyond_digital_media,
  public.event_tracked_links, public.event_link_clicks, public.event_touchpoints, public.smartops_form_versions
FROM PUBLIC, anon, authenticated;