ALTER TABLE public.crm_ri_meetings
  ADD COLUMN IF NOT EXISTS meeting_type text,
  ADD COLUMN IF NOT EXISTS eligible boolean,
  ADD COLUMN IF NOT EXISTS engine_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS qualification_coverage integer,
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'pendente',
  ADD COLUMN IF NOT EXISTS review_note text,
  ADD COLUMN IF NOT EXISTS reviewed_by text,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS analysis_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS content_hash text GENERATED ALWAYS AS (md5(transcript)) STORED;

ALTER TABLE public.crm_ri_meetings
  ADD CONSTRAINT crm_ri_meetings_review_status_check CHECK (review_status IN ('pendente','aprovada','reprovada'));

CREATE INDEX IF NOT EXISTS crm_ri_meetings_content_hash_idx ON public.crm_ri_meetings (content_hash);
CREATE INDEX IF NOT EXISTS crm_ri_meetings_engine_idx ON public.crm_ri_meetings (engine_version, status);