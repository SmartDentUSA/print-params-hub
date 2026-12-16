DO $$
DECLARE original jsonb; actual jsonb; expected text;
BEGIN
 SELECT btrim(prof_display_name) INTO expected FROM public.lia_attendances WHERE id='db88f16a-dcdf-45c1-b6e8-15318a36bad8' AND merged_into IS NULL;
 original := jsonb_build_array(jsonb_build_object('professional_id','db88f16a-dcdf-45c1-b6e8-15318a36bad8','name','ARTIFICIO PROTESE E PRODUTOS ODONTOLOGICOS LTDA','sessions',jsonb_build_array(jsonb_build_object('date','2027-01-27','start_time','15:30','end_time','16:15')),'photo_url','saved-photo','speaker_slug','existing-link'),jsonb_build_object('name','Palestrante sem vínculo'));
 actual := public.fn_event_speaker_public_names(original);
 IF expected IS NULL OR actual->0->>'name' IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Public name not projected'; END IF;
 IF ((actual->0)-'name') IS DISTINCT FROM ((original->0)-'name') THEN RAISE EXCEPTION 'Schedule/media/link changed'; END IF;
 IF actual->1 IS DISTINCT FROM original->1 THEN RAISE EXCEPTION 'Unlinked speaker changed'; END IF;
 IF public.fn_event_speaker_public_names('[]'::jsonb) IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Empty list changed'; END IF;
 IF public.fn_event_speaker_public_names(actual) IS DISTINCT FROM actual THEN RAISE EXCEPTION 'Projection not idempotent'; END IF;
END;
$$;