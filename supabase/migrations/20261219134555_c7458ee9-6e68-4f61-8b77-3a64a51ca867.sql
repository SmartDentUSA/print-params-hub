CREATE OR REPLACE FUNCTION public.fn_is_team_member()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  /* Só fontes que o usuário não consegue editar: e-mail/telefone do login e app_metadata.
     user_metadata (team_member_id, phone) é gravável pelo próprio usuário e não concede acesso. */
  WITH jwt AS (
    SELECT
      lower(coalesce(auth.jwt() ->> 'email', '')) AS jwt_email,
      lower(coalesce(auth.jwt() -> 'user_metadata' ->> 'tipo', '')) AS jwt_tipo,
      nullif(auth.jwt() -> 'app_metadata' ->> 'team_member_id', '') AS jwt_tm,
      regexp_replace(coalesce(
          nullif(auth.jwt() ->> 'phone', ''),
          nullif(auth.jwt() -> 'app_metadata' ->> 'phone', ''),
          nullif(split_part(coalesce(auth.jwt() ->> 'email',''), '@', 1), ''),
          ''), '\D', '', 'g') AS jwt_phone
  ), norm AS (
    SELECT jwt_email, jwt_tipo, jwt_tm,
           CASE WHEN length(jwt_phone) >= 8 THEN right(jwt_phone, 8) ELSE '' END AS phone_tail
    FROM jwt
  )
  SELECT (SELECT auth.uid()) IS NOT NULL
     AND EXISTS (
    SELECT 1 FROM public.team_members tm, norm n
    WHERE tm.ativo IS TRUE
      AND (
        (n.jwt_tm IS NOT NULL AND tm.id::text = n.jwt_tm)
        OR (n.phone_tail <> '' AND (
            regexp_replace(coalesce(tm.whatsapp_number,''), '\D', '', 'g') LIKE '%' || n.phone_tail
            OR regexp_replace(coalesce(tm.evolution_phone,''), '\D', '', 'g') LIKE '%' || n.phone_tail
            OR regexp_replace(coalesce(tm.notification_phone,''), '\D', '', 'g') LIKE '%' || n.phone_tail))
        OR (n.jwt_email <> '' AND n.jwt_tipo <> 'cliente'
            AND n.jwt_email NOT LIKE '%@phone.smartdent.local'
            AND lower(coalesce(tm.email,'')) = n.jwt_email)
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.fn_can_manage_wa_queue()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT (SELECT auth.uid()) IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = (SELECT auth.uid()) AND ur.role::text IN ('admin','author'))
    OR public.fn_is_team_member()
  );
$function$;
REVOKE ALL ON FUNCTION public.fn_can_manage_wa_queue() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_can_manage_wa_queue() TO authenticated, service_role;

DROP POLICY IF EXISTS "wa_queue_auth_all" ON public.wa_message_queue;
CREATE POLICY "wa_queue_staff_all" ON public.wa_message_queue FOR ALL TO authenticated
  USING (public.fn_can_manage_wa_queue()) WITH CHECK (public.fn_can_manage_wa_queue());

DROP POLICY IF EXISTS "wa_campaigns_auth_all" ON public.wa_campaigns;
CREATE POLICY "wa_campaigns_staff_all" ON public.wa_campaigns FOR ALL TO authenticated
  USING (public.fn_can_manage_wa_queue()) WITH CHECK (public.fn_can_manage_wa_queue());

DROP POLICY IF EXISTS "wa_campaign_groups_authenticated_all" ON public.wa_campaign_groups;
CREATE POLICY "wa_campaign_groups_staff_all" ON public.wa_campaign_groups FOR ALL TO authenticated
  USING (public.fn_can_manage_wa_queue()) WITH CHECK (public.fn_can_manage_wa_queue());

DROP POLICY IF EXISTS "Authenticated manage trigger automation queue" ON public.trigger_automation_queue;
CREATE POLICY "trigger_automation_queue_staff_all" ON public.trigger_automation_queue FOR ALL TO authenticated
  USING (public.fn_can_manage_wa_queue()) WITH CHECK (public.fn_can_manage_wa_queue());

UPDATE public.team_members SET ativo = false
 WHERE ativo AND nome_completo = 'QA Teste Automatizado' AND email LIKE 'qa-member-%@example.com';