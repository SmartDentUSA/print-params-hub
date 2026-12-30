CREATE OR REPLACE FUNCTION public.fn_trigger_seller_briefing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_url         TEXT := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1';
  v_old_piperun TEXT := CASE WHEN TG_OP = 'UPDATE' THEN OLD.piperun_id ELSE NULL END;
  v_ja_enviou   int;
BEGIN
  IF public.fn_piperun_mirror_is_backfill(NEW.piperun_id) THEN RETURN NEW; END IF;
  IF NOT (
    NEW.piperun_id IS NOT NULL
    AND NEW.proprietario_lead_crm IS NOT NULL
    AND LENGTH(NEW.proprietario_lead_crm) > 3
    AND NEW.proprietario_lead_crm NOT LIKE '%@%'
    AND (TG_OP = 'INSERT' OR v_old_piperun IS NULL)
  ) THEN RETURN NEW; END IF;

  IF NEW.created_at < NOW() - INTERVAL '3 days' THEN RETURN NEW; END IF;

  IF NEW.automation_cooldown_until IS NOT NULL
     AND NEW.automation_cooldown_until > NOW() THEN RETURN NEW; END IF;

  -- Só briefings efetivamente enviados/errados bloqueiam. Placeholders "pendente"
  -- e outras automações (boas-vindas) não podem cancelar o briefing.
  SELECT COUNT(*) INTO v_ja_enviou
  FROM message_logs
  WHERE lead_id = NEW.id
    AND tipo IN ('briefing_vendedor','briefing_vendedor_block')
    AND status IN ('enviado','erro')
    AND data_envio > NOW() - INTERVAL '24 hours';

  IF v_ja_enviou > 0 THEN RETURN NEW; END IF;

  PERFORM net.http_post(
    url     := v_url || '/smart-ops-lia-notify-seller',
    headers := public.fn_internal_http_headers(),
    body    := jsonb_build_object('lead_id', NEW.id::text, 'seller_name', NEW.proprietario_lead_crm, 'trigger', 'db_trigger')
  );

  IF NEW.telefone_normalized IS NOT NULL
     AND LOWER(COALESCE(NEW.piperun_pipeline_name,'')) = 'funil de vendas'
     AND LOWER(COALESCE(NEW.piperun_stage_name,'')) = 'sem contato'
  THEN
    PERFORM net.http_post(
      url     := v_url || '/smart-ops-lead-welcome',
      headers := public.fn_internal_http_headers(),
      body    := jsonb_build_object('lead_id', NEW.id::text)
    );
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_trigger_lead_welcome()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_base_url TEXT := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1';
BEGIN
  IF (OLD.piperun_id IS NULL AND NEW.piperun_id IS NOT NULL
      AND NEW.telefone_normalized IS NOT NULL
      AND NEW.proprietario_lead_crm IS NOT NULL) THEN
    PERFORM net.http_post(
      url     := v_base_url || '/smart-ops-lead-welcome',
      headers := public.fn_internal_http_headers(),
      body    := jsonb_build_object('lead_id', NEW.id)
    );
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trigger_seller_briefing() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_trigger_lead_welcome() FROM PUBLIC, anon, authenticated;