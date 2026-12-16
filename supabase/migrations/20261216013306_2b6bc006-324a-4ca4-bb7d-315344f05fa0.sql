CREATE OR REPLACE FUNCTION public.fn_event_speaker_public_names(p_speakers jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
 SELECT CASE WHEN jsonb_typeof(p_speakers) = 'array' THEN COALESCE((
 SELECT jsonb_agg(CASE WHEN NULLIF(btrim(l.prof_display_name),'') IS NOT NULL
 THEN jsonb_set(s.value, '{name}', to_jsonb(btrim(l.prof_display_name)), true) ELSE s.value END ORDER BY s.ordinality)
 FROM jsonb_array_elements(p_speakers) WITH ORDINALITY s(value, ordinality)
 LEFT JOIN public.lia_attendances l ON l.id::text = s.value->>'professional_id' AND l.merged_into IS NULL
 ), '[]'::jsonb) ELSE p_speakers END
$$;
REVOKE ALL ON FUNCTION public.fn_event_speaker_public_names(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_speaker_public_names(jsonb) TO service_role;
CREATE OR REPLACE FUNCTION public.fn_event_apply_speaker_public_names()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 NEW.speakers := public.fn_event_speaker_public_names(NEW.speakers);
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_event_apply_speaker_public_names() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_event_speaker_public_names BEFORE INSERT OR UPDATE OF speakers ON public.smartops_events
FOR EACH ROW EXECUTE FUNCTION public.fn_event_apply_speaker_public_names();
CREATE OR REPLACE FUNCTION public.fn_professional_sync_event_name()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 IF NEW.merged_into IS NULL AND NEW.prof_display_name IS DISTINCT FROM OLD.prof_display_name THEN
 UPDATE public.smartops_events e SET speakers = (
 SELECT jsonb_agg(CASE WHEN s.value->>'professional_id' = NEW.id::text
 THEN jsonb_set(s.value, '{name}', to_jsonb(COALESCE(NULLIF(btrim(NEW.prof_display_name), ''), NULLIF(btrim(NEW.nome), ''), s.value->>'name', 'Profissional')), true)
 ELSE s.value END ORDER BY s.ordinality)
 FROM jsonb_array_elements(e.speakers) WITH ORDINALITY s(value, ordinality)
 ) WHERE e.speakers @> jsonb_build_array(jsonb_build_object('professional_id', NEW.id::text));
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_professional_sync_event_name() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_professional_sync_event_name AFTER UPDATE OF prof_display_name ON public.lia_attendances
FOR EACH ROW EXECUTE FUNCTION public.fn_professional_sync_event_name();
UPDATE public.smartops_events e SET speakers = public.fn_event_speaker_public_names(e.speakers)
WHERE jsonb_typeof(e.speakers)='array' AND e.speakers IS DISTINCT FROM public.fn_event_speaker_public_names(e.speakers);