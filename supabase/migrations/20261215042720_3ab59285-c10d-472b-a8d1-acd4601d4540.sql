CREATE TABLE public.beyond_digital_settings (
  event_id uuid PRIMARY KEY REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  published boolean NOT NULL DEFAULT false,
  homologated_at timestamptz,
  homologated_by uuid,
  homologated_by_email text,
  max_files integer NOT NULL DEFAULT 10,
  photo_max_mb integer NOT NULL DEFAULT 15,
  video_max_mb integer NOT NULL DEFAULT 200,
  drive_folder_id text,
  share_short_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.beyond_digital_settings TO service_role;
ALTER TABLE public.beyond_digital_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.beyond_digital_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL UNIQUE,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'aprovado', 'substituido')),
  approved_at timestamptz,
  approved_by uuid,
  approved_by_email text,
  created_by_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.beyond_digital_terms TO service_role;
ALTER TABLE public.beyond_digital_terms ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.beyond_digital_members (
  lead_id uuid PRIMARY KEY REFERENCES public.lia_attendances(id) ON DELETE CASCADE,
  first_event_id uuid REFERENCES public.smartops_events(id) ON DELETE SET NULL,
  joined_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.beyond_digital_members TO service_role;
ALTER TABLE public.beyond_digital_members ENABLE ROW LEVEL SECURITY;
CREATE INDEX beyond_digital_members_event_idx ON public.beyond_digital_members (first_event_id);

CREATE TABLE public.beyond_digital_participations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.lia_attendances(id) ON DELETE CASCADE,
  participant_name text NOT NULL,
  participant_phone text,
  participant_email text,
  identity_match text NOT NULL CHECK (identity_match IN ('telefone_e_email', 'telefone', 'email', 'novo')),
  story text,
  term_id uuid NOT NULL REFERENCES public.beyond_digital_terms(id),
  term_version integer NOT NULL,
  consent_at timestamptz NOT NULL DEFAULT now(),
  consent_purpose text NOT NULL DEFAULT 'Comunicação institucional, divulgação, educação e promoção da comunidade BEYOND DIGITAL',
  consent_ip_hash text,
  consent_revoked_at timestamptz,
  consent_revoked_reason text,
  consent_revoked_by_email text,
  status text NOT NULL DEFAULT 'recebida' CHECK (status IN ('recebida', 'em_analise', 'aprovada', 'recusada')),
  curation_note text,
  curated_at timestamptz,
  curated_by_email text,
  drive_folder_id text,
  drive_folder_url text,
  is_preview boolean NOT NULL DEFAULT false,
  utm_source text, utm_medium text, utm_campaign text, utm_content text, utm_term text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.beyond_digital_participations TO service_role;
ALTER TABLE public.beyond_digital_participations ENABLE ROW LEVEL SECURITY;
CREATE INDEX beyond_digital_participations_event_idx ON public.beyond_digital_participations (event_id, created_at DESC);
CREATE INDEX beyond_digital_participations_lead_idx ON public.beyond_digital_participations (lead_id);
CREATE INDEX beyond_digital_participations_term_idx ON public.beyond_digital_participations (term_id);

CREATE TABLE public.beyond_digital_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participation_id uuid NOT NULL REFERENCES public.beyond_digital_participations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('photo', 'video')),
  original_filename text NOT NULL,
  generated_filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL,
  drive_folder_id text NOT NULL,
  drive_file_id text,
  drive_web_view_link text,
  resumable_session_uri text,
  bytes_uploaded bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'uploading', 'completed', 'cancelled')),
  curation text NOT NULL DEFAULT 'pendente' CHECK (curation IN ('pendente', 'aprovada', 'recusada')),
  selected boolean NOT NULL DEFAULT false,
  curated_at timestamptz,
  curated_by_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.beyond_digital_media TO service_role;
ALTER TABLE public.beyond_digital_media ENABLE ROW LEVEL SECURITY;
CREATE INDEX beyond_digital_media_participation_idx ON public.beyond_digital_media (participation_id);

-- Evento de lançamento: CIOSP 2027 (não publicado). Termo proposto entra como rascunho.
INSERT INTO public.beyond_digital_settings (event_id)
SELECT id FROM public.smartops_events WHERE id = '1987fd7b-7a9f-4e57-975f-b3330ae3a133'
ON CONFLICT DO NOTHING;

INSERT INTO public.beyond_digital_terms (version, body, status, created_by_email) VALUES (1,
'Autorizo, de forma livre e voluntária, a Smart Dent a utilizar as fotografias, os vídeos, os depoimentos, minha imagem, voz e identificação profissional disponibilizados no âmbito do movimento BEYOND DIGITAL, para fins de comunicação institucional, divulgação, educação e promoção da comunidade, em canais físicos e digitais, nacionais e internacionais.

Declaro possuir autorização das demais pessoas identificáveis nos materiais enviados, quando aplicável.

Estou ciente de que esta autorização é gratuita e poderá ser revogada mediante solicitação à Smart Dent, observadas as limitações relativas aos materiais anteriormente divulgados e às obrigações legais aplicáveis.',
'rascunho', 'texto proposto em 14/12/2026, aguardando validação jurídica')
ON CONFLICT DO NOTHING;