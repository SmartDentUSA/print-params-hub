-- Correção dos dados em lotes pequenos e retomáveis; o valor anterior fica em lead_enrichment_audit
-- (source = 'equipment_model_correction'). Caso com série e mais de um modelo não é tocado.
CREATE OR REPLACE FUNCTION public.fn_equipment_not_equipment(p_name text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $f$
 -- o termo precisa abrir a descrição: "Impressora X + 1 kg de resina" é pacote, não acessório
 SELECT public.fn_equipment_type(NULL,p_name) IS NULL AND p_name !~* '^\W*(\d\s*)?(impressora|scanner|equipamento|notebook|kit chairside)'
  AND p_name ~* '^.{0,22}(teflon|bandeja|resina|vitality|filme|tanque|ponteira|\ycurso|fresas?\y|\ycabo\y|vidro|suporte|\yfonte\y|picker|refil|filtro|\yblocos?\y|\ypontas?\y|\yfita\y|\yplaca\y|cristal|forma[cç][aã]o|imers[aã]o|\yspray\y|\ypainel\y|smartmake|glaze|god[eê]\y|a cura final)'
$f$;

CREATE OR REPLACE FUNCTION public.fn_correct_equipment_units(p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $f$
DECLARE u record; v_parts text[]; v_own text; v_p text; v_dup uuid; v_note text; v_new jsonb; v_fix int:=0; v_off int:=0; v_add int:=0; v_n int;
BEGIN
 FOR u IN SELECT e.* FROM lead_equipment_units e WHERE e.status='active' AND nullif(btrim(e.serial_number),'') IS NULL AND e.deal_id IS NULL
   AND (e.model ~ '[;,]\s|;' OR public.fn_equipment_type(NULL,e.model) <> e.equipment_type OR public.fn_equipment_not_equipment(e.model))
   AND NOT EXISTS (SELECT 1 FROM lead_enrichment_audit a WHERE a.lead_id=e.lead_id AND a.source='equipment_model_correction' AND a.previous_values->>'id'=e.id::text)
   ORDER BY e.id LIMIT greatest(1,least(p_limit,200)) FOR UPDATE SKIP LOCKED
 LOOP
  -- um trecho por modelo, na ordem escrita
  SELECT array_agg(p ORDER BY o) INTO v_parts FROM (
    SELECT DISTINCT ON (public.fn_equipment_model_key(btrim(s))) btrim(s) p, o FROM regexp_split_to_table(u.model,'[;,]\s+|;') WITH ORDINALITY x(s,o)
     WHERE public.fn_equipment_type(NULL,btrim(s)) IS NOT NULL ORDER BY public.fn_equipment_model_key(btrim(s)), o) q;
  v_note := concat_ws(E'\n', nullif(u.notes,''), 'Descrição original: '||u.model||' (registrada como '||u.equipment_type||').');
  IF v_parts IS NULL THEN
   IF public.fn_equipment_not_equipment(u.model) THEN
    v_new := jsonb_build_object('status','inactive','motivo','acessorio_insumo_ou_servico');
    UPDATE lead_equipment_units SET status='inactive', notes=v_note||' Não é equipamento.' WHERE id=u.id; v_off:=v_off+1;
   ELSE
    v_new := jsonb_build_object('ambiguo',true);
   END IF;
  ELSE
   SELECT p INTO v_own FROM unnest(v_parts) WITH ORDINALITY x(p,o) ORDER BY (public.fn_equipment_type(NULL,p)=u.equipment_type) DESC, o LIMIT 1;
   SELECT x.id INTO v_dup FROM lead_equipment_units x WHERE x.lead_id=u.lead_id AND x.id<>u.id AND x.status='active'
     AND x.equipment_type=public.fn_equipment_type(NULL,v_own) AND public.fn_equipment_model_key(x.model)=public.fn_equipment_model_key(v_own) LIMIT 1;
   v_new := jsonb_build_object('equipment_type',public.fn_equipment_type(NULL,v_own),'model',v_own,'modelos',to_jsonb(v_parts),'mesmo_modelo_em',v_dup);
   UPDATE lead_equipment_units SET equipment_type=public.fn_equipment_type(NULL,v_own), model=v_own,
     brand=coalesce(public.fn_equipment_brand(v_own), CASE WHEN cardinality(v_parts)=1 THEN u.brand END),
     status=CASE WHEN v_dup IS NULL THEN u.status ELSE 'inactive' END,
     notes=v_note||coalesce(' Mesmo modelo já registrado na unidade '||v_dup||'.','') WHERE id=u.id;
   v_fix:=v_fix+1;
   FOREACH v_p IN ARRAY v_parts LOOP
    CONTINUE WHEN v_p=v_own OR EXISTS (SELECT 1 FROM lead_equipment_units x WHERE x.lead_id=u.lead_id AND x.equipment_type=public.fn_equipment_type(NULL,v_p) AND public.fn_equipment_model_key(x.model)=public.fn_equipment_model_key(v_p));
    INSERT INTO lead_equipment_units(lead_id,equipment_type,brand,model,origin,source,nfe_number,notes)
    VALUES(u.lead_id,public.fn_equipment_type(NULL,v_p),public.fn_equipment_brand(v_p),v_p,u.origin,u.source,u.nfe_number,
     'Separado da unidade '||u.id||'. Descrição original: '||u.model||'. Datas ficam na unidade original.');
    v_add:=v_add+1;
   END LOOP;
  END IF;
  INSERT INTO lead_enrichment_audit(lead_id,source,source_priority,fields_updated,previous_values,new_values)
  VALUES(u.lead_id,'equipment_model_correction',1,ARRAY['lead_equipment_units'],to_jsonb(u),v_new);
 END LOOP;
 RETURN jsonb_build_object('corrigidas',v_fix,'inativadas_nao_equipamento',v_off,'separadas_novas',v_add);
END $f$;

CREATE OR REPLACE FUNCTION public.fn_correct_equipment_ficha(p_limit integer DEFAULT 50, p_after uuid DEFAULT '00000000-0000-0000-0000-000000000000')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $f$
DECLARE l record; v_types jsonb := '{"equip_scanner":"scanner_intraoral","equip_scanner_bancada":"scanner_bancada","equip_impressora":"impressora_3d","equip_pos_impressao":"pos_cura","equip_notebook":"notebook","equip_fresadora":"fresadora","equip_cad":"software_cad"}';
 v_old jsonb; v_new jsonb; v_f text; v_t text; v_cur text; v_p record; v_skip boolean; v_fix int:=0; v_amb int:=0; v_seen int:=0; v_last uuid:=p_after;
BEGIN
 FOR l IN SELECT a.id, to_jsonb(a) j FROM lia_attendances a WHERE a.merged_into IS NULL AND a.id>p_after
   AND coalesce(a.equip_scanner,a.equip_scanner_bancada,a.equip_impressora,a.equip_pos_impressao,a.equip_notebook,a.equip_fresadora,a.equip_cad) IS NOT NULL
   ORDER BY a.id LIMIT greatest(1,least(p_limit,1000))
 LOOP
  v_seen:=v_seen+1; v_last:=l.id; v_skip:=false;
  SELECT jsonb_object_agg(k, nullif(btrim(l.j->>k),'')) INTO v_old FROM jsonb_object_keys(v_types) k;
  v_new:='{}';
  FOR v_f IN SELECT k FROM jsonb_object_keys(v_types) k LOOP   -- o que fica no próprio campo
   SELECT string_agg(btrim(s),', ' ORDER BY o) INTO v_cur FROM regexp_split_to_table(v_old->>v_f,'[;,]\s+|;') WITH ORDINALITY x(s,o)
    WHERE btrim(s)<>'' AND NOT public.fn_equipment_not_equipment(btrim(s)) AND coalesce(public.fn_equipment_type(NULL,btrim(s)),v_types->>v_f)=v_types->>v_f;
   v_new:=v_new||jsonb_build_object(v_f,v_cur);
  END LOOP;
  FOR v_p IN SELECT k f, btrim(s) p, (SELECT t.key FROM jsonb_each_text(v_types) t WHERE t.value=public.fn_equipment_type(NULL,btrim(s))) t
    FROM jsonb_object_keys(v_types) k CROSS JOIN LATERAL regexp_split_to_table(v_old->>k,'[;,]\s+|;') s
    WHERE public.fn_equipment_type(NULL,btrim(s)) <> v_types->>k LOOP   -- o que muda de campo
   v_t:=v_p.t; v_cur:=v_new->>v_t;
   CONTINUE WHEN EXISTS (SELECT 1 FROM regexp_split_to_table(v_cur,'[;,]\s+|;') s WHERE public.fn_equipment_model_key(btrim(s))=public.fn_equipment_model_key(v_p.p));
   v_new:=v_new||jsonb_build_object(v_t,concat_ws(', ',v_cur,v_p.p));
  END LOOP;
  -- compara sem contar só a pontuação da junção
  SELECT coalesce(jsonb_object_agg(k,v_new->k),'{}') INTO v_new FROM jsonb_object_keys(v_types) k
   WHERE regexp_replace(coalesce(v_new->>k,''),'[;,\s]+','','g') <> regexp_replace(coalesce(v_old->>k,''),'[;,\s]+','','g');
  CONTINUE WHEN v_new='{}';
  -- campo que tem série ou ativação: não dá para saber a qual modelo pertencem
  SELECT bool_or(nullif(btrim(l.j->>(k||'_serial')),'') IS NOT NULL OR nullif(l.j->>(k||'_ativacao'),'') IS NOT NULL) INTO v_skip FROM jsonb_object_keys(v_new) k;
  IF v_skip THEN v_amb:=v_amb+1; CONTINUE; END IF;
  UPDATE lia_attendances SET
   equip_scanner=CASE WHEN v_new?'equip_scanner' THEN v_new->>'equip_scanner' ELSE equip_scanner END,
   equip_scanner_bancada=CASE WHEN v_new?'equip_scanner_bancada' THEN v_new->>'equip_scanner_bancada' ELSE equip_scanner_bancada END,
   equip_impressora=CASE WHEN v_new?'equip_impressora' THEN v_new->>'equip_impressora' ELSE equip_impressora END,
   equip_pos_impressao=CASE WHEN v_new?'equip_pos_impressao' THEN v_new->>'equip_pos_impressao' ELSE equip_pos_impressao END,
   equip_notebook=CASE WHEN v_new?'equip_notebook' THEN v_new->>'equip_notebook' ELSE equip_notebook END,
   equip_fresadora=CASE WHEN v_new?'equip_fresadora' THEN v_new->>'equip_fresadora' ELSE equip_fresadora END,
   equip_cad=CASE WHEN v_new?'equip_cad' THEN v_new->>'equip_cad' ELSE equip_cad END
  WHERE id=l.id;
  INSERT INTO lead_enrichment_audit(lead_id,source,source_priority,fields_updated,previous_values,new_values)
  SELECT l.id,'equipment_model_correction',1,array_agg(k),jsonb_object_agg(k,v_old->k),v_new FROM jsonb_object_keys(v_new) k;
  v_fix:=v_fix+1;
 END LOOP;
 RETURN jsonb_build_object('lidas',v_seen,'corrigidas',v_fix,'ambiguas',v_amb,'proximo',v_last);
END $f$;
REVOKE ALL ON FUNCTION public.fn_correct_equipment_units(integer), public.fn_correct_equipment_ficha(integer,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_correct_equipment_units(integer), public.fn_correct_equipment_ficha(integer,uuid) TO service_role;
