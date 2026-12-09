-- Senhas da equipe (Team Members) para o login por celular. Só o servidor lê e grava.
CREATE TABLE public.team_member_credentials (
  team_member_id uuid PRIMARY KEY REFERENCES public.team_members(id) ON DELETE CASCADE,
  password_hash text NOT NULL,
  must_change boolean NOT NULL DEFAULT true,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  changed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.team_member_credentials TO service_role;
ALTER TABLE public.team_member_credentials ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service only" ON public.team_member_credentials FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Senha inicial (troca obrigatória no primeiro acesso).
CREATE OR REPLACE FUNCTION public.fn_team_password_reset(p_member uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, extensions AS $$
  INSERT INTO public.team_member_credentials (team_member_id, password_hash, must_change)
  VALUES (p_member, extensions.crypt('mudar@123', extensions.gen_salt('bf', 10)), true)
  ON CONFLICT (team_member_id) DO UPDATE
    SET password_hash = EXCLUDED.password_hash, must_change = true, failed_attempts = 0,
        locked_until = NULL, changed_at = NULL, updated_at = now();
$$;

CREATE OR REPLACE FUNCTION public.fn_team_password_set(p_member uuid, p_password text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, extensions AS $$
  INSERT INTO public.team_member_credentials (team_member_id, password_hash, must_change, changed_at)
  VALUES (p_member, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), false, now())
  ON CONFLICT (team_member_id) DO UPDATE
    SET password_hash = EXCLUDED.password_hash, must_change = false, failed_attempts = 0,
        locked_until = NULL, changed_at = now(), updated_at = now();
$$;

-- Confere a senha: 'ok' | 'must_change' | 'invalid' | 'locked'. 10 erros seguidos bloqueiam por 10 minutos.
CREATE OR REPLACE FUNCTION public.fn_team_password_verify(p_member uuid, p_password text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE c public.team_member_credentials%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.team_member_credentials WHERE team_member_id = p_member FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.fn_team_password_reset(p_member);
    SELECT * INTO c FROM public.team_member_credentials WHERE team_member_id = p_member FOR UPDATE;
  END IF;
  IF c.locked_until IS NOT NULL AND c.locked_until > now() THEN RETURN 'locked'; END IF;
  IF extensions.crypt(coalesce(p_password, ''), c.password_hash) = c.password_hash THEN
    UPDATE public.team_member_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE team_member_id = p_member;
    RETURN CASE WHEN c.must_change THEN 'must_change' ELSE 'ok' END;
  END IF;
  UPDATE public.team_member_credentials
     SET failed_attempts = CASE WHEN failed_attempts + 1 >= 10 THEN 0 ELSE failed_attempts + 1 END,
         locked_until = CASE WHEN failed_attempts + 1 >= 10 THEN now() + interval '10 minutes' ELSE NULL END,
         updated_at = now()
   WHERE team_member_id = p_member;
  RETURN 'invalid';
END $$;

REVOKE ALL ON FUNCTION public.fn_team_password_reset(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_team_password_set(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_team_password_verify(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_team_password_reset(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_team_password_set(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_team_password_verify(uuid, text) TO service_role;

-- Novo membro da equipe já nasce com a senha inicial.
CREATE OR REPLACE FUNCTION public.fn_team_member_default_password()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
BEGIN
  PERFORM public.fn_team_password_reset(NEW.id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_team_member_default_password() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_team_member_default_password AFTER INSERT ON public.team_members
  FOR EACH ROW EXECUTE FUNCTION public.fn_team_member_default_password();

-- Senha inicial para todos os membros atuais.
SELECT public.fn_team_password_reset(id) FROM public.team_members;