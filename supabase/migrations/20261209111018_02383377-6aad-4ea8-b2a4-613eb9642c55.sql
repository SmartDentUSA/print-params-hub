DO $do$
DECLARE f text;
BEGIN
SELECT pg_get_functiondef(oid) INTO f FROM pg_proc WHERE proname='fn_crm_dashboard' AND pronamespace='public'::regnamespace;
IF f IS NULL THEN RAISE EXCEPTION 'fn_crm_dashboard não encontrada'; END IF;
IF position('''kind_metrics''' in f)>0 THEN RAISE EXCEPTION 'kind_metrics já existe'; END IF;
f := replace(f, 'won AS (SELECT * FROM own', $cte$classified_closed AS MATERIALIZED (
  SELECT o.status, o.value,
    CASE WHEN x.equipment THEN 'equipment' WHEN x.supplies THEN 'supplies' ELSE 'other' END AS kind
  FROM own o LEFT JOIN LATERAL (
    SELECT bool_or(public.painel_classifica_item(di.product_subcategory, NULL, coalesce(di.product_name, di.nome_produto)) = 'equipamento') AS equipment,
           bool_or(public.painel_classifica_item(di.product_subcategory, NULL, coalesce(di.product_name, di.nome_produto)) = 'insumo') AS supplies
    FROM public.deal_items di WHERE di.deal_id = o.pid
  ) x ON true
  WHERE o.status IN ('ganha', 'perdida') AND o.closed_at >= p_from AND o.closed_at < p_to
),
won AS (SELECT * FROM own$cte$);
f := replace(f, '''period'', jsonb_build_object(', $json$'period', jsonb_build_object(
    'kind_metrics', (SELECT jsonb_object_agg(kind, jsonb_build_object('won', won, 'lost', lost, 'revenue', revenue)) FROM (
      SELECT k.kind, count(c.kind) FILTER (WHERE c.status='ganha') AS won,
             count(c.kind) FILTER (WHERE c.status='perdida') AS lost,
             coalesce(sum(c.value) FILTER (WHERE c.status='ganha'),0) AS revenue
      FROM (VALUES ('equipment'),('supplies'),('other')) k(kind)
      LEFT JOIN classified_closed c ON c.kind=k.kind GROUP BY k.kind
    ) totals),$json$);
IF position('classified_closed AS MATERIALIZED' in f)=0 OR position('''kind_metrics''' in f)=0 THEN RAISE EXCEPTION 'Falha na alteração pontual'; END IF;
EXECUTE f;
END $do$;