-- Pessoa e empresa de cada negócio vêm do próprio negócio do PipeRun, não da ficha atual do lead.
-- Cada trecho é pulado se já estiver aplicado.
DO $do$
DECLARE d text; r text[];
BEGIN
  d := pg_get_functiondef('public.fn_sync_normalized_from_lead(uuid)'::regprocedure);
  FOREACH r SLICE 1 IN ARRAY ARRAY[
    ['v_person_id, v_company_id, p_lead_id,',
     $a$CASE WHEN v_deal_element ? 'person_id' THEN (SELECT id FROM people WHERE piperun_person_id = NULLIF(regexp_replace(COALESCE(v_deal_element->>'person_id',''), '\D', '', 'g'), '')::bigint) ELSE v_person_id END,
        CASE WHEN v_deal_element ? 'company_id' THEN (SELECT id FROM companies WHERE piperun_company_id = NULLIF(regexp_replace(COALESCE(v_deal_element->>'company_id',''), '\D', '', 'g'), '')::bigint) ELSE v_company_id END,
        p_lead_id,$a$],
    ['person_id = COALESCE(EXCLUDED.person_id, deals.person_id)',
     $a$person_id = CASE WHEN v_deal_element ? 'backfill_archive_v1' AND v_deal_element->>'person_id' IS NULL THEN NULL ELSE COALESCE(EXCLUDED.person_id, deals.person_id) END$a$],
    ['company_id = COALESCE(EXCLUDED.company_id, deals.company_id)',
     $a$company_id = CASE WHEN v_deal_element ? 'backfill_archive_v1' AND v_deal_element->>'company_id' IS NULL THEN NULL ELSE COALESCE(EXCLUDED.company_id, deals.company_id) END$a$],
    -- Pessoa/empresa que só o negócio conhece: cria o cadastro pelo código, sem adivinhar dados.
    ['      INSERT INTO deals (',
     $a$      INSERT INTO companies (piperun_company_id, nome, type, is_active)
      SELECT x, 'Empresa #' || x, 'company', true FROM (SELECT NULLIF(regexp_replace(COALESCE(v_deal_element->>'company_id',''), '\D', '', 'g'), '')::int AS x) s
      WHERE x > 0 ON CONFLICT (piperun_company_id) DO NOTHING;
      INSERT INTO people (piperun_person_id, nome)
      SELECT x, 'Pessoa #' || x FROM (SELECT NULLIF(regexp_replace(COALESCE(v_deal_element->>'person_id',''), '\D', '', 'g'), '')::int AS x) s
      WHERE x > 0 ON CONFLICT (piperun_person_id) DO NOTHING;

      INSERT INTO deals ($a$]
  ] LOOP
    IF position(r[2] in d) > 0 THEN CONTINUE; END IF;
    IF position(r[1] in d) = 0 THEN RAISE EXCEPTION 'trecho nao encontrado: %', r[1]; END IF;
    d := replace(d, r[1], r[2]);
  END LOOP;
  EXECUTE d;

  -- Negócios do PipeRun (inclusive os importados do histórico) não herdam a identidade da ficha.
  d := pg_get_functiondef('public.fn_graph_link_deals(integer)'::regprocedure);
  d := replace(d, $a$d.deal_source IS DISTINCT FROM 'piperun'$a$, $a$COALESCE(d.deal_source, '') NOT LIKE 'piperun%'$a$);
  IF position('NOT LIKE ''piperun%''' in d) = 0 THEN
    d := replace(d, 'WHERE d.lead_id IS NOT NULL', $a$WHERE d.lead_id IS NOT NULL AND COALESCE(d.deal_source, '') NOT LIKE 'piperun%'$a$);
  END IF;
  EXECUTE d;
END $do$;
