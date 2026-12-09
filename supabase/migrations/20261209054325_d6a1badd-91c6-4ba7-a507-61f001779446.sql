DO $do$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.fn_crm_dashboard(boolean, integer, text, timestamptz, timestamptz, timestamptz, integer, text)'::regprocedure);
  n := replace(d, $a$SELECT d.id, d.status, coalesce(d.value, 0) AS value, d.pipeline_id,$a$,
                  $a$SELECT d.id, d.piperun_deal_id::text AS pid, d.status, coalesce(d.value, 0) AS value, d.pipeline_id,$a$);
  n := replace(n, $a$FROM won WHERE created_at IS NOT NULL AND closed_at >= created_at)),$a$,
                  $a$FROM won WHERE created_at IS NOT NULL AND closed_at >= created_at),
    'cycle_kinds', (SELECT jsonb_build_object(
        'equipment', jsonb_build_object('days', round((avg(k.dias) FILTER (WHERE k.kind = 'equipamento'))::numeric, 1), 'count', count(*) FILTER (WHERE k.kind = 'equipamento')),
        'supplies', jsonb_build_object('days', round((avg(k.dias) FILTER (WHERE k.kind = 'insumo'))::numeric, 1), 'count', count(*) FILTER (WHERE k.kind = 'insumo')),
        'other', count(*) FILTER (WHERE k.kind = 'outro'))
      FROM (SELECT extract(epoch FROM w.closed_at - w.created_at) / 86400 AS dias,
                   CASE WHEN x.eq THEN 'equipamento' WHEN x.ins THEN 'insumo' ELSE 'outro' END AS kind
            FROM won w LEFT JOIN LATERAL (
              SELECT bool_or(public.painel_classifica_item(di.product_subcategory, NULL, coalesce(di.product_name, di.nome_produto)) = 'equipamento') AS eq,
                     bool_or(public.painel_classifica_item(di.product_subcategory, NULL, coalesce(di.product_name, di.nome_produto)) = 'insumo') AS ins
              FROM public.deal_items di WHERE di.deal_id = w.pid) x ON true
            WHERE w.created_at IS NOT NULL AND w.closed_at >= w.created_at) k)),$a$);
  IF position('AS pid, d.status' in n) = 0 OR position('cycle_kinds' in n) = 0 OR position('cycle_kinds' in d) > 0 THEN
    RAISE EXCEPTION 'fn_crm_dashboard: trecho esperado não encontrado';
  END IF;
  EXECUTE n;
END
$do$;