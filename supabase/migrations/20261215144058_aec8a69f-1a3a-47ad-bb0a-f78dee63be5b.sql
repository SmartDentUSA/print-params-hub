CREATE SEQUENCE IF NOT EXISTS public.clinical_case_code_seq START 1;

CREATE TABLE IF NOT EXISTS public.clinical_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_code TEXT NOT NULL UNIQUE DEFAULT ('CC-' || lpad(nextval('public.clinical_case_code_seq')::text, 6, '0')),
  title TEXT NOT NULL DEFAULT '',
  slug TEXT UNIQUE,
  mode TEXT NOT NULL DEFAULT 'completo',
  origin TEXT NOT NULL DEFAULT 'conteudos',
  specialty TEXT,
  complementary_specialties TEXT[] NOT NULL DEFAULT '{}',
  clinical_application TEXT,
  procedure_name TEXT,
  region TEXT,
  teeth TEXT,
  arch TEXT,
  patient_age_range TEXT,
  sessions INTEGER,
  clinical_status TEXT NOT NULL DEFAULT 'concluido',
  editorial_status TEXT NOT NULL DEFAULT 'rascunho',
  event_id UUID,
  language TEXT NOT NULL DEFAULT 'pt',
  dates JSONB NOT NULL DEFAULT '{}'::jsonb,
  initial JSONB NOT NULL DEFAULT '{}'::jsonb,
  planning JSONB NOT NULL DEFAULT '{}'::jsonb,
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  conclusion JSONB NOT NULL DEFAULT '{}'::jsonb,
  authorizations JSONB NOT NULL DEFAULT '{}'::jsonb,
  seo JSONB NOT NULL DEFAULT '{}'::jsonb,
  faqs JSONB NOT NULL DEFAULT '[]'::jsonb,
  cover JSONB NOT NULL DEFAULT '{}'::jsonb,
  drive JSONB NOT NULL DEFAULT '{}'::jsonb,
  knowledge_content_id UUID,
  first_published_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  is_test BOOLEAN NOT NULL DEFAULT false,
  created_by UUID,
  created_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clinical_case_authors (
  case_id UUID NOT NULL REFERENCES public.clinical_cases(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES public.lia_attendances(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'autor_principal',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, lead_id)
);

CREATE TABLE IF NOT EXISTS public.clinical_case_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.clinical_cases(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL DEFAULT '',
  executed_on TEXT,
  objective TEXT,
  description TEXT,
  procedure_done TEXT,
  responsible TEXT,
  products JSONB NOT NULL DEFAULT '[]'::jsonb,
  technical_parameters TEXT,
  execution_time TEXT,
  notes TEXT,
  drive_folder_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clinical_case_followups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.clinical_cases(id) ON DELETE CASCADE,
  evaluated_on TEXT NOT NULL,
  condition TEXT,
  description TEXT,
  aspects JSONB NOT NULL DEFAULT '{}'::jsonb,
  events TEXT[] NOT NULL DEFAULT '{}',
  events_description TEXT,
  limitations TEXT,
  next_followup_on TEXT,
  editorial_status TEXT NOT NULL DEFAULT 'rascunho',
  drive_folder_id TEXT,
  created_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clinical_case_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.clinical_cases(id) ON DELETE CASCADE,
  section TEXT NOT NULL,
  step_id UUID REFERENCES public.clinical_case_steps(id) ON DELETE SET NULL,
  followup_id UUID REFERENCES public.clinical_case_followups(id) ON DELETE SET NULL,
  view_type TEXT NOT NULL DEFAULT 'outra',
  is_primary BOOLEAN NOT NULL DEFAULT false,
  position INTEGER NOT NULL DEFAULT 1,
  taken_on TEXT,
  caption TEXT,
  description TEXT,
  alt_text TEXT,
  original_filename TEXT NOT NULL,
  optimized_filename TEXT,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  storage_path TEXT NOT NULL,
  public_url TEXT,
  authorized BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'pending',
  drive_file_id TEXT,
  drive_folder_id TEXT,
  drive_status TEXT NOT NULL DEFAULT 'pendente',
  drive_error TEXT,
  uploaded_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clinical_case_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.clinical_cases(id) ON DELETE CASCADE,
  actor_email TEXT,
  action TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clinical_professional_folders (
  lead_id UUID PRIMARY KEY REFERENCES public.lia_attendances(id) ON DELETE CASCADE,
  folder_name TEXT NOT NULL,
  business_id TEXT,
  drive_folder_id TEXT NOT NULL,
  cases_folder_id TEXT,
  beyond_folder_id TEXT,
  pending TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_clinical_cases_updated ON public.clinical_cases (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_clinical_cases_status ON public.clinical_cases (editorial_status);
CREATE INDEX IF NOT EXISTS idx_clinical_case_authors_lead ON public.clinical_case_authors (lead_id);
CREATE INDEX IF NOT EXISTS idx_clinical_case_steps_case ON public.clinical_case_steps (case_id, position);
CREATE INDEX IF NOT EXISTS idx_clinical_case_followups_case ON public.clinical_case_followups (case_id, evaluated_on);
CREATE INDEX IF NOT EXISTS idx_clinical_case_media_case ON public.clinical_case_media (case_id, section, position);
CREATE INDEX IF NOT EXISTS idx_clinical_case_history_case ON public.clinical_case_history (case_id, created_at DESC);

GRANT USAGE, SELECT ON SEQUENCE public.clinical_case_code_seq TO service_role;
REVOKE ALL ON public.clinical_cases, public.clinical_case_authors, public.clinical_case_steps, public.clinical_case_followups, public.clinical_case_media, public.clinical_case_history, public.clinical_professional_folders FROM anon, authenticated;
GRANT ALL ON public.clinical_cases, public.clinical_case_authors, public.clinical_case_steps, public.clinical_case_followups, public.clinical_case_media, public.clinical_case_history, public.clinical_professional_folders TO service_role;

ALTER TABLE public.clinical_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinical_case_authors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinical_case_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinical_case_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinical_case_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinical_case_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinical_professional_folders ENABLE ROW LEVEL SECURITY;