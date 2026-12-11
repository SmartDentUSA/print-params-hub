DO $tests$
DECLARE c record; actual bigint; expected bigint;
BEGIN
FOR c IN SELECT * FROM (VALUES
('abertos','open',NULL::text,NULL::text,NULL::text,NULL::text),('ganhos','won',NULL,NULL,NULL,NULL),('perdidos','lost',NULL,NULL,NULL,NULL),('excluidos','deleted',NULL,NULL,NULL,NULL),('origem','open','SDR',NULL,NULL,NULL),('produto','open',NULL,'Chairside',NULL,NULL),('area','open',NULL,NULL,'CLÍNICA',NULL),('especialidade','open',NULL,NULL,NULL,'IMPLANTO'),('combinados','open','SDR','Chairside',NULL,NULL)
) AS cases(name,status,origin,product,area,specialty)
LOOP
actual := (public.fn_crm_board_filtered(18784,true,NULL,NULL,NULL,1,'recent',NULL,c.status,c.origin,c.product,c.area,c.specialty)->>'total_count')::bigint;
SELECT count(*) INTO expected FROM public.deals d LEFT JOIN public.lia_attendances l ON l.id=d.lead_id AND l.merged_into IS NULL
WHERE d.pipeline_id=18784 AND CASE WHEN c.status='deleted' THEN coalesce(d.is_deleted,false) ELSE NOT coalesce(d.is_deleted,false) AND d.status=CASE c.status WHEN 'won' THEN 'ganha' WHEN 'lost' THEN 'perdida' ELSE 'aberta' END END
AND (c.origin IS NULL OR public.fn_crm_norm(coalesce(nullif(btrim(l.origem_primeiro_contato),''),nullif(btrim(l.origem_campanha),''),nullif(btrim(l.form_name),''),l.source)) LIKE '%'||public.fn_crm_norm(c.origin)||'%')
AND (c.product IS NULL OR public.fn_crm_norm(coalesce(nullif(btrim(l.produto_interesse),''),nullif(btrim(l.produto_interesse_auto),''),d.product)) LIKE '%'||public.fn_crm_norm(c.product)||'%')
AND (c.area IS NULL OR public.fn_crm_norm(l.area_atuacao) LIKE '%'||public.fn_crm_norm(c.area)||'%')
AND (c.specialty IS NULL OR public.fn_crm_norm(l.especialidade) LIKE '%'||public.fn_crm_norm(c.specialty)||'%');
IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Filter %: actual %, expected %',c.name,actual,expected; END IF;
END LOOP;
IF has_function_privilege('anon','public.fn_crm_board_filtered(integer,boolean,integer,text,text,integer,text,timestamptz,text,text,text,text,text)','EXECUTE') OR has_function_privilege('authenticated','public.fn_crm_board_filtered(integer,boolean,integer,text,text,integer,text,timestamptz,text,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Board exposed'; END IF;
END $tests$;