CREATE TABLE public.crm_ri_meetings (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  source text NOT NULL CHECK (source IN ('upload','historico','meet')),
  source_ref text NOT NULL,
  title text NOT NULL,
  happened_at timestamptz,
  transcript text NOT NULL,
  lead_id uuid,
  deal_id uuid,
  team_member_id uuid,
  seller_name text,
  client_name text,
  link_status text NOT NULL DEFAULT 'pendente' CHECK (link_status IN ('pendente','sugerido','confirmado')),
  status text NOT NULL DEFAULT 'importada' CHECK (status IN ('importada','analisando','analisada','erro')),
  analysis jsonb,
  lead_score integer,
  seller_score integer,
  interest text,
  rag_sources jsonb,
  model text,
  analyzed_at timestamptz,
  error text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_ref)
);

REVOKE ALL ON public.crm_ri_meetings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.crm_ri_meetings TO service_role;

ALTER TABLE public.crm_ri_meetings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "crm_ri_meetings service only" ON public.crm_ri_meetings
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE INDEX crm_ri_meetings_status_idx ON public.crm_ri_meetings (status, happened_at DESC NULLS LAST);
CREATE INDEX crm_ri_meetings_seller_idx ON public.crm_ri_meetings (team_member_id);
CREATE INDEX crm_ri_meetings_lead_idx ON public.crm_ri_meetings (lead_id);
CREATE INDEX crm_ri_meetings_deal_idx ON public.crm_ri_meetings (deal_id);

CREATE OR REPLACE FUNCTION public.fn_crm_ri_meetings_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
REVOKE ALL ON FUNCTION public.fn_crm_ri_meetings_touch() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_crm_ri_meetings_touch BEFORE UPDATE ON public.crm_ri_meetings
  FOR EACH ROW EXECUTE FUNCTION public.fn_crm_ri_meetings_touch();