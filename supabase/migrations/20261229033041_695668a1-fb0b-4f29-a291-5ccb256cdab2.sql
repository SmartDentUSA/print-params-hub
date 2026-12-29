CREATE OR REPLACE FUNCTION public.fn_log_equipment_serial_timeline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_serial text;
BEGIN
  v_serial := NULLIF(btrim(NEW.serial_number), '');
  IF v_serial IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.serial_number IS NOT DISTINCT FROM NEW.serial_number THEN
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO public.lead_activity_log (
    lead_id, event_type, event_timestamp, event_data,
    entity_type, entity_id, entity_name, source_channel, dedupe_hash
  )
  SELECT
    NEW.lead_id,
    'serial_registrado',
    COALESCE(NEW.serial_registered_at, NEW.updated_at, NEW.created_at, now()),
    jsonb_build_object(
      'serial', v_serial,
      'serial_number', v_serial,
      'modelo', NEW.model,
      'categoria', NEW.equipment_type,
      'equipment_type', NEW.equipment_type,
      'unit_id', NEW.id,
      'deal_id', NEW.deal_id,
      'nfe_number', NEW.nfe_number,
      'source', NEW.source,
      'origin', NEW.origin
    ),
    'lead_equipment_unit',
    NEW.id::text,
    COALESCE(NULLIF(btrim(NEW.model), ''), NEW.equipment_type, 'Equipamento'),
    'sistema',
    'equipment-unit:' || NEW.id::text || ':' || md5(v_serial)
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.lead_activity_log l
    WHERE l.lead_id = NEW.lead_id
      AND l.event_type = 'serial_registrado'
      AND COALESCE(l.event_data->>'serial', l.event_data->>'serial_number') = v_serial
  )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_leu_serial_timeline ON public.lead_equipment_units;
CREATE TRIGGER trg_leu_serial_timeline
AFTER INSERT OR UPDATE OF serial_number ON public.lead_equipment_units
FOR EACH ROW EXECUTE FUNCTION public.fn_log_equipment_serial_timeline();

INSERT INTO public.lead_activity_log (
  lead_id, event_type, event_timestamp, event_data,
  entity_type, entity_id, entity_name, source_channel, dedupe_hash
)
SELECT
  u.lead_id,
  'serial_registrado',
  COALESCE(u.serial_registered_at, u.created_at, now()),
  jsonb_build_object(
    'serial', btrim(u.serial_number),
    'serial_number', btrim(u.serial_number),
    'modelo', u.model,
    'categoria', u.equipment_type,
    'equipment_type', u.equipment_type,
    'unit_id', u.id,
    'deal_id', u.deal_id,
    'nfe_number', u.nfe_number,
    'source', u.source,
    'origin', u.origin,
    'backfill', true
  ),
  'lead_equipment_unit',
  u.id::text,
  COALESCE(NULLIF(btrim(u.model), ''), u.equipment_type, 'Equipamento'),
  'sistema',
  'equipment-unit:' || u.id::text || ':' || md5(btrim(u.serial_number))
FROM public.lead_equipment_units u
JOIN public.lia_attendances a ON a.id = u.lead_id AND a.merged_into IS NULL
WHERE NULLIF(btrim(u.serial_number), '') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.lead_activity_log l
    WHERE l.lead_id = u.lead_id
      AND l.event_type = 'serial_registrado'
      AND COALESCE(l.event_data->>'serial', l.event_data->>'serial_number') = btrim(u.serial_number)
  )
ON CONFLICT DO NOTHING;