ALTER TABLE public.beyond_digital_participations
  ADD COLUMN case_planning text,
  ADD COLUMN case_workflow_stage text;

ALTER TABLE public.beyond_digital_media
  ADD COLUMN purpose text NOT NULL DEFAULT 'community' CHECK (purpose IN ('community', 'case_before', 'case_after'));