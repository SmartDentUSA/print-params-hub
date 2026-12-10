COMMENT ON FUNCTION public.fn_crm_board(integer, boolean, integer, text, text, integer, text, timestamptz) IS 'Service-only CRM board. Retain canonical identity/open pipeline-lead indexes, JIT off and custom plans for bounded selective searches.';
DO $test$
DECLARE result jsonb; started timestamptz; expected bigint;
BEGIN
started := clock_timestamp();
result := public.fn_crm_board(72938, true, NULL, NULL, 'danilohen@gmail.com', 40, 'recent', NULL);
SELECT count(*) INTO expected FROM public.deals d JOIN public.lia_attendances original ON original.id=d.lead_id JOIN public.lia_attendances canonical ON canonical.id=coalesce(original.merged_into,original.id) AND canonical.merged_into IS NULL WHERE d.pipeline_id=72938 AND d.status='aberta' AND coalesce(d.is_deleted,false)=false AND lower(canonical.email) LIKE '%danilohen@gmail.com%';
IF expected<1 OR (result->>'total_count')::bigint<>expected THEN RAISE EXCEPTION 'CRM email regression: expected %, got %',expected,result->>'total_count'; END IF;
IF clock_timestamp()-started>=interval '8 seconds' THEN RAISE EXCEPTION 'CRM email search exceeded the service statement limit'; END IF;
started := clock_timestamp();
result := public.fn_crm_board(72938,true,NULL,NULL,NULL,40,'recent',NULL);
SELECT count(*) INTO expected FROM public.deals WHERE pipeline_id=72938 AND status='aberta' AND coalesce(is_deleted,false)=false;
IF (result->>'total_count')::bigint<>expected THEN RAISE EXCEPTION 'CRM unfiltered regression: expected %, got %',expected,result->>'total_count'; END IF;
IF clock_timestamp()-started>=interval '8 seconds' THEN RAISE EXCEPTION 'CRM unfiltered board exceeded the service statement limit'; END IF;
END $test$;