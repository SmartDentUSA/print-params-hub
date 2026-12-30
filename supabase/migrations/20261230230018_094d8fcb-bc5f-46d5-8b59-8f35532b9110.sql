-- Chave interna do sistema: gerada no banco, guardada no cofre, nunca exposta.
DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'internal_cron_key') THEN
    PERFORM vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'internal_cron_key',
      'Chave interna usada pelas rotinas agendadas e disparos do banco para chamar funções internas');
  END IF;
END;
$do$;

-- Conferência da chave: só o servidor (chave de serviço) pode perguntar.
CREATE OR REPLACE FUNCTION public.fn_internal_key_ok(p_key text)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_key text;
BEGIN
  IF p_key IS NULL OR length(p_key) < 40 THEN RETURN false; END IF;
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'internal_cron_key' LIMIT 1;
  RETURN v_key IS NOT NULL AND v_key = p_key;
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_internal_key_ok(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_internal_key_ok(text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_internal_key_ok(text) TO service_role;

-- Cabeçalho de identificação das rotinas: envia a chave interna.
CREATE OR REPLACE FUNCTION public.fn_internal_http_headers()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_key text;
BEGIN
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'internal_cron_key' LIMIT 1;
  RETURN jsonb_build_object('Content-Type', 'application/json', 'x-internal-key', coalesce(v_key, ''));
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_internal_http_headers() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_internal_http_headers() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_internal_http_headers() TO service_role;

-- Análise do lead disparada pela linha do tempo: mesma regra de antes, com a identificação interna.
CREATE OR REPLACE FUNCTION public.fn_dispatch_cognitive_on_timeline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_lead uuid;
BEGIN
  IF NEW.lead_id IS NULL OR NOT (NEW.event_type = ANY (ARRAY[
      'crm_activity','crm_proposal','crm_deal_won','crm_deal_lost','crm_deal_created','deal_created',
      'form_submission','meta_ads_lead_entry','whatsapp_message_received','social_dm_received',
      'ecommerce_order_created','ecommerce_order_paid','ecommerce_order_invoiced',
      'reuniao_agendada','reuniao_analisada','crm_etapa_movida_reuniao',
      'deal_reativado_via_formulario','deal_reconversion_created','certificado_emitido',
      'support_ticket_created','support_ticket_resolved'
    ]::text[])) THEN
    RETURN NEW;
  END IF;

  -- Uma chamada a cada 15s por lead; a função espera 20s antes de ler, então a rajada inteira entra.
  INSERT INTO public.cognitive_dispatch_state AS s (lead_id, dispatched_at, last_event_type)
  VALUES (NEW.lead_id, now(), NEW.event_type)
  ON CONFLICT (lead_id) DO UPDATE
    SET dispatched_at = now(), last_event_type = EXCLUDED.last_event_type
    WHERE s.dispatched_at < now() - interval '15 seconds'
  RETURNING s.lead_id INTO v_lead;

  IF v_lead IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/cognitive-lead-analysis',
    headers := public.fn_internal_http_headers(),
    body := jsonb_build_object('leadId', NEW.lead_id, 'trigger', 'timeline', 'async', true, 'delay_ms', 20000, 'event_type', NEW.event_type)
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Nunca bloqueia o registro da interação.
  RAISE WARNING 'fn_dispatch_cognitive_on_timeline: %', SQLERRM;
  RETURN NEW;
END;
$fn$;