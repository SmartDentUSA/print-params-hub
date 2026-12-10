ALTER TABLE public.smartops_events
  ADD COLUMN IF NOT EXISTS speaker_rules jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.smartops_events.speaker_rules IS
  'Regras do autoagendamento de palestrantes: gap_minutes, duration_minutes (null = palestrante escolhe), presentation_type (uso interno), seating (aberto|reservado|ambos), reserved_seats, language.';