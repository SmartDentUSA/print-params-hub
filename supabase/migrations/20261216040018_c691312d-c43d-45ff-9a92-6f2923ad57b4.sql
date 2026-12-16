CREATE TABLE public.lead_assignment_runs (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  lead_id uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  http_status integer,
  flow text,
  owner_name text,
  owner_id text,
  deal_id text
);
GRANT ALL ON public.lead_assignment_runs TO service_role;
ALTER TABLE public.lead_assignment_runs ENABLE ROW LEVEL SECURITY;
CREATE INDEX lead_assignment_runs_lead_started_idx ON public.lead_assignment_runs (lead_id, started_at DESC);