-- Leads de "soluções e equipamentos": têm item de equipamento ou de software/serviço em algum negócio.
CREATE OR REPLACE FUNCTION public.fn_crm_lead_training_scope(p_lead_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM public.deal_items di
    WHERE di.lead_id = p_lead_id
      AND (public.painel_classifica_item(di.product_subcategory, NULL, coalesce(di.product_name, di.nome_produto)) IN ('equipamento', 'software_servico')
           OR di.product_category IN ('Scanner Intraoral', 'Impressora 3D', 'Software CAD/CAM', 'Hardware'))
  )
$fn$;
CREATE OR REPLACE FUNCTION public.fn_crm_training_scope_leads(p_lead_ids uuid[])
RETURNS SETOF uuid LANGUAGE sql STABLE SET search_path = public AS $fn$
  SELECT l FROM unnest(p_lead_ids) AS l WHERE public.fn_crm_lead_training_scope(l)
$fn$;
REVOKE ALL ON FUNCTION public.fn_crm_lead_training_scope(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_crm_training_scope_leads(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_crm_lead_training_scope(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_crm_training_scope_leads(uuid[]) TO service_role;

-- O filtro de treinamento do funil CS segue o mesmo recorte do card.
DO $migration$
DECLARE def text; old text := 'AND (p_training IS NULL OR CASE p_training'; new text := 'AND (p_training IS NULL OR public.fn_crm_lead_training_scope(d.lead_id) AND CASE p_training';
BEGIN
  SELECT pg_get_functiondef(oid) INTO def FROM pg_proc WHERE proname = 'fn_crm_board_filtered' AND pronamespace = 'public'::regnamespace;
  IF def IS NULL THEN RAISE EXCEPTION 'fn_crm_board_filtered não encontrada'; END IF;
  IF position(new in def) > 0 THEN RETURN; END IF;
  IF position(old in def) = 0 THEN RAISE EXCEPTION 'trecho do filtro de treinamento não encontrado'; END IF;
  EXECUTE replace(def, old, new);
END $migration$;