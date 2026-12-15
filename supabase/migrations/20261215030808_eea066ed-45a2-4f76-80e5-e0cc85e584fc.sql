-- Foto de palestrantes: só gatilhos internos (PUBLIC ainda executava)
REVOKE ALL ON FUNCTION public.fn_sync_speaker_photo(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sync_speaker_photo(uuid, text, text) TO service_role;

-- Sem uso nas telas
REVOKE ALL ON FUNCTION public.fn_event_seller_crm_stats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_seller_crm_stats() TO service_role;

-- Indicadores do card: cálculo preservado em *_core, porta de entrada com checagem de equipe
ALTER FUNCTION public.fn_event_lead_stats(uuid) RENAME TO fn_event_lead_stats_core;
REVOKE ALL ON FUNCTION public.fn_event_lead_stats_core(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_lead_stats_core(uuid) TO service_role;

CREATE FUNCTION public.fn_event_lead_stats(p_event_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(event_id uuid, total_leads bigint, by_seller jsonb, by_product jsonb, by_area jsonb, by_especialidade jsonb, tem_scanner_sim bigint, tem_impressora_sim bigint, imprime_placas_sim bigint, imprime_modelos_sim bigint, imprime_nanohibrida_sim bigint, won_leads bigint, won_deals bigint, won_value numeric, imprime_guias_sim bigint, by_origin jsonb)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT c.* FROM public.fn_event_lead_stats_core(p_event_id) c
  WHERE coalesce(auth.role(), '') = 'service_role' OR public.fn_is_internal_staff(auth.uid());
$function$;
REVOKE ALL ON FUNCTION public.fn_event_lead_stats(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_lead_stats(uuid) TO authenticated, service_role;

ALTER FUNCTION public.fn_event_extra_stats(uuid) RENAME TO fn_event_extra_stats_core;
REVOKE ALL ON FUNCTION public.fn_event_extra_stats_core(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_extra_stats_core(uuid) TO service_role;

CREATE FUNCTION public.fn_event_extra_stats(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN coalesce(auth.role(), '') = 'service_role' OR public.fn_is_internal_staff(auth.uid())
    THEN public.fn_event_extra_stats_core(p_event_id) END;
$function$;
REVOKE ALL ON FUNCTION public.fn_event_extra_stats(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_extra_stats(uuid) TO authenticated, service_role;