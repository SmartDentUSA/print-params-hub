CREATE TABLE public.crm_agents (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name text NOT NULL,
  assistant_name text NOT NULL,
  personality text,
  welcome_message text,
  company_name text,
  company_description text,
  instructions text,
  is_active boolean NOT NULL DEFAULT false,
  is_default boolean NOT NULL DEFAULT false,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  tools jsonb NOT NULL DEFAULT '{}'::jsonb,
  followup jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.crm_agents TO service_role;
ALTER TABLE public.crm_agents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_agents service only" ON public.crm_agents FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE UNIQUE INDEX crm_agents_one_default ON public.crm_agents (is_default) WHERE is_default;
CREATE TRIGGER trg_crm_agents_touch BEFORE UPDATE ON public.crm_agents FOR EACH ROW EXECUTE FUNCTION public.fn_crm_touch();