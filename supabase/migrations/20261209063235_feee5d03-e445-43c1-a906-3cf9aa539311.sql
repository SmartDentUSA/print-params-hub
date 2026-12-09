ALTER TABLE public.team_members ADD COLUMN IF NOT EXISTS crm_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.team_members.crm_enabled IS 'Membro habilitado a entrar no CRM nativo (/crm) e ver os próprios negócios; administradores entram sempre. Alterado só por crm-actions seller_set.';

-- Começam habilitados os membros ativos que têm negócios em aberto como responsáveis.
UPDATE public.team_members t SET crm_enabled = true
WHERE t.ativo AND t.piperun_owner_id ~ '^\d+$'
  AND EXISTS (SELECT 1 FROM public.deals d WHERE d.status = 'aberta' AND COALESCE(d.is_deleted, false) = false AND d.owner_id::text = t.piperun_owner_id);