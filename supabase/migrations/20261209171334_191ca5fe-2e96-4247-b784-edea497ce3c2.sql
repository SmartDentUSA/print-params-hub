CREATE TABLE public.wa_media_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inbox_id uuid NOT NULL UNIQUE,
  lead_id uuid,
  media_type text NOT NULL,
  direction text,
  instance_name text,
  team_member_id uuid,
  sender_name text,
  message_at timestamptz NOT NULL,
  storage_path text,
  mime_type text,
  size_bytes integer,
  duration_seconds integer,
  transcript text,
  status text NOT NULL DEFAULT 'processing',
  error text,
  attempts integer NOT NULL DEFAULT 1,
  timeline_logged boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.wa_media_files TO service_role;
ALTER TABLE public.wa_media_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY "wa_media_files service only" ON public.wa_media_files FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX wa_media_files_lead_idx ON public.wa_media_files (lead_id, message_at DESC);
CREATE INDEX wa_media_files_expiry_idx ON public.wa_media_files (expires_at) WHERE status = 'stored';
CREATE TRIGGER trg_wa_media_files_touch BEFORE UPDATE ON public.wa_media_files FOR EACH ROW EXECUTE FUNCTION public.fn_crm_touch();

CREATE OR REPLACE FUNCTION public.fn_dispatch_wa_media_archive()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF coalesce(NEW.is_group, false)
     OR coalesce(NEW.remote_jid, '') LIKE '%@g.us'
     OR coalesce(NEW.remote_jid, '') LIKE '%broadcast%'
     OR NOT (NEW.media_type = 'audio' OR (NEW.media_type = 'image' AND NEW.direction = 'inbound')) THEN
    RETURN NEW;
  END IF;
  -- Na atualização só interessa o lead que acabou de ser identificado (completa a timeline).
  IF TG_OP = 'UPDATE' AND NOT (OLD.lead_id IS NULL AND NEW.lead_id IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  PERFORM net.http_post(
    url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/wa-media-archive',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object('inbox_id', NEW.id)
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.fn_dispatch_wa_media_archive() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_dispatch_wa_media_archive AFTER INSERT OR UPDATE OF lead_id ON public.whatsapp_inbox
  FOR EACH ROW EXECUTE FUNCTION public.fn_dispatch_wa_media_archive();

SELECT cron.schedule('wa-media-retention-daily', '17 7 * * *', $$
  SELECT net.http_post(
    url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/wa-media-archive',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object('cleanup', true)
  );
$$);