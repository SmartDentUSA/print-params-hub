DO $migration$
DECLARE def text; old_pred text := 'd.status = ''aberta'' AND coalesce(d.is_deleted, false) = false'; new_pred text := '(CASE WHEN p_status = ''deleted'' THEN coalesce(d.is_deleted, false) ELSE NOT coalesce(d.is_deleted, false) AND d.status = CASE p_status WHEN ''won'' THEN ''ganha'' WHEN ''lost'' THEN ''perdida'' ELSE ''aberta'' END END)';
BEGIN
  SELECT pg_get_functiondef(oid) INTO STRICT def FROM pg_proc WHERE proname='fn_crm_board' AND pronamespace='public'::regnamespace;
  IF position(old_pred in def) = 0 THEN RAISE EXCEPTION 'Board predicate changed'; END IF;
  def := replace(def, 'public.fn_crm_board(', 'public.fn_crm_board_filtered(');
  def := replace(def, 'p_from timestamp with time zone DEFAULT NULL::timestamp with time zone)', 'p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_status text DEFAULT ''open'', p_origin text DEFAULT NULL, p_product text DEFAULT NULL, p_area text DEFAULT NULL, p_specialty text DEFAULT NULL)');
  def := replace(def, old_pred, new_pred);
  def := replace(def, 'stage_map AS MATERIALIZED (', $cte$filter_ids AS MATERIALIZED (
    SELECT d.id FROM public.deals d
    LEFT JOIN public.lia_attendances lc ON lc.id = d.lead_id AND lc.merged_into IS NULL
    WHERE d.pipeline_id = p_pipeline
      AND (p_origin IS NOT NULL OR p_product IS NOT NULL OR p_area IS NOT NULL OR p_specialty IS NOT NULL)
      AND (p_origin IS NULL OR public.fn_crm_norm(coalesce(nullif(btrim(lc.origem_primeiro_contato), ''), nullif(btrim(lc.origem_campanha), ''), nullif(btrim(lc.form_name), ''), lc.source)) LIKE '%' || public.fn_crm_norm(p_origin) || '%')
      AND (p_product IS NULL OR public.fn_crm_norm(coalesce(nullif(btrim(lc.produto_interesse), ''), nullif(btrim(lc.produto_interesse_auto), ''), d.product)) LIKE '%' || public.fn_crm_norm(p_product) || '%')
      AND (p_area IS NULL OR public.fn_crm_norm(lc.area_atuacao) LIKE '%' || public.fn_crm_norm(p_area) || '%')
      AND (p_specialty IS NULL OR public.fn_crm_norm(lc.especialidade) LIKE '%' || public.fn_crm_norm(p_specialty) || '%')
),
stage_map AS MATERIALIZED ($cte$);
  def := replace(def, 'AND (q.s IS NULL OR d.id IN (SELECT si.id FROM search_ids si))', 'AND (q.s IS NULL OR d.id IN (SELECT si.id FROM search_ids si)) AND ((p_origin IS NULL AND p_product IS NULL AND p_area IS NULL AND p_specialty IS NULL) OR d.id IN (SELECT id FROM filter_ids))');
  EXECUTE def;
END $migration$;
REVOKE ALL ON FUNCTION public.fn_crm_board_filtered(integer,boolean,integer,text,text,integer,text,timestamptz,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_crm_board_filtered(integer,boolean,integer,text,text,integer,text,timestamptz,text,text,text,text,text) TO service_role;