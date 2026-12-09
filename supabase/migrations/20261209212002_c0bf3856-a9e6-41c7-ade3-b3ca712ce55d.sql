CREATE OR REPLACE FUNCTION public.fn_dispatch_meeting_briefing() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 IF NEW.event_type <> 'reuniao_agendada' OR NEW.source_channel NOT IN ('crm_nativo','blueprint') THEN RETURN NEW; END IF;
 IF NEW.event_data->>'status' NOT IN ('created','no_meet') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF (OLD.event_data->>'status') IS NOT DISTINCT FROM (NEW.event_data->>'status') AND (OLD.event_data->>'scheduled_start') IS NOT DISTINCT FROM (NEW.event_data->>'scheduled_start') THEN RETURN NEW; END IF;
 END IF;
 PERFORM net.http_post(url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/crm-meeting-briefing', headers := '{"Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb, timeout_milliseconds := 180000);
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'meeting briefing dispatch failed: %', SQLERRM;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_dispatch_meeting_briefing() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_dispatch_meeting_briefing() TO service_role;
CREATE TRIGGER trg_dispatch_meeting_briefing AFTER INSERT OR UPDATE OF event_data ON public.lead_activity_log FOR EACH ROW WHEN (NEW.event_type = 'reuniao_agendada') EXECUTE FUNCTION public.fn_dispatch_meeting_briefing();