CREATE TABLE public.crm_proposal_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  payment_terms jsonb,
  freight_type text,
  freight_value numeric NOT NULL DEFAULT 0,
  valid_days integer,
  intro_text text,
  terms_text text,
  notes text,
  created_by uuid,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.crm_proposal_templates TO authenticated;
GRANT ALL ON public.crm_proposal_templates TO service_role;
ALTER TABLE public.crm_proposal_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY crm_proposal_templates_admin_read ON public.crm_proposal_templates FOR SELECT TO authenticated USING (public.is_admin((SELECT auth.uid())));
CREATE POLICY crm_proposal_templates_service ON public.crm_proposal_templates FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE TRIGGER trg_crm_proposal_templates_touch BEFORE UPDATE ON public.crm_proposal_templates FOR EACH ROW EXECUTE FUNCTION public.fn_crm_touch();

ALTER TABLE public.crm_proposals
  ADD COLUMN intro_text text,
  ADD COLUMN terms_text text,
  ADD COLUMN template_name text;

DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.fn_crm_dashboard(boolean, integer, text, timestamptz, timestamptz, timestamptz, integer, text)'::regprocedure);
  n := replace(d, $a$'lost', lost_n, 'created', created_n)$a$, $a$'lost', lost_n, 'lost_value', lost_v, 'created', created_n)$a$);
  n := replace(n, $a$count(*) FILTER (WHERE created_at >= p_from AND created_at < p_to) created_n$a$,
                  $a$count(*) FILTER (WHERE created_at >= p_from AND created_at < p_to) created_n,
                  coalesce(sum(value) FILTER (WHERE status = 'perdida' AND closed_at >= p_from AND closed_at < p_to), 0) lost_v$a$);
  n := replace(n, 'ORDER BY 3 DESC, 2 DESC LIMIT 20', 'ORDER BY 3 DESC, 2 DESC LIMIT 300');
  IF n = d OR position('lost_v' in n) = 0 OR position('LIMIT 300' in n) = 0 THEN RAISE EXCEPTION 'fn_crm_dashboard: trecho esperado não encontrado'; END IF;
  EXECUTE n;
END $do$;