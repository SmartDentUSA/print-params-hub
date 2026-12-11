CREATE OR REPLACE FUNCTION public.fn_crm_board(p_pipeline integer, p_all boolean, p_owner_id integer, p_owner_name text, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 40, p_sort text DEFAULT 'recent'::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'extensions'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
WITH q AS MATERIALIZED (
  SELECT nullif(public.fn_crm_norm(p_search), '') s,
         nullif(regexp_replace(coalesce(p_search, ''), '\D', '', 'g'), '') digits
),
search_ids AS MATERIALIZED (
  SELECT d.id
  FROM public.lia_attendances lc CROSS JOIN q
  JOIN public.lia_attendances l ON coalesce(l.merged_into, l.id) = lc.id
  JOIN public.deals d ON d.lead_id = l.id
   AND d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
  WHERE q.s IS NOT NULL AND lc.merged_into IS NULL
    AND public.fn_crm_norm(lc.nome) LIKE '%' || q.s || '%'
  UNION
  SELECT d.id
  FROM public.lia_attendances lc CROSS JOIN q
  JOIN public.lia_attendances l ON coalesce(l.merged_into, l.id) = lc.id
  JOIN public.deals d ON d.lead_id = l.id
   AND d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
  WHERE q.s IS NOT NULL AND lc.merged_into IS NULL
    AND lower(lc.email) LIKE '%' || q.s || '%'
  UNION
  SELECT d.id
  FROM public.lia_attendances lc CROSS JOIN q
  JOIN public.lia_attendances l ON coalesce(l.merged_into, l.id) = lc.id
  JOIN public.deals d ON d.lead_id = l.id
   AND d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
  WHERE q.s IS NOT NULL AND lc.merged_into IS NULL
    AND length(q.digits) >= 4 AND lc.telefone_normalized LIKE '%' || q.digits || '%'
  UNION
  SELECT d.id
  FROM public.people pe CROSS JOIN q
  JOIN public.deals d ON d.person_id = pe.id
   AND d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
  LEFT JOIN public.lia_attendances l ON l.id = d.lead_id
  LEFT JOIN public.lia_attendances lc ON lc.id = coalesce(l.merged_into, l.id) AND lc.merged_into IS NULL
  WHERE q.s IS NOT NULL AND lc.nome IS NULL
    AND public.fn_crm_norm(pe.nome) LIKE '%' || q.s || '%'
  UNION
  SELECT d.id
  FROM public.companies co CROSS JOIN q
  JOIN public.deals d ON d.company_id = co.id
   AND d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
  WHERE q.s IS NOT NULL AND public.fn_crm_norm(co.nome) LIKE '%' || q.s || '%'
  UNION
  SELECT d.id
  FROM public.deals d CROSS JOIN q
  LEFT JOIN public.lia_attendances l ON l.id = d.lead_id
  LEFT JOIN public.lia_attendances lc ON lc.id = coalesce(l.merged_into, l.id) AND lc.merged_into IS NULL
  LEFT JOIN public.people pe ON pe.id = d.person_id
  WHERE q.s IS NOT NULL AND d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
    AND lc.nome IS NULL AND pe.nome IS NULL
    AND public.fn_crm_norm(d.deal_title) LIKE '%' || q.s || '%'
  UNION
  SELECT d.id
  FROM public.deals d CROSS JOIN q
  WHERE q.s IS NOT NULL AND d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
    AND d.piperun_deal_id = q.digits
),
stage_map AS MATERIALIZED (
  SELECT x.stage_id, x.stage_name, public.fn_crm_resolve_stage(p_pipeline, x.stage_id, x.stage_name) AS stage_uuid
  FROM (SELECT DISTINCT d.stage_id, d.stage_name FROM public.deals d
        WHERE d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false) x
),
-- Só colunas do negócio: totais e ordenação não dependem do cadastro do lead, então os cadastros
-- (linhas largas) são lidos apenas para os cartões exibidos, não para todos os negócios do funil.
base AS MATERIALIZED (
  SELECT d.id, d.piperun_deal_id, d.value, d.owner_id, d.owner_name, d.stage_name,
         coalesce(d.piperun_created_at, d.created_at) AS created_at,
         coalesce(d.last_contact_at, d.last_stage_updated_at, d.piperun_updated_at, d.updated_at) AS last_at,
         sm.stage_uuid,
         d.lead_id AS raw_lead_id, d.person_id, d.company_id, d.deal_title, d.product
  FROM public.deals d
  LEFT JOIN stage_map sm ON coalesce(sm.stage_id, -1) = coalesce(d.stage_id, -1)
                        AND coalesce(sm.stage_name, chr(1)) = coalesce(d.stage_name, chr(1))
  CROSS JOIN q
  WHERE d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
    AND (p_all
         OR (p_owner_id IS NOT NULL AND d.owner_id = p_owner_id)
         OR (d.owner_id IS NULL AND nullif(btrim(coalesce(p_owner_name, '')), '') IS NOT NULL
             AND public.fn_crm_norm(d.owner_name) = public.fn_crm_norm(p_owner_name)))
    AND (p_from IS NULL OR coalesce(d.piperun_created_at, d.created_at) >= p_from)
    AND (q.s IS NULL OR d.id IN (SELECT si.id FROM search_ids si))
),
ranked AS (
  SELECT b.*, row_number() OVER (
    PARTITION BY b.stage_uuid
    ORDER BY CASE WHEN p_sort = 'value' THEN b.value END DESC NULLS LAST,
             CASE WHEN p_sort = 'created' THEN b.created_at END DESC NULLS LAST,
             CASE WHEN p_sort = 'oldest' THEN b.last_at END ASC NULLS LAST,
             b.last_at DESC NULLS LAST, b.id
  ) AS rn
  FROM base b
),
top AS MATERIALIZED (
  SELECT * FROM ranked WHERE rn <= greatest(1, least(coalesce(p_limit, 40), 500))
),
cards AS (
  SELECT t.id, t.piperun_deal_id, t.value, t.owner_id, t.owner_name, t.stage_name, t.created_at, t.last_at, t.stage_uuid, t.rn,
         lc.id AS lead_id,
         coalesce(nullif(btrim(lc.nome), ''), nullif(btrim(pe.nome), ''), nullif(btrim(t.deal_title), ''), 'Sem nome') AS nome,
         lc.telefone_normalized AS telefone, lc.email,
         coalesce(nullif(btrim(lc.produto_interesse), ''), nullif(btrim(lc.produto_interesse_auto), ''), nullif(btrim(t.product), '')) AS produto,
         co.nome AS empresa
  FROM top t
  LEFT JOIN public.lia_attendances l ON l.id = t.raw_lead_id
  LEFT JOIN public.lia_attendances lc ON lc.id = coalesce(l.merged_into, l.id) AND lc.merged_into IS NULL
  LEFT JOIN public.people pe ON pe.id = t.person_id
  LEFT JOIN public.companies co ON co.id = t.company_id
)
SELECT jsonb_build_object(
  'total_count', (SELECT count(*) FROM base),
  'total_value', (SELECT coalesce(sum(value), 0) FROM base),
  'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('stage_id', stage_uuid, 'count', n, 'value', v))
                      FROM (SELECT stage_uuid, count(*) n, coalesce(sum(value), 0) v FROM base GROUP BY 1) x), '[]'::jsonb),
  'cards', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'piperun_deal_id', r.piperun_deal_id, 'value', r.value, 'owner_id', r.owner_id, 'owner_name', r.owner_name,
      'stage_id', r.stage_uuid, 'stage_name', r.stage_name, 'created_at', r.created_at, 'last_at', r.last_at,
      'lead_id', r.lead_id, 'nome', r.nome, 'telefone', r.telefone, 'email', r.email, 'produto', r.produto, 'empresa', r.empresa,
      'next_activity', (SELECT jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'due_at', a.due_at)
                        FROM public.crm_activities a WHERE a.deal_id = r.id AND a.done_at IS NULL AND a.cancelled_at IS NULL
                        ORDER BY a.due_at NULLS LAST, a.created_at LIMIT 1),
      'open_activities', (SELECT count(*) FROM public.crm_activities a WHERE a.deal_id = r.id AND a.done_at IS NULL AND a.cancelled_at IS NULL)
    ) ORDER BY r.rn) FROM cards r), '[]'::jsonb)
);
$function$;