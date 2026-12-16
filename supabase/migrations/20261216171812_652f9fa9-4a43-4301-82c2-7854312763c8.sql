CREATE TABLE public.lead_wa_photos (
  lead_id uuid PRIMARY KEY REFERENCES public.lia_attendances(id) ON DELETE CASCADE,
  storage_path text,
  found boolean NOT NULL DEFAULT false,
  source_instance text,
  checked_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_wa_photos_found_idx ON public.lead_wa_photos (found) WHERE found;
GRANT ALL ON public.lead_wa_photos TO service_role;
ALTER TABLE public.lead_wa_photos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role manages lead photos" ON public.lead_wa_photos FOR ALL TO service_role USING (true) WITH CHECK (true);