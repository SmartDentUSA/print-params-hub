DO $migration$
DECLARE def text;
  hdr text := 'p_specialty text DEFAULT NULL::text)';
  a text := 'p_specialty IS NOT NULL)';
  b text := $$AND (p_specialty IS NULL OR public.fn_crm_norm(lc.especialidade) LIKE '%' || public.fn_crm_norm(p_specialty) || '%')$$;
  c text := 'AND p_specialty IS NULL) OR d.id IN';
  declared text := $$(coalesce(nullif(btrim(%1$s), ''), nullif(btrim(%2$s), '')) IS NOT NULL AND coalesce(nullif(btrim(%1$s), ''), nullif(btrim(%2$s), '')) !~* '^(sim|n[ãÃa]o( .*)?|nenhuma?|n/a|-|true|false|yes|no)$')$$;
  scanner text; printer text;
BEGIN
  SELECT pg_get_functiondef(oid) INTO STRICT def FROM pg_proc WHERE proname='fn_crm_board_filtered' AND pronamespace='public'::regnamespace;
  IF position(hdr in def) = 0 OR position(a in def) = 0 OR position(b in def) = 0 OR position(c in def) = 0 THEN RAISE EXCEPTION 'Board filter text changed'; END IF;
  scanner := format(declared, 'lc.scanner_marca', 'lc.equip_scanner');
  printer := format(declared, 'lc.impressora_modelo', 'lc.equip_impressora');
  def := replace(def, hdr, 'p_specialty text DEFAULT NULL::text, p_scanner text DEFAULT NULL::text, p_printer text DEFAULT NULL::text, p_training text DEFAULT NULL::text, p_nps text DEFAULT NULL::text)');
  def := replace(def, a, 'p_specialty IS NOT NULL OR p_scanner IS NOT NULL OR p_printer IS NOT NULL OR p_training IS NOT NULL OR p_nps IS NOT NULL)');
  def := replace(def, b, b || $new$
      AND (p_scanner IS NULL OR (p_scanner = 'yes') = coalesce($new$ || scanner || $new$, false))
      AND (p_printer IS NULL OR (p_printer = 'yes') = coalesce($new$ || printer || $new$, false))
      AND (p_training IS NULL OR CASE p_training
            WHEN 'none' THEN NOT EXISTS (SELECT 1 FROM public.smartops_course_enrollments e WHERE e.lead_id = d.lead_id)
            ELSE EXISTS (SELECT 1 FROM public.smartops_course_enrollments e WHERE e.lead_id = d.lead_id AND e.status = p_training) END)
      AND (p_nps IS NULL OR (p_nps = 'answered') = EXISTS (SELECT 1 FROM public.smartops_nps_responses n WHERE n.lead_id = d.lead_id))$new$);
  def := replace(def, c, 'AND p_specialty IS NULL AND p_scanner IS NULL AND p_printer IS NULL AND p_training IS NULL AND p_nps IS NULL) OR d.id IN');
  DROP FUNCTION public.fn_crm_board_filtered(integer,boolean,integer,text,text,integer,text,timestamptz,text,text,text,text,text);
  EXECUTE def;
END $migration$;
REVOKE ALL ON FUNCTION public.fn_crm_board_filtered(integer,boolean,integer,text,text,integer,text,timestamptz,text,text,text,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_crm_board_filtered(integer,boolean,integer,text,text,integer,text,timestamptz,text,text,text,text,text,text,text,text,text) TO service_role;
CREATE INDEX IF NOT EXISTS smartops_course_enrollments_lead_id_idx ON public.smartops_course_enrollments (lead_id);
CREATE INDEX IF NOT EXISTS smartops_nps_responses_lead_id_idx ON public.smartops_nps_responses (lead_id);

DO $tests$
DECLARE c record; actual bigint; expected bigint;
BEGIN
FOR c IN SELECT * FROM (VALUES ('sem filtro',NULL::text,NULL::text,NULL::text,NULL::text),('scanner','yes',NULL,NULL,NULL),('sem impressora',NULL,'no',NULL,NULL),('agendado',NULL,NULL,'agendado',NULL),('finalizado',NULL,NULL,'finalizado',NULL),('sem treinamento',NULL,NULL,'none',NULL),('nps',NULL,NULL,NULL,'answered'),('sem nps',NULL,NULL,NULL,'pending')) AS t(name,scanner,printer,training,nps)
LOOP
  actual := (public.fn_crm_board_filtered(83896,true,NULL,NULL,NULL,1,'recent',NULL,'open',NULL,NULL,NULL,NULL,c.scanner,c.printer,c.training,c.nps)->>'total_count')::bigint;
  SELECT count(*) INTO expected FROM public.deals d LEFT JOIN public.lia_attendances l ON l.id=d.lead_id AND l.merged_into IS NULL
  WHERE d.pipeline_id=83896 AND NOT coalesce(d.is_deleted,false) AND d.status='aberta'
    AND (c.scanner IS NULL OR (c.scanner='yes') = coalesce(coalesce(nullif(btrim(l.scanner_marca),''),nullif(btrim(l.equip_scanner),'')) IS NOT NULL AND coalesce(nullif(btrim(l.scanner_marca),''),nullif(btrim(l.equip_scanner),'')) !~* '^(sim|n[ãÃa]o( .*)?|nenhuma?|n/a|-|true|false|yes|no)$', false))
    AND (c.printer IS NULL OR (c.printer='yes') = coalesce(coalesce(nullif(btrim(l.impressora_modelo),''),nullif(btrim(l.equip_impressora),'')) IS NOT NULL AND coalesce(nullif(btrim(l.impressora_modelo),''),nullif(btrim(l.equip_impressora),'')) !~* '^(sim|n[ãÃa]o( .*)?|nenhuma?|n/a|-|true|false|yes|no)$', false))
    AND (c.training IS NULL OR CASE c.training WHEN 'none' THEN NOT EXISTS (SELECT 1 FROM public.smartops_course_enrollments e WHERE e.lead_id=d.lead_id) ELSE EXISTS (SELECT 1 FROM public.smartops_course_enrollments e WHERE e.lead_id=d.lead_id AND e.status=c.training) END)
    AND (c.nps IS NULL OR (c.nps='answered') = EXISTS (SELECT 1 FROM public.smartops_nps_responses n WHERE n.lead_id=d.lead_id));
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Filter %: actual %, expected %', c.name, actual, expected; END IF;
END LOOP;
IF has_function_privilege('anon','public.fn_crm_board_filtered(integer,boolean,integer,text,text,integer,text,timestamptz,text,text,text,text,text,text,text,text,text)','EXECUTE') OR has_function_privilege('authenticated','public.fn_crm_board_filtered(integer,boolean,integer,text,text,integer,text,timestamptz,text,text,text,text,text,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Board exposed'; END IF;
END $tests$;