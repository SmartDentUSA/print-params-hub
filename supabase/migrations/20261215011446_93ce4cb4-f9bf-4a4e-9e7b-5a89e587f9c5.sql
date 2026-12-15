-- ============ helpers ============
CREATE OR REPLACE FUNCTION public.fn_event_slugify(p text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT nullif(trim(both '-' from regexp_replace(lower(translate(coalesce(p,''),
    'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñºª',
    'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9]+', '-', 'g')), '')
$$;

-- ============ tables ============
CREATE TABLE public.smartops_event_slug_aliases (
  slug text PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX smartops_event_slug_aliases_event_idx ON public.smartops_event_slug_aliases(event_id);
GRANT SELECT ON public.smartops_event_slug_aliases TO authenticated;
GRANT ALL ON public.smartops_event_slug_aliases TO service_role;
ALTER TABLE public.smartops_event_slug_aliases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read event slug aliases" ON public.smartops_event_slug_aliases
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.smartops_event_planning (
  event_id uuid PRIMARY KEY REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  objectives text,
  budget_amount numeric(14,2),
  budget_currency text,
  owners jsonb NOT NULL DEFAULT '[]'::jsonb,
  schedule jsonb NOT NULL DEFAULT '[]'::jsonb,
  resource_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.smartops_event_planning TO authenticated;
GRANT ALL ON public.smartops_event_planning TO service_role;
ALTER TABLE public.smartops_event_planning ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read event planning" ON public.smartops_event_planning
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins insert event planning" ON public.smartops_event_planning
  FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins update event planning" ON public.smartops_event_planning
  FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.smartops_event_phases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  phase_key text NOT NULL,
  position integer NOT NULL,
  status text NOT NULL DEFAULT 'nao_iniciada',
  owners jsonb NOT NULL DEFAULT '[]'::jsonb,
  due_date date,
  pending_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, phase_key)
);
CREATE INDEX smartops_event_phases_event_idx ON public.smartops_event_phases(event_id, position);
GRANT SELECT, UPDATE ON public.smartops_event_phases TO authenticated;
GRANT ALL ON public.smartops_event_phases TO service_role;
ALTER TABLE public.smartops_event_phases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read event phases" ON public.smartops_event_phases
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins update event phases" ON public.smartops_event_phases
  FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.smartops_event_phase_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phase_id uuid NOT NULL REFERENCES public.smartops_event_phases(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  phase_key text NOT NULL,
  change_type text NOT NULL,
  old_values jsonb,
  new_values jsonb,
  changed_by uuid,
  changed_by_email text,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX smartops_event_phase_history_event_idx ON public.smartops_event_phase_history(event_id, changed_at DESC);
CREATE INDEX smartops_event_phase_history_phase_idx ON public.smartops_event_phase_history(phase_id);
GRANT SELECT ON public.smartops_event_phase_history TO authenticated;
GRANT ALL ON public.smartops_event_phase_history TO service_role;
ALTER TABLE public.smartops_event_phase_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read event phase history" ON public.smartops_event_phase_history
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.smartops_event_resource_status (
  event_id uuid NOT NULL REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  resource_key text NOT NULL,
  manual_state text,
  note text,
  set_by uuid,
  set_by_email text,
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, resource_key)
);
GRANT SELECT ON public.smartops_event_resource_status TO authenticated;
GRANT ALL ON public.smartops_event_resource_status TO service_role;
ALTER TABLE public.smartops_event_resource_status ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read event resource status" ON public.smartops_event_resource_status
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.smartops_event_provisioning_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.smartops_events(id) ON DELETE CASCADE,
  run_id uuid,
  resource_key text NOT NULL,
  action text NOT NULL,
  result text NOT NULL,
  detail text,
  error text,
  executed_by uuid,
  executed_by_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX smartops_event_provisioning_log_event_idx ON public.smartops_event_provisioning_log(event_id, created_at DESC);
GRANT SELECT ON public.smartops_event_provisioning_log TO authenticated;
GRANT ALL ON public.smartops_event_provisioning_log TO service_role;
ALTER TABLE public.smartops_event_provisioning_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read event provisioning log" ON public.smartops_event_provisioning_log
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- ============ slug ============
CREATE UNIQUE INDEX smartops_events_slug_unique ON public.smartops_events (lower(slug)) WHERE slug IS NOT NULL AND btrim(slug) <> '';

CREATE OR REPLACE FUNCTION public.fn_event_unique_slug(p_base text, p_event_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE v_base text := trim(both '-' from left(coalesce(p_base, ''), 80)); v_try text; i int := 1;
BEGIN
  IF v_base = '' THEN RETURN NULL; END IF;
  LOOP
    v_try := CASE WHEN i = 1 THEN v_base ELSE v_base || '-' || i END;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM smartops_events WHERE lower(slug) = v_try AND id <> p_event_id)
          AND NOT EXISTS (SELECT 1 FROM smartops_event_slug_aliases WHERE slug = v_try AND event_id <> p_event_id);
    i := i + 1;
    IF i > 200 THEN RETURN NULL; END IF;
  END LOOP;
  RETURN v_try;
END $$;

CREATE OR REPLACE FUNCTION public.fn_event_slug_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.slug IS NULL OR btrim(NEW.slug) = '' THEN
      BEGIN
        NEW.slug := public.fn_event_unique_slug(public.fn_event_slugify(NEW.name), NEW.id);
      EXCEPTION WHEN OTHERS THEN NEW.slug := NULL;
      END;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.slug IS DISTINCT FROM OLD.slug THEN
    IF NEW.slug IS NULL OR btrim(NEW.slug) = '' THEN
      IF OLD.slug IS NOT NULL AND btrim(OLD.slug) <> '' THEN
        RAISE EXCEPTION 'O endereço do evento não pode ficar vazio depois de definido.' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END IF;
    NEW.slug := lower(btrim(NEW.slug));
    IF NEW.slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(NEW.slug) > 120 THEN
      RAISE EXCEPTION 'Endereço inválido: use apenas letras minúsculas, números e hífens.' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM smartops_events WHERE lower(slug) = NEW.slug AND id <> NEW.id) THEN
      RAISE EXCEPTION 'Este endereço já está em uso por outro evento.' USING ERRCODE = '23505';
    END IF;
    IF EXISTS (SELECT 1 FROM smartops_event_slug_aliases WHERE slug = NEW.slug AND event_id <> NEW.id) THEN
      RAISE EXCEPTION 'Este endereço já foi usado por outro evento.' USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.fn_event_slug_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.slug IS DISTINCT FROM OLD.slug THEN
    DELETE FROM smartops_event_slug_aliases WHERE slug = NEW.slug AND event_id = NEW.id;
    IF OLD.slug IS NOT NULL AND btrim(OLD.slug) <> '' THEN
      INSERT INTO smartops_event_slug_aliases(slug, event_id) VALUES (lower(OLD.slug), NEW.id)
      ON CONFLICT (slug) DO NOTHING;
      INSERT INTO smartops_event_provisioning_log(event_id, resource_key, action, result, detail, executed_by, executed_by_email)
      VALUES (NEW.id, 'cadastro', 'slug_change', 'ok', OLD.slug || ' → ' || NEW.slug, auth.uid(), auth.jwt() ->> 'email');
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_event_slug_guard BEFORE INSERT OR UPDATE OF slug ON public.smartops_events
  FOR EACH ROW EXECUTE FUNCTION public.fn_event_slug_guard();
CREATE TRIGGER trg_event_slug_history AFTER UPDATE OF slug ON public.smartops_events
  FOR EACH ROW EXECUTE FUNCTION public.fn_event_slug_history();

-- ============ phases: validation, touch, history ============
CREATE OR REPLACE FUNCTION public.fn_event_phase_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.status NOT IN ('nao_iniciada','em_andamento','concluida','bloqueada') THEN
    RAISE EXCEPTION 'Situação de fase inválida.' USING ERRCODE = '23514';
  END IF;
  IF NEW.phase_key NOT IN ('criacao','planejamento','infraestrutura','programacao','divulgacao','pre_evento','execucao','pos_evento','conversao_comercial','inteligencia_encerramento') THEN
    RAISE EXCEPTION 'Fase inválida.' USING ERRCODE = '23514';
  END IF;
  IF jsonb_typeof(NEW.owners) <> 'array' OR jsonb_typeof(NEW.pending_items) <> 'array' THEN
    RAISE EXCEPTION 'Responsáveis e pendências devem ser listas.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.event_id := OLD.event_id; NEW.phase_key := OLD.phase_key; NEW.position := OLD.position; NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
    NEW.updated_by := coalesce(auth.uid(), NEW.updated_by);
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.fn_event_phase_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_old jsonb; v_new jsonb;
BEGIN
  v_new := jsonb_build_object('status', NEW.status, 'owners', NEW.owners, 'due_date', NEW.due_date, 'pending_items', NEW.pending_items, 'notes', NEW.notes);
  IF TG_OP = 'INSERT' THEN
    INSERT INTO smartops_event_phase_history(phase_id, event_id, phase_key, change_type, new_values, changed_by, changed_by_email)
    VALUES (NEW.id, NEW.event_id, NEW.phase_key, 'criada', v_new, auth.uid(), auth.jwt() ->> 'email');
    RETURN NEW;
  END IF;
  v_old := jsonb_build_object('status', OLD.status, 'owners', OLD.owners, 'due_date', OLD.due_date, 'pending_items', OLD.pending_items, 'notes', OLD.notes);
  IF v_old IS DISTINCT FROM v_new THEN
    INSERT INTO smartops_event_phase_history(phase_id, event_id, phase_key, change_type, old_values, new_values, changed_by, changed_by_email)
    VALUES (NEW.id, NEW.event_id, NEW.phase_key, 'alterada', v_old, v_new, auth.uid(), auth.jwt() ->> 'email');
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_event_phase_guard BEFORE INSERT OR UPDATE ON public.smartops_event_phases
  FOR EACH ROW EXECUTE FUNCTION public.fn_event_phase_guard();
CREATE TRIGGER trg_event_phase_history AFTER INSERT OR UPDATE ON public.smartops_event_phases
  FOR EACH ROW EXECUTE FUNCTION public.fn_event_phase_history();

CREATE OR REPLACE FUNCTION public.fn_event_planning_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF jsonb_typeof(NEW.owners) <> 'array' OR jsonb_typeof(NEW.schedule) <> 'array' OR jsonb_typeof(NEW.resource_settings) <> 'object' THEN
    RAISE EXCEPTION 'Formato inválido no planejamento do evento.' USING ERRCODE = '23514';
  END IF;
  IF NEW.budget_amount IS NOT NULL AND NEW.budget_amount < 0 THEN
    RAISE EXCEPTION 'Orçamento não pode ser negativo.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.event_id := OLD.event_id; NEW.created_at := OLD.created_at; NEW.updated_at := now();
  END IF;
  NEW.updated_by := coalesce(auth.uid(), NEW.updated_by);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_event_planning_guard BEFORE INSERT OR UPDATE ON public.smartops_event_planning
  FOR EACH ROW EXECUTE FUNCTION public.fn_event_planning_guard();

-- ============ provisioning ============
CREATE OR REPLACE FUNCTION public.fn_event_applicable_form_purposes(p_event_type text, p_settings jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT coalesce(array_agg(p ORDER BY ord), '{}'::text[]) FROM (
    SELECT p, ord FROM unnest(
      CASE WHEN coalesce(p_event_type, '') = 'campanha_promocional'
        THEN ARRAY['distribuicao'] ELSE ARRAY['feira_evento','kol_expansao','distribuicao'] END
    ) WITH ORDINALITY AS t(p, ord)
    WHERE coalesce(coalesce(p_settings, '{}'::jsonb) -> 'forms' ->> p, 'true') <> 'false'
  ) s
$$;

CREATE OR REPLACE FUNCTION public.fn_event_complete_structure_internal(p_event_id uuid, p_actor uuid, p_actor_email text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_ev public.smartops_events;
  v_run uuid := gen_random_uuid();
  v_slug text; v_n int; v_settings jsonb; v_p text; v_form uuid;
  v_out jsonb := '[]'::jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('smartops_event_provision:' || p_event_id::text, 0));
  SELECT * INTO v_ev FROM smartops_events WHERE id = p_event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Evento não encontrado.' USING ERRCODE = 'P0002'; END IF;

  -- 1) endereço
  BEGIN
    IF v_ev.slug IS NULL OR btrim(v_ev.slug) = '' THEN
      v_slug := public.fn_event_unique_slug(public.fn_event_slugify(v_ev.name), p_event_id);
      IF v_slug IS NULL THEN RAISE EXCEPTION 'O nome do evento não permite gerar um endereço.'; END IF;
      UPDATE smartops_events SET slug = v_slug WHERE id = p_event_id AND (slug IS NULL OR btrim(slug) = '');
      INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, executed_by, executed_by_email)
      VALUES (p_event_id, v_run, 'cadastro', 'provision', 'created', 'Endereço gerado: ' || v_slug, p_actor, p_actor_email);
      v_out := v_out || jsonb_build_object('resource', 'cadastro', 'result', 'created', 'detail', v_slug);
    ELSE
      INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, executed_by, executed_by_email)
      VALUES (p_event_id, v_run, 'cadastro', 'provision', 'skipped', 'Endereço já existente: ' || v_ev.slug, p_actor, p_actor_email);
      v_out := v_out || jsonb_build_object('resource', 'cadastro', 'result', 'skipped', 'detail', v_ev.slug);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, error, executed_by, executed_by_email)
    VALUES (p_event_id, v_run, 'cadastro', 'provision', 'error', SQLERRM, p_actor, p_actor_email);
    v_out := v_out || jsonb_build_object('resource', 'cadastro', 'result', 'error', 'error', SQLERRM);
  END;

  -- 2) planejamento (vazio, nunca preenchido automaticamente)
  BEGIN
    INSERT INTO smartops_event_planning(event_id, updated_by) VALUES (p_event_id, p_actor) ON CONFLICT (event_id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, executed_by, executed_by_email)
    VALUES (p_event_id, v_run, 'planejamento', 'provision', CASE WHEN v_n > 0 THEN 'created' ELSE 'skipped' END,
            CASE WHEN v_n > 0 THEN 'Planejamento criado em branco' ELSE 'Planejamento já existente' END, p_actor, p_actor_email);
    v_out := v_out || jsonb_build_object('resource', 'planejamento', 'result', CASE WHEN v_n > 0 THEN 'created' ELSE 'skipped' END);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, error, executed_by, executed_by_email)
    VALUES (p_event_id, v_run, 'planejamento', 'provision', 'error', SQLERRM, p_actor, p_actor_email);
    v_out := v_out || jsonb_build_object('resource', 'planejamento', 'result', 'error', 'error', SQLERRM);
  END;

  -- 3) fases
  BEGIN
    INSERT INTO smartops_event_phases(event_id, phase_key, position, updated_by)
    SELECT p_event_id, k, ord::int, p_actor
    FROM unnest(ARRAY['criacao','planejamento','infraestrutura','programacao','divulgacao','pre_evento','execucao','pos_evento','conversao_comercial','inteligencia_encerramento']) WITH ORDINALITY AS t(k, ord)
    ON CONFLICT (event_id, phase_key) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, executed_by, executed_by_email)
    VALUES (p_event_id, v_run, 'fases', 'provision', CASE WHEN v_n > 0 THEN 'created' ELSE 'skipped' END,
            v_n || ' fase(s) criada(s); ' || (10 - v_n) || ' já existente(s)', p_actor, p_actor_email);
    v_out := v_out || jsonb_build_object('resource', 'fases', 'result', CASE WHEN v_n > 0 THEN 'created' ELSE 'skipped' END, 'detail', v_n);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, error, executed_by, executed_by_email)
    VALUES (p_event_id, v_run, 'fases', 'provision', 'error', SQLERRM, p_actor, p_actor_email);
    v_out := v_out || jsonb_build_object('resource', 'fases', 'result', 'error', 'error', SQLERRM);
  END;

  -- 4) formulários aplicáveis (somente os ausentes)
  SELECT coalesce(resource_settings, '{}'::jsonb) INTO v_settings FROM smartops_event_planning WHERE event_id = p_event_id;
  FOREACH v_p IN ARRAY public.fn_event_applicable_form_purposes(v_ev.event_type, coalesce(v_settings, '{}'::jsonb)) LOOP
    BEGIN
      SELECT id INTO v_form FROM smartops_forms WHERE event_id = p_event_id AND form_purpose = v_p ORDER BY created_at LIMIT 1;
      IF v_form IS NOT NULL THEN
        INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, executed_by, executed_by_email)
        VALUES (p_event_id, v_run, 'formularios', 'provision', 'skipped', v_p || ': já existente (' || v_form || ')', p_actor, p_actor_email);
        v_out := v_out || jsonb_build_object('resource', 'formularios', 'purpose', v_p, 'result', 'skipped', 'form_id', v_form);
      ELSE
        v_form := CASE v_p
          WHEN 'distribuicao' THEN public.fn_clone_distribuicao_form_for_event(p_event_id)
          WHEN 'feira_evento' THEN public.fn_clone_lead_form_for_event(p_event_id)
          WHEN 'kol_expansao' THEN public.fn_clone_kol_expansao_form_for_event(p_event_id)
        END;
        IF v_form IS NULL THEN RAISE EXCEPTION 'Modelo do formulário % não encontrado.', v_p; END IF;
        INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, executed_by, executed_by_email)
        VALUES (p_event_id, v_run, 'formularios', 'provision', 'created', v_p || ': criado (' || v_form || ')', p_actor, p_actor_email);
        v_out := v_out || jsonb_build_object('resource', 'formularios', 'purpose', v_p, 'result', 'created', 'form_id', v_form);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, error, executed_by, executed_by_email)
      VALUES (p_event_id, v_run, 'formularios', 'provision', 'error', v_p, SQLERRM, p_actor, p_actor_email);
      v_out := v_out || jsonb_build_object('resource', 'formularios', 'purpose', v_p, 'result', 'error', 'error', SQLERRM);
    END;
  END LOOP;

  -- 5) Drive: criado fora do banco; aqui só é sinalizado
  IF v_ev.drive_folder_id IS NULL THEN
    INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, executed_by, executed_by_email)
    VALUES (p_event_id, v_run, 'drive', 'provision', 'pending', 'Pasta do Drive ainda não criada', p_actor, p_actor_email);
    v_out := v_out || jsonb_build_object('resource', 'drive', 'result', 'pending');
  ELSE
    INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, executed_by, executed_by_email)
    VALUES (p_event_id, v_run, 'drive', 'provision', 'skipped', 'Pasta do Drive já existente', p_actor, p_actor_email);
    v_out := v_out || jsonb_build_object('resource', 'drive', 'result', 'skipped');
  END IF;

  RETURN jsonb_build_object('run_id', v_run, 'event_id', p_event_id, 'results', v_out);
