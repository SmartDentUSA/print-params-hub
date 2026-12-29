-- Negócio antigo que vira "ganha" só porque a carga atualizou o espelho não inicia fluxo de e-mail.
CREATE OR REPLACE FUNCTION public.trg_email_flow_from_deal()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF public.fn_piperun_mirror_is_backfill(NEW.piperun_deal_id::text) THEN RETURN NEW; END IF;
  IF NEW.lead_id IS NOT NULL AND NEW.status = 'ganha' AND OLD.status IS DISTINCT FROM 'ganha' THEN
    PERFORM public.fn_email_flow_fire('deal_won', NEW.lead_id, jsonb_build_object('pipeline', NEW.pipeline_name, 'stage', NEW.stage_name, 'deal_id', NEW.piperun_deal_id), coalesce(NEW.piperun_deal_id::text, NEW.id::text));
  END IF;
  RETURN NEW;
END $function$;
