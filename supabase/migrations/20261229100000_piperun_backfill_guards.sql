-- Carga histórica do PipeRun: um negócio antigo nunca muda a situação atual do lead,
-- nunca une pessoas pelo telefone e nunca dispara aviso, verificação ou evento de compra.
CREATE OR REPLACE FUNCTION public.fn_piperun_mirror_is_backfill(p_deal text, p_history jsonb DEFAULT NULL, p_lead uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$
  SELECT EXISTS (
    SELECT 1 FROM piperun_mirror_backfill_queue q
     WHERE q.status = 'processing' AND q.claimed_at > now() - interval '10 minutes'
       AND (q.piperun_deal_id = p_deal
            OR (jsonb_typeof(p_history) = 'array' AND p_history @> jsonb_build_array(jsonb_build_object('deal_id', q.piperun_deal_id)))
            OR (p_lead IS NOT NULL AND EXISTS (
                  SELECT 1 FROM lia_attendances l
                   WHERE l.id = p_lead AND l.piperun_deals_history @> jsonb_build_array(jsonb_build_object('deal_id', q.piperun_deal_id))))))
$f$;
REVOKE ALL ON FUNCTION public.fn_piperun_mirror_is_backfill(text, jsonb, uuid) FROM PUBLIC, anon;
-- authenticated: os gatilhos sem SECURITY DEFINER rodam como o administrador que edita a ficha.
GRANT EXECUTE ON FUNCTION public.fn_piperun_mirror_is_backfill(text, jsonb, uuid) TO authenticated, service_role;

DO $guard$
DECLARE r record; def text; v_new text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('tg_lia_sync_won_from_history',     'public.fn_piperun_mirror_is_backfill(NULL, NEW.piperun_deals_history)'),
    ('auto_dedup_by_phone',              'public.fn_piperun_mirror_is_backfill(NEW.piperun_id)'),
    ('fn_trigger_lead_welcome_imediato', 'public.fn_piperun_mirror_is_backfill(NEW.piperun_id)'),
    ('fn_trigger_seller_briefing',       'public.fn_piperun_mirror_is_backfill(NEW.piperun_id)'),
    ('fn_queue_wa_verify',               'public.fn_piperun_mirror_is_backfill(NEW.piperun_id)'),
    ('fn_enqueue_wa_contact_sync',       'public.fn_piperun_mirror_is_backfill(NEW.piperun_id)'),
    ('fn_propagate_deal_status_to_lead', 'public.fn_piperun_mirror_is_backfill(NEW.piperun_deal_id, NULL, NEW.lead_id)'),
    ('fn_trigger_meta_capi_purchase',    'public.fn_piperun_mirror_is_backfill(NEW.piperun_deal_id, NULL, NEW.lead_id)'),
    ('fn_platform_plan_on_piperun_ganha','public.fn_piperun_mirror_is_backfill(NEW.piperun_deal_id, NULL, NEW.lead_id)')
  ) v(fn, cond) LOOP
    SELECT pg_get_functiondef(p.oid) INTO def FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.fn AND p.pronargs = 0;
    IF def IS NULL THEN RAISE EXCEPTION 'Função ausente: %', r.fn; END IF;
    CONTINUE WHEN position('fn_piperun_mirror_is_backfill' IN def) > 0;
    v_new := regexp_replace(def, '\mBEGIN\M', 'BEGIN' || E'\n  IF ' || r.cond || ' THEN RETURN NEW; END IF;');
    IF v_new = def THEN RAISE EXCEPTION 'Guarda não aplicada: %', r.fn; END IF;
    EXECUTE v_new;
  END LOOP;
END $guard$;
