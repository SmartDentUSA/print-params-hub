CREATE TABLE public.beyond_digital_phone_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id uuid NOT NULL REFERENCES public.smartops_events(id), phone text NOT NULL,
 code_hash text NOT NULL, attempts integer NOT NULL DEFAULT 0, expires_at timestamptz NOT NULL,
 verified_at timestamptz, token_hash text, created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.beyond_digital_phone_sessions TO service_role;
REVOKE ALL ON public.beyond_digital_phone_sessions FROM PUBLIC, anon, authenticated;
ALTER TABLE public.beyond_digital_phone_sessions ENABLE ROW LEVEL SECURITY;
CREATE INDEX beyond_digital_phone_sessions_event_phone ON public.beyond_digital_phone_sessions(event_id,phone,created_at DESC);
CREATE OR REPLACE FUNCTION public.bd_claim_phone_attempt(p_id uuid) RETURNS SETOF public.beyond_digital_phone_sessions LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 UPDATE public.beyond_digital_phone_sessions SET attempts=attempts+1 WHERE id=p_id AND attempts<5 AND verified_at IS NULL AND expires_at>now() RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.bd_claim_phone_attempt(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bd_claim_phone_attempt(uuid) TO service_role;