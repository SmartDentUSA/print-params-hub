CREATE TABLE public.crm_omie_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id uuid NOT NULL UNIQUE,
  proposal_id uuid NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','done','error')),
  omie_client_code bigint,
  omie_order_code bigint,
  omie_order_number text,
  attempts integer NOT NULL DEFAULT 0,
  locked_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX crm_omie_exports_proposal_idx ON public.crm_omie_exports(proposal_id);
CREATE INDEX crm_omie_exports_status_idx ON public.crm_omie_exports(status, locked_at);

GRANT ALL ON public.crm_omie_exports TO service_role;

ALTER TABLE public.crm_omie_exports ENABLE ROW LEVEL SECURITY;

CREATE POLICY crm_omie_exports_service ON public.crm_omie_exports
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TRIGGER trg_crm_omie_exports_touch
  BEFORE UPDATE ON public.crm_omie_exports
  FOR EACH ROW EXECUTE FUNCTION public.fn_crm_touch();

COMMENT ON TABLE public.crm_omie_exports IS 'Controle idempotente do Ganho no CRM para cliente/pedido na Omie; service-only.';
COMMENT ON COLUMN public.crm_omie_exports.idempotency_key IS 'Código de integração único enviado à Omie: CRM:<uuid do negócio>.';