ALTER TABLE public.smartops_form_landing_pages
  ADD COLUMN IF NOT EXISTS content_i18n jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.smartops_form_landing_pages.content_i18n IS
  'Traduções de apresentação da landing: { en|es: { strings: { "<caminho>": { src, text } }, updated_at } }. Cada texto só é aplicado enquanto src for igual ao texto atual em content.';