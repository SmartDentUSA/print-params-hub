-- Reuniões canceladas na agenda: a atividade guarda quando e por quê (o histórico é preservado).
ALTER TABLE public.crm_activities ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE public.crm_activities ADD COLUMN IF NOT EXISTS cancel_reason text;

-- Fila da análise automática do Revenue Intelligence (uma tentativa por vez, tentativas limitadas).
ALTER TABLE public.crm_ri_meetings ADD COLUMN IF NOT EXISTS auto_status text;
ALTER TABLE public.crm_ri_meetings ADD COLUMN IF NOT EXISTS auto_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.crm_ri_meetings ADD COLUMN IF NOT EXISTS auto_next_at timestamptz;
ALTER TABLE public.crm_ri_meetings ADD COLUMN IF NOT EXISTS auto_error text;
CREATE INDEX IF NOT EXISTS crm_ri_meetings_auto_idx ON public.crm_ri_meetings (auto_status, auto_next_at) WHERE auto_status IS NOT NULL;

-- Recomendações geradas pelas reuniões (playbook do SDR, necessidades de conteúdo e conhecimento em revisão).
CREATE TABLE IF NOT EXISTS public.crm_ri_recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  key text NOT NULL,
  product text,
  profile text,
  title text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  frequency integer NOT NULL DEFAULT 0,
  classification text,
  status text NOT NULL DEFAULT 'rascunho',
  version integer NOT NULL DEFAULT 1,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  edited boolean NOT NULL DEFAULT false,
  reviewed_by text,
  reviewed_at timestamptz,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, key)
);
GRANT ALL ON public.crm_ri_recommendations TO service_role;
ALTER TABLE public.crm_ri_recommendations ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS crm_ri_recommendations_kind_idx ON public.crm_ri_recommendations (kind, status);

CREATE OR REPLACE FUNCTION public.fn_crm_ri_recommendations_validate() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.kind NOT IN ('playbook', 'marketing', 'knowledge') THEN RAISE EXCEPTION 'kind inválido: %', NEW.kind; END IF;
  IF NEW.status NOT IN ('rascunho', 'em_revisao', 'aprovada', 'publicada', 'arquivada', 'rejeitada') THEN RAISE EXCEPTION 'status inválido: %', NEW.status; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_crm_ri_recommendations_validate ON public.crm_ri_recommendations;
CREATE TRIGGER trg_crm_ri_recommendations_validate BEFORE INSERT OR UPDATE ON public.crm_ri_recommendations FOR EACH ROW EXECUTE FUNCTION public.fn_crm_ri_recommendations_validate();