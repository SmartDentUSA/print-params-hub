-- Read-only regression checks against the installed name projection.
WITH fixture AS (
 SELECT jsonb_build_array(
  jsonb_build_object('professional_id','db88f16a-dcdf-45c1-b6e8-15318a36bad8','name','ARTIFICIO PROTESE E PRODUTOS ODONTOLOGICOS LTDA','sessions',jsonb_build_array(jsonb_build_object('date','2027-01-27','start_time','15:30','end_time','16:15')),'photo_url','saved-photo','speaker_slug','existing-link'),
  jsonb_build_object('name','Palestrante sem vínculo')
 ) AS original
), projected AS (
 SELECT original, public.fn_event_speaker_public_names(original) AS actual FROM fixture
)
SELECT
 actual->0->>'name' = (SELECT btrim(prof_display_name) FROM public.lia_attendances WHERE id='db88f16a-dcdf-45c1-b6e8-15318a36bad8' AND merged_into IS NULL) AS public_name_used,
 ((actual->0) - 'name') = ((original->0) - 'name') AS schedules_media_links_preserved,
 actual->1 = original->1 AS unlinked_speaker_preserved,
 public.fn_event_speaker_public_names('[]'::jsonb) = '[]'::jsonb AS empty_list_preserved,
 public.fn_event_speaker_public_names(actual) = actual AS idempotent
FROM projected;
