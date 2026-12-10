ALTER TABLE public.crm_ri_meetings
  ADD COLUMN IF NOT EXISTS chars integer GENERATED ALWAYS AS (length(transcript)) STORED;