END $$;

CREATE OR REPLACE FUNCTION public.fn_event_complete_structure(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Apenas administradores podem completar a estrutura do evento.' USING ERRCODE = '42501';
  END IF;
  RETURN public.fn_event_complete_structure_internal(p_event_id, auth.uid(), auth.jwt() ->> 'email');
END $$;

CREATE OR REPLACE FUNCTION public.fn_event_log_external(p_event_id uuid, p_run_id uuid, p_resource text, p_result text, p_detail text DEFAULT NULL, p_error text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501';
  END IF;
  IF p_resource NOT IN ('drive') OR p_result NOT IN ('created','skipped','error','pending') THEN
    RAISE EXCEPTION 'Registro inválido.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO smartops_event_provisioning_log(event_id, run_id, resource_key, action, result, detail, error, executed_by, executed_by_email)
  VALUES (p_event_id, p_run_id, p_resource, 'provision', p_result, left(p_detail, 500), left(p_error, 1000), auth.uid(), auth.jwt() ->> 'email');
END $$;

CREATE OR REPLACE FUNCTION public.fn_event_set_resource_state(p_event_id uuid, p_resource text, p_state text, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501';
  END IF;
  IF p_resource NOT IN ('cadastro','drive','formularios','landing','links','qr_codes','campanhas','palestrantes','programacao','tv','comunidade','brindes','indicadores') THEN
    RAISE EXCEPTION 'Recurso inválido.' USING ERRCODE = '22023';
  END IF;
  IF p_state IS NOT NULL AND p_state NOT IN ('nao_aplicavel','em_validacao','homologado') THEN
    RAISE EXCEPTION 'Situação inválida.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM smartops_events WHERE id = p_event_id) THEN
    RAISE EXCEPTION 'Evento não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO smartops_event_resource_status(event_id, resource_key, manual_state, note, set_by, set_by_email, set_at)
  VALUES (p_event_id, p_resource, p_state, left(p_note, 500), auth.uid(), auth.jwt() ->> 'email', now())
  ON CONFLICT (event_id, resource_key) DO UPDATE
    SET manual_state = EXCLUDED.manual_state, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_by_email = EXCLUDED.set_by_email, set_at = now();
  INSERT INTO smartops_event_provisioning_log(event_id, resource_key, action, result, detail, executed_by, executed_by_email)
  VALUES (p_event_id, p_resource, 'manual_state', 'ok', coalesce(p_state, 'automático') || coalesce(' — ' || left(p_note, 300), ''), auth.uid(), auth.jwt() ->> 'email');
END $$;

CREATE OR REPLACE FUNCTION public.fn_event_infrastructure(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_ev public.smartops_events; v_set jsonb; v_promo boolean;
  v_purposes text[]; v_present text[]; v_missing text[];
  v_lp_pub int; v_lp_all int; v_links int; v_camp int; v_speakers int; v_invites int; v_sessions int;
  v_rows jsonb := '[]'::jsonb; v_cad_missing text[] := '{}';
  r record;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Apenas administradores.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_ev FROM smartops_events WHERE id = p_event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Evento não encontrado.' USING ERRCODE = 'P0002'; END IF;
  SELECT coalesce(resource_settings, '{}'::jsonb) INTO v_set FROM smartops_event_planning WHERE event_id = p_event_id;
  v_set := coalesce(v_set, '{}'::jsonb);
  v_promo := coalesce(v_ev.event_type, '') = 'campanha_promocional';

  IF coalesce(btrim(v_ev.name), '') = '' THEN v_cad_missing := v_cad_missing || 'nome'; END IF;
  IF v_ev.start_date IS NULL THEN v_cad_missing := v_cad_missing || 'data de início'; END IF;
  IF v_ev.end_date IS NULL THEN v_cad_missing := v_cad_missing || 'data de término'; END IF;
  IF coalesce(btrim(v_ev.slug), '') = '' THEN v_cad_missing := v_cad_missing || 'endereço público'; END IF;

  v_purposes := public.fn_event_applicable_form_purposes(v_ev.event_type, v_set);
  SELECT coalesce(array_agg(DISTINCT form_purpose), '{}') INTO v_present FROM smartops_forms WHERE event_id = p_event_id AND form_purpose = ANY(v_purposes);
  SELECT coalesce(array_agg(p), '{}') INTO v_missing FROM unnest(v_purposes) p WHERE NOT (p = ANY(v_present));

  SELECT count(*) FILTER (WHERE lp.status = 'published'), count(*) INTO v_lp_pub, v_lp_all
  FROM smartops_form_landing_pages lp JOIN smartops_forms f ON f.id::text = lp.form_id::text WHERE f.event_id = p_event_id;
  SELECT count(*) INTO v_links FROM smartops_short_links sl JOIN smartops_forms f ON f.slug = sl.form_slug WHERE f.event_id = p_event_id;
  SELECT (SELECT count(*) FROM campaigns WHERE event_id = p_event_id) + (SELECT count(*) FROM campaign_sessions WHERE event_id = p_event_id)
       + (SELECT count(*) FROM push_campaigns WHERE event_id = p_event_id) INTO v_camp;
  v_speakers := CASE WHEN jsonb_typeof(v_ev.speakers) = 'array' THEN jsonb_array_length(v_ev.speakers) ELSE 0 END;
  SELECT count(*) INTO v_invites FROM kol_event_invites WHERE event_id = p_event_id;
  SELECT coalesce(sum(CASE WHEN jsonb_typeof(s -> 'sessions') = 'array' THEN jsonb_array_length(s -> 'sessions') ELSE 0 END), 0) INTO v_sessions
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_ev.speakers) = 'array' THEN v_ev.speakers ELSE '[]'::jsonb END) s;

  FOR r IN
    SELECT * FROM (VALUES
      (1, 'cadastro', CASE WHEN cardinality(v_cad_missing) = 0 THEN 'configurado' ELSE 'pendente' END,
          CASE WHEN cardinality(v_cad_missing) = 0 THEN 'Endereço: ' || v_ev.slug ELSE 'Falta: ' || array_to_string(v_cad_missing, ', ') END),
      (2, 'drive', CASE WHEN v_ev.drive_folder_id IS NOT NULL THEN 'configurado' ELSE 'pendente' END,
          CASE WHEN v_ev.drive_folder_id IS NOT NULL THEN 'Pasta criada' ELSE 'Pasta ainda não criada' END),
      (3, 'formularios', CASE WHEN cardinality(v_purposes) = 0 THEN 'nao_aplicavel' WHEN cardinality(v_missing) = 0 THEN 'configurado' ELSE 'pendente' END,
          CASE WHEN cardinality(v_purposes) = 0 THEN 'Nenhum formulário aplicável' WHEN cardinality(v_missing) = 0 THEN cardinality(v_purposes) || ' de ' || cardinality(v_purposes) || ' formulários aplicáveis'
               ELSE 'Falta: ' || array_to_string(v_missing, ', ') END),
      (4, 'landing', CASE WHEN v_lp_pub > 0 THEN 'configurado' ELSE 'pendente' END,
          v_lp_pub || ' publicada(s), ' || (v_lp_all - v_lp_pub) || ' em rascunho'),
      (5, 'links', CASE WHEN v_links > 0 THEN 'configurado' ELSE 'pendente' END, v_links || ' link(s) curto(s) dos formulários do evento'),
      (6, 'qr_codes', 'pendente', 'QR por formulário já disponível; identificação por canal prevista na Etapa 2'),
      (7, 'campanhas', CASE WHEN v_camp > 0 THEN 'configurado' ELSE 'pendente' END, v_camp || ' campanha(s) vinculada(s)'),
      (8, 'palestrantes', CASE WHEN v_promo THEN 'nao_aplicavel' WHEN v_speakers > 0 OR v_invites > 0 THEN 'configurado' ELSE 'pendente' END,
          v_speakers || ' palestrante(s), ' || v_invites || ' convite(s)'),
      (9, 'programacao', CASE WHEN v_promo THEN 'nao_aplicavel' WHEN v_sessions > 0 THEN 'configurado' ELSE 'pendente' END, v_sessions || ' sessão(ões) agendada(s)'),
      (10, 'tv', CASE WHEN v_promo THEN 'nao_aplicavel' ELSE 'configurado' END, 'Página existente, preservada: /agenda-tv/' || coalesce(nullif(btrim(v_ev.slug), ''), v_ev.id::text)),
      (11, 'comunidade', CASE WHEN coalesce(v_set ->> 'community', 'false') = 'true' THEN 'pendente' ELSE 'nao_aplicavel' END,
          CASE WHEN coalesce(v_set ->> 'community', 'false') = 'true' THEN 'Ativada; estrutura prevista na Etapa 3' ELSE 'Ativação opcional: desligada' END),
      (12, 'brindes', CASE WHEN coalesce(v_set ->> 'benefits', 'false') = 'true' THEN 'pendente' ELSE 'nao_aplicavel' END,
          CASE WHEN coalesce(v_set ->> 'benefits', 'false') = 'true' THEN 'Ativado; estrutura prevista na Etapa 3' ELSE 'Gestão opcional: desligada' END),
      (13, 'indicadores', 'configurado', 'Indicadores do card do evento ativos; painel consolidado previsto no P1')
    ) AS t(pos, key, detected, detail) ORDER BY pos
  LOOP
    v_rows := v_rows || (
      SELECT jsonb_build_object(
        'key', r.key, 'position', r.pos, 'detected', r.detected, 'detail', r.detail,
        'manual_state', m.manual_state, 'manual_note', m.note, 'manual_by', m.set_by_email, 'manual_at', m.set_at,
        'last_error', e.error,
        'state', CASE
          WHEN m.manual_state = 'nao_aplicavel' OR r.detected = 'nao_aplicavel' THEN 'nao_aplicavel'
          WHEN r.detected = 'pendente' AND e.error IS NOT NULL THEN 'erro'
          WHEN r.detected = 'pendente' THEN 'pendente'
          WHEN m.manual_state IN ('em_validacao', 'homologado') THEN m.manual_state
          ELSE 'configurado' END)
      FROM (SELECT 1) one
      LEFT JOIN smartops_event_resource_status m ON m.event_id = p_event_id AND m.resource_key = r.key
      LEFT JOIN LATERAL (
        SELECT CASE WHEN l.result = 'error' THEN coalesce(l.error, 'Erro') END AS error
        FROM smartops_event_provisioning_log l
        WHERE l.event_id = p_event_id AND l.resource_key = r.key AND l.action = 'provision'
        ORDER BY l.created_at DESC LIMIT 1
      ) e ON true
    );
  END LOOP;

  RETURN jsonb_build_object(
    'event', jsonb_build_object('id', v_ev.id, 'name', v_ev.name, 'slug', v_ev.slug, 'event_type', v_ev.event_type,
      'start_date', v_ev.start_date, 'end_date', v_ev.end_date, 'drive_folder_url', v_ev.drive_folder_url),
    'applicable_forms', to_jsonb(v_purposes),
    'resources', v_rows);
END $$;

-- eventos novos: fases e planejamento em branco, sem nunca impedir a criação do evento
CREATE OR REPLACE FUNCTION public.fn_event_autoprovision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  BEGIN
    PERFORM public.fn_event_complete_structure_internal(NEW.id, auth.uid(), auth.jwt() ->> 'email');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_event_autoprovision: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_event_zz_autoprovision AFTER INSERT ON public.smartops_events
  FOR EACH ROW EXECUTE FUNCTION public.fn_event_autoprovision();

-- ============ permissões das funções ============
REVOKE ALL ON FUNCTION public.fn_event_complete_structure_internal(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_event_complete_structure_internal(uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.fn_event_complete_structure(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_complete_structure(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_event_log_external(uuid, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_log_external(uuid, uuid, text, text, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_event_set_resource_state(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_set_resource_state(uuid, text, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_event_infrastructure(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_infrastructure(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.fn_event_slug_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_event_slug_history() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_event_phase_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_event_phase_history() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_event_planning_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_event_autoprovision() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_event_unique_slug(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_event_unique_slug(text, uuid) TO authenticated, service_role;