-- 1) Cabeçalho de identificação para rotinas agendadas (somente o agendador e o serviço executam).
CREATE OR REPLACE FUNCTION public.fn_internal_http_headers()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_key text;
BEGIN
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'service_role_key' LIMIT 1;
  RETURN jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || coalesce(v_key, ''));
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_internal_http_headers() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_internal_http_headers() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_internal_http_headers() TO service_role;

-- 2) Rotinas agendadas: trocam a identificação antiga (chave pública ou nenhuma) pela do sistema.
DO $do$
DECLARE
  r record;
  v_new text;
  v_posts int;
  v_repl int;
BEGIN
  FOR r IN
    SELECT jobid, command FROM cron.job
    WHERE jobid IN (1,2,30,47,48,49,50,51,52,53,54,55,56,57,82,86,87,88,89,100,112,113,116,131,145,157,158,165,167,168,170,175,192)
  LOOP
    v_new := regexp_replace(
      r.command,
      $re$headers\s*:=\s*('\{[^']*\}'::jsonb|jsonb_build_object\((?:[^()]|\([^()]*\))*\))$re$,
      'headers := public.fn_internal_http_headers()', 'g');
    v_posts := (length(r.command) - length(replace(r.command, 'net.http_post', ''))) / 13;
    v_repl := (length(v_new) - length(replace(v_new, 'fn_internal_http_headers', ''))) / 24;
    IF v_posts = 0 OR v_posts <> v_repl OR v_new ~* 'bearer|apikey|eyJ' THEN
      RAISE EXCEPTION 'rotina % não pôde ser ajustada com segurança', r.jobid;
    END IF;
    PERFORM cron.alter_job(r.jobid, command := v_new);
  END LOOP;
END;
$do$;

-- 3) Disparos do banco: mesmas regras de antes, agora identificados como o sistema.
CREATE OR REPLACE FUNCTION public.fn_trigger_lead_welcome_imediato()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
BEGIN
  IF public.fn_piperun_mirror_is_backfill(NEW.piperun_id) THEN RETURN NEW; END IF;
  -- Só dispara quando o pipeline/etapa mudam para "Funil de Vendas / Sem contato"
  IF (
    LOWER(NEW.piperun_pipeline_name) LIKE '%funil%vendas%'
    AND LOWER(NEW.piperun_stage_name) LIKE '%sem%contato%'
    AND (
      OLD.piperun_pipeline_name IS DISTINCT FROM NEW.piperun_pipeline_name
      OR OLD.piperun_stage_name IS DISTINCT FROM NEW.piperun_stage_name
    )
    AND NEW.merged_into IS NULL
  ) THEN
    PERFORM net.http_post(
      url  := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/smart-ops-lead-welcome',
      headers := public.fn_internal_http_headers(),
      body := jsonb_build_object('lead_id', NEW.id)
    );
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.fn_trigger_training_factory_folder()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_turma record;
  v_count integer;
BEGIN
  -- Só para turmas presenciais
  SELECT t.id, t.modality, t.turma_number, t.factory_drive_folder_id
  INTO v_turma
  FROM smartops_course_turmas t
  WHERE t.id = NEW.turma_id;

  -- Ignorar se não for presencial
  IF v_turma.modality != 'presencial' THEN
    RETURN NEW;
  END IF;

  -- Ignorar se pasta já foi criada
  IF v_turma.factory_drive_folder_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- Contar enrollments ativos desta turma
  SELECT COUNT(*) INTO v_count
  FROM smartops_course_enrollments
  WHERE turma_id = NEW.turma_id
  AND status != 'cancelado';

  -- Só no primeiro enrollment
  IF v_count = 1 THEN
    PERFORM net.http_post(
      url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/training-create-drive-folder',
      body := jsonb_build_object('turma_id', NEW.turma_id),
      headers := public.fn_internal_http_headers()
    );
  END IF;

  RETURN NEW;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.fn_trigger_update_turma_json()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_modality text;
  v_folder_id text;
