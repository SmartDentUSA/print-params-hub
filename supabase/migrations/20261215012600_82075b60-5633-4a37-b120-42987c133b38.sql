REVOKE ALL ON public.smartops_event_planning, public.smartops_event_phases, public.smartops_event_phase_history,
  public.smartops_event_resource_status, public.smartops_event_provisioning_log, public.smartops_event_slug_aliases FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.smartops_event_planning TO authenticated;
GRANT SELECT, UPDATE ON public.smartops_event_phases TO authenticated;
GRANT SELECT ON public.smartops_event_phase_history, public.smartops_event_resource_status,
  public.smartops_event_provisioning_log, public.smartops_event_slug_aliases TO authenticated;
GRANT ALL ON public.smartops_event_planning, public.smartops_event_phases, public.smartops_event_phase_history,
  public.smartops_event_resource_status, public.smartops_event_provisioning_log, public.smartops_event_slug_aliases TO service_role;