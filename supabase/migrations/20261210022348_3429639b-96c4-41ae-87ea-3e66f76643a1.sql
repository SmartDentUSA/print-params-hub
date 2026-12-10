ALTER TABLE public.crm_proposals
  ADD COLUMN IF NOT EXISTS public_token text,
  ADD COLUMN IF NOT EXISTS seller jsonb,
  ADD COLUMN IF NOT EXISTS sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS first_opened_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_opened_at timestamptz,
  ADD COLUMN IF NOT EXISTS open_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS responded_at timestamptz,
  ADD COLUMN IF NOT EXISTS response_note text,
  ADD COLUMN IF NOT EXISTS accepted_name text,
  ADD COLUMN IF NOT EXISTS accepted_ip text,
  ADD COLUMN IF NOT EXISTS accepted_user_agent text,
  ADD COLUMN IF NOT EXISTS accepted_text_hash text;

CREATE UNIQUE INDEX IF NOT EXISTS crm_proposals_public_token_key ON public.crm_proposals(public_token) WHERE public_token IS NOT NULL;

ALTER TABLE public.crm_proposals DROP CONSTRAINT IF EXISTS crm_proposals_status_check;
ALTER TABLE public.crm_proposals ADD CONSTRAINT crm_proposals_status_check
  CHECK (status IN ('emitida','enviada','visualizada','assinada','alteracao_solicitada','recusada','cancelada'));

COMMENT ON COLUMN public.crm_proposals.public_token IS 'Token do link público da proposta (cliente abre, aceita, pede alteração ou recusa).';
COMMENT ON COLUMN public.crm_proposals.accepted_text_hash IS 'SHA-256 do conteúdo da proposta no momento do aceite.';