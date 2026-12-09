CREATE TABLE public.crm_agent_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid REFERENCES public.crm_agents(id) ON DELETE SET NULL,
  instance_id uuid NOT NULL,
  remote_jid text NOT NULL,
  contact_name text,
  lead_id uuid,
  status text NOT NULL DEFAULT 'ai' CHECK (status IN ('ai', 'human')),
  cycle integer NOT NULL DEFAULT 1,
  opened_at timestamptz NOT NULL DEFAULT now(),
  last_inbound_at timestamptz,
  last_agent_at timestamptz,
  human_last_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (instance_id, remote_jid)
);
GRANT ALL ON public.crm_agent_conversations TO service_role;
ALTER TABLE public.crm_agent_conversations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_agent_conversations service only" ON public.crm_agent_conversations FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE public.crm_agent_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.crm_agent_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  media_type text,
  inbox_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.crm_agent_messages TO service_role;
ALTER TABLE public.crm_agent_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_agent_messages service only" ON public.crm_agent_messages FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX crm_agent_messages_conv ON public.crm_agent_messages (conversation_id, created_at);

CREATE TABLE public.crm_agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inbox_id uuid NOT NULL UNIQUE,
  conversation_id uuid,
  dry_run boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'claimed',
  reason text,
  media_text text,
  reply text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
GRANT ALL ON public.crm_agent_runs TO service_role;
ALTER TABLE public.crm_agent_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_agent_runs service only" ON public.crm_agent_runs FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.fn_dispatch_crm_agent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.team_member_id IS NULL
     OR coalesce(NEW.is_group, false)
     OR coalesce(NEW.instance_name, '') LIKE 'zernio:%'
     OR coalesce(NEW.remote_jid, '') LIKE '%@g.us'
     OR NOT EXISTS (SELECT 1 FROM public.crm_agents a WHERE a.is_active AND NEW.team_member_id = ANY (a.instance_ids)) THEN
    RETURN NEW;
  END IF;
  PERFORM net.http_post(
    url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/crm-agent-reply',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object('inbox_id', NEW.id)
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.fn_dispatch_crm_agent() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_dispatch_crm_agent AFTER INSERT ON public.whatsapp_inbox
FOR EACH ROW EXECUTE FUNCTION public.fn_dispatch_crm_agent();