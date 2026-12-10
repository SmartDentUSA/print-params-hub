CREATE INDEX IF NOT EXISTS idx_crm_lead_canonical_identity ON public.lia_attendances ((coalesce(merged_into, id)));
CREATE INDEX IF NOT EXISTS idx_crm_open_pipeline_lead ON public.deals (pipeline_id, lead_id) WHERE status = 'aberta' AND coalesce(is_deleted, false) = false;
ALTER FUNCTION public.fn_crm_board(integer, boolean, integer, text, text, integer, text, timestamptz) SET jit = off;
ALTER FUNCTION public.fn_crm_board(integer, boolean, integer, text, text, integer, text, timestamptz) SET plan_cache_mode = force_custom_plan;