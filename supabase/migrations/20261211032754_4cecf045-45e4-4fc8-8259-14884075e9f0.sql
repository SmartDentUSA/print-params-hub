CREATE OR REPLACE FUNCTION public.fn_dispatch_crm_agent()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE
  v_instance uuid;
BEGIN
  IF coalesce(NEW.is_group, false) OR coalesce(NEW.remote_jid, '') = '' OR NEW.remote_jid LIKE '%@g.us' THEN
    RETURN NEW;
  END IF;
  IF coalesce(NEW.instance_name, '') LIKE 'zernio:%' THEN
    -- Número oficial: a instância do agente é a conta cadastrada, não o membro da equipe.
    SELECT z.id INTO v_instance FROM public.social_zernio_accounts z
     WHERE z.zernio_account_id = substring(NEW.instance_name from 8) AND z.platform = 'whatsapp' AND z.active
     LIMIT 1;
  ELSE
    v_instance := NEW.team_member_id;
  END IF;
  IF v_instance IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.crm_agents a WHERE a.is_active AND v_instance = ANY (a.instance_ids)) THEN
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