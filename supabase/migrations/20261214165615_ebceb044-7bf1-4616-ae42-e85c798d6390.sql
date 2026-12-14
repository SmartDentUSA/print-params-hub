CREATE TABLE public.crm_lead_summaries (
  lead_id uuid PRIMARY KEY REFERENCES public.lia_attendances(id) ON DELETE CASCADE,
  content jsonb NOT NULL,
  model text NOT NULL,
  sources jsonb NOT NULL DEFAULT '{}'::jsonb,
  generated_at timestamptz NOT NULL DEFAULT now(),
  generated_by text
);
REVOKE ALL ON public.crm_lead_summaries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.crm_lead_summaries TO service_role;
ALTER TABLE public.crm_lead_summaries ENABLE ROW LEVEL SECURITY;