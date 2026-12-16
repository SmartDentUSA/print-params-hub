CREATE TABLE public.crm_wa_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  account_id text NOT NULL,
  profile_id text NOT NULL,
  account_label text,
  template_name text NOT NULL,
  language text NOT NULL,
  variable_map jsonb NOT NULL DEFAULT '[]'::jsonb,
  header_type text NOT NULL DEFAULT 'NONE',
  header_media_url text,
  body_text text NOT NULL DEFAULT '',
  footer_text text,
  buttons jsonb NOT NULL DEFAULT '[]'::jsonb,
  button_links jsonb NOT NULL DEFAULT '{}'::jsonb,
  button_replies jsonb NOT NULL DEFAULT '{}'::jsonb,
  per_hour integer,
  per_day integer,
  cost_per_message numeric,
  event_id uuid,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.crm_wa_templates TO service_role;
ALTER TABLE public.crm_wa_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_wa_templates service only" ON public.crm_wa_templates FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE INDEX crm_wa_templates_active_idx ON public.crm_wa_templates (is_active, created_at DESC);

ALTER TABLE public.wa_button_reply_rules ADD COLUMN IF NOT EXISTS crm jsonb;
CREATE INDEX IF NOT EXISTS wa_button_reply_rules_crm_template_idx ON public.wa_button_reply_rules ((crm->>'template_id')) WHERE crm IS NOT NULL;
CREATE INDEX IF NOT EXISTS wa_button_reply_log_rule_idx ON public.wa_button_reply_log (rule_id);
CREATE INDEX IF NOT EXISTS campaign_sessions_crm_dispatch_idx ON public.campaign_sessions ((results->'crm_dispatch'->>'template_id')) WHERE results ? 'crm_dispatch';

-- Público do disparo pelo CRM: negócios em aberto do funil (e etapas), mesmo filtro de dono do funil,
-- um lead canônico por vez, sem quem não pode receber contato.
CREATE OR REPLACE FUNCTION public.fn_crm_wa_dispatch_audience(
  p_pipeline integer, p_stage_uuids uuid[], p_all boolean, p_owner_id integer, p_owner_name text)
RETURNS TABLE(lead_id uuid)
LANGUAGE sql STABLE SET search_path TO 'public'
AS $$
WITH stage_map AS MATERIALIZED (
  SELECT x.stage_id, x.stage_name, public.fn_crm_resolve_stage(p_pipeline, x.stage_id, x.stage_name) AS stage_uuid
  FROM (SELECT DISTINCT d.stage_id, d.stage_name FROM public.deals d
        WHERE d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false) x
),
picked AS (
  SELECT d.lead_id
  FROM public.deals d
  LEFT JOIN stage_map sm ON coalesce(sm.stage_id, -1) = coalesce(d.stage_id, -1)
                        AND coalesce(sm.stage_name, chr(1)) = coalesce(d.stage_name, chr(1))
  WHERE d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
    AND d.lead_id IS NOT NULL
    AND (p_all
         OR (p_owner_id IS NOT NULL AND d.owner_id = p_owner_id)
         OR (d.owner_id IS NULL AND nullif(btrim(coalesce(p_owner_name, '')), '') IS NOT NULL
             AND public.fn_crm_norm(d.owner_name) = public.fn_crm_norm(p_owner_name)))
    AND (p_stage_uuids IS NULL OR sm.stage_uuid = ANY (p_stage_uuids))
)
SELECT DISTINCT lc.id
FROM picked p
JOIN public.lia_attendances l ON l.id = p.lead_id
JOIN public.lia_attendances lc ON lc.id = coalesce(l.merged_into, l.id) AND lc.merged_into IS NULL
WHERE coalesce(lc.do_not_contact, false) = false
  AND coalesce(lc.whatsapp_opt_out, false) = false
  AND nullif(btrim(coalesce(lc.telefone_normalized, lc.telefone_raw, '')), '') IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.wa_official_sair_leads s WHERE s.lead_id = lc.id);
$$;
REVOKE ALL ON FUNCTION public.fn_crm_wa_dispatch_audience(integer, uuid[], boolean, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_crm_wa_dispatch_audience(integer, uuid[], boolean, integer, text) TO service_role;

-- Indicadores por modelo: enviados e lidos (registro de envio) e toques nos dois botões.
CREATE OR REPLACE FUNCTION public.fn_crm_wa_template_stats(p_seller uuid DEFAULT NULL)
RETURNS TABLE(template_id uuid, sent bigint, read_count bigint, sdr_clicks bigint, seller_clicks bigint)
LANGUAGE sql STABLE SET search_path TO 'public'
AS $$
SELECT t.id, coalesce(s.sent, 0), coalesce(s.read_count, 0), coalesce(b.sdr, 0), coalesce(b.seller, 0)
FROM public.crm_wa_templates t
LEFT JOIN LATERAL (
  SELECT count(*) FILTER (WHERE l.status <> 'failed' AND l.sent_at IS NOT NULL) AS sent,
         count(*) FILTER (WHERE l.opened_at IS NOT NULL) AS read_count
  FROM public.campaign_sessions cs
  JOIN public.campaign_send_log l ON l.campaign_id = cs.id
  WHERE cs.results ? 'crm_dispatch'
    AND cs.results->'crm_dispatch'->>'template_id' = t.id::text
    AND (p_seller IS NULL OR cs.results->'crm_dispatch'->>'seller_member_id' = p_seller::text)
) s ON true
LEFT JOIN LATERAL (
  SELECT count(DISTINCT coalesce(g.lead_id::text, g.phone)) FILTER (WHERE g.button_key = 'crm_sdr') AS sdr,
         count(DISTINCT coalesce(g.lead_id::text, g.phone)) FILTER (WHERE g.button_key = 'crm_seller') AS seller
  FROM public.wa_button_reply_rules r
  JOIN public.wa_button_reply_log g ON g.rule_id = r.id
  WHERE r.crm IS NOT NULL AND coalesce(r.is_test, false) = false
    AND r.crm->>'template_id' = t.id::text
    AND (p_seller IS NULL OR r.crm->>'seller_member_id' = p_seller::text)
) b ON true;
$$;
REVOKE ALL ON FUNCTION public.fn_crm_wa_template_stats(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_crm_wa_template_stats(uuid) TO service_role;