BEGIN
  SELECT modality, factory_drive_folder_id
  INTO v_modality, v_folder_id
  FROM smartops_course_turmas
  WHERE id = NEW.turma_id;

  -- Só presencial com pasta já criada
  IF v_modality != 'presencial' OR v_folder_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Atualiza o JSON no Drive
  PERFORM net.http_post(
    url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/training-create-drive-folder',
    body := jsonb_build_object(
      'turma_id', NEW.turma_id,
      'update_only', true
    ),
    headers := public.fn_internal_http_headers()
  );

  RETURN NEW;
END;
$fn$;

-- 4) Equipe interna por ID de usuário: mesmo critério da conferência por sessão
--    (administrador, autor, suporte ou membro ativo da equipe); o perfil comum "user" não basta.
CREATE OR REPLACE FUNCTION public.fn_is_internal_staff(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT _user_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = _user_id
            AND ur.role::text IN ('admin','author','support_agent'))
    OR EXISTS (
      SELECT 1
      FROM auth.users au
      CROSS JOIN LATERAL (
        SELECT
          lower(coalesce(au.email, '')) AS mail,
          lower(coalesce(au.raw_user_meta_data ->> 'tipo', '')) AS tipo,
          nullif(au.raw_app_meta_data ->> 'team_member_id', '') AS tm_id,
          au.email_confirmed_at IS NOT NULL AS confirmed,
          regexp_replace(coalesce(nullif(au.phone, ''), nullif(au.raw_app_meta_data ->> 'phone', ''), ''), '\D', '', 'g') AS phone_digits,
          CASE WHEN lower(coalesce(au.email, '')) LIKE '%@phone.smartdent.local'
               THEN regexp_replace(split_part(au.email, '@', 1), '\D', '', 'g') ELSE '' END AS mail_phone
      ) j
      CROSS JOIN LATERAL (
        SELECT CASE WHEN length(j.phone_digits) >= 8 THEN right(j.phone_digits, 8)
                    WHEN j.confirmed AND length(j.mail_phone) >= 8 THEN right(j.mail_phone, 8)
                    ELSE '' END AS phone_tail
      ) n
      JOIN public.team_members tm ON tm.ativo IS TRUE AND (
        (j.tm_id IS NOT NULL AND tm.id::text = j.tm_id)
        OR (n.phone_tail <> '' AND (
            regexp_replace(coalesce(tm.whatsapp_number, ''), '\D', '', 'g') LIKE '%' || n.phone_tail
            OR regexp_replace(coalesce(tm.evolution_phone, ''), '\D', '', 'g') LIKE '%' || n.phone_tail
            OR regexp_replace(coalesce(tm.notification_phone, ''), '\D', '', 'g') LIKE '%' || n.phone_tail))
        OR (j.confirmed AND j.mail <> '' AND j.tipo <> 'cliente'
            AND j.mail NOT LIKE '%@phone.smartdent.local'
            AND lower(coalesce(tm.email, '')) = j.mail)
      )
      WHERE au.id = _user_id
    )
  );
$fn$;

-- 5) Trecho livre de rastreamento dos formulários: só administradores (ou o próprio sistema) definem.
CREATE OR REPLACE FUNCTION public.fn_forms_tracking_snippet_admin_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
BEGIN
  IF (TG_OP = 'INSERT' AND coalesce(NEW.tracking_extra_head, '') = '')
     OR (TG_OP = 'UPDATE' AND NEW.tracking_extra_head IS NOT DISTINCT FROM OLD.tracking_extra_head) THEN
    RETURN NEW;
  END IF;
  -- Sem usuário na sessão = sistema (chave de serviço, migrações, rotinas).
  IF (SELECT auth.uid()) IS NULL OR public.is_admin((SELECT auth.uid())) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Apenas administradores podem alterar o código de rastreamento do formulário.'
    USING ERRCODE = '42501';
END;
$fn$;

DROP TRIGGER IF EXISTS trg_forms_tracking_snippet_admin_only ON public.smartops_forms;
CREATE TRIGGER trg_forms_tracking_snippet_admin_only
BEFORE INSERT OR UPDATE OF tracking_extra_head ON public.smartops_forms
FOR EACH ROW EXECUTE FUNCTION public.fn_forms_tracking_snippet_admin_only();