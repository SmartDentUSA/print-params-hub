ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS crm_contract_entity text;
ALTER TABLE public.deals DROP CONSTRAINT IF EXISTS deals_crm_contract_entity_chk;
ALTER TABLE public.deals ADD CONSTRAINT deals_crm_contract_entity_chk CHECK (crm_contract_entity IS NULL OR crm_contract_entity IN ('pf','pj'));

CREATE TABLE public.crm_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  number text GENERATED ALWAYS AS ('SD-' || lpad(seq::text, 6, '0')) STORED,
  deal_id uuid NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  lead_id uuid,
  status text NOT NULL DEFAULT 'emitida' CHECK (status IN ('emitida','enviada','assinada','cancelada')),
  contract_entity text NOT NULL CHECK (contract_entity IN ('pf','pj')),
  party jsonb NOT NULL DEFAULT '{}'::jsonb,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  totals jsonb NOT NULL DEFAULT '{}'::jsonb,
  payment_method text,
  installments integer,
  freight_type text,
  valid_until date,
  notes text,
  price_table_id uuid,
  price_table_name text,
  file_id uuid REFERENCES public.crm_deal_files(id) ON DELETE SET NULL,
  created_by uuid,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_proposals_deal_idx ON public.crm_proposals(deal_id, created_at DESC);

GRANT SELECT ON public.crm_proposals TO authenticated;
GRANT ALL ON public.crm_proposals TO service_role;

ALTER TABLE public.crm_proposals ENABLE ROW LEVEL SECURITY;

CREATE POLICY crm_proposals_admin_read ON public.crm_proposals FOR SELECT TO authenticated USING (is_admin((SELECT auth.uid())));
CREATE POLICY crm_proposals_service ON public.crm_proposals FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TRIGGER trg_crm_proposals_touch BEFORE UPDATE ON public.crm_proposals FOR EACH ROW EXECUTE FUNCTION public.fn_crm_touch();