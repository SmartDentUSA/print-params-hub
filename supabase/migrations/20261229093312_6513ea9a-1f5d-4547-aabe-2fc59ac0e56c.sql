CREATE OR REPLACE FUNCTION public.fn_equipment_type(p_cat text, p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $f$
 SELECT CASE
 WHEN p_name ~ '[,;]' OR p_name ~* '\yKit\y' THEN NULL
 WHEN p_name ~* '(teflon|bandeja|resina|resin\y|vitality|filme|tanque|plataforma|ponteira|capa\y|manga|treinamento|curso|imers|assinatura|garantia|frete|cartucho|isoprop|[aá]lcool|luva|fresa\y|cabo\y|vidro|suporte|fonte\y|\ylcd\y|picker|placa m[aã]e|refil|reposi[cç][aã]o|pe[cç]a\y|filtro|\ytela\y)' THEN NULL
 WHEN p_name ~* '(mercury|shape\s*cure|p[oó]s\s*-?\s*cura|wash.*cure|nanoclean|smartwash|equipamento\s*uv|rayshape\s*cure|magnabox|lavadora|curadora)' THEN 'pos_cura'
 WHEN p_name ~* '(\yt\s*[3-7]10\y|scanner.*bancada|bancada.*scanner)' THEN 'scanner_bancada'
 WHEN p_name ~* '(scanner|\yino\s*[12]00\y|\yi\s*[5-9]00\y|trios|primescan|itero|aoralscan)' THEN 'scanner_intraoral'
 WHEN p_name ~* '(impressora|printer|edge\s*mini|mars|saturn|photon|halot|miicraft|pionext|phrozen|prusa|sonic)' THEN 'impressora_3d'
 WHEN p_name ~* '(notebook|avell|laptop)' THEN 'notebook'
 WHEN p_name ~* '(fresadora|milling)' THEN 'fresadora'
 WHEN p_cat = 'Software CAD/CAM' OR p_name ~* '(exocad|dentalcad|\ycad\y|software|licen[cç])' THEN 'software_cad'
 WHEN p_cat = 'Hardware' THEN 'notebook'
 END
$f$;
CREATE OR REPLACE FUNCTION public.fn_equipment_brand(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $f$
 SELECT CASE
 WHEN p_name ~ '[,;]' THEN NULL
 WHEN p_name ~* '(notebook|avell)' THEN CASE WHEN p_name ~* 'avell' THEN 'Avell' END
 WHEN p_name ~* '(blz|\yino\s*[12]00\y)' THEN 'BLZ'
 WHEN p_name ~* '(medit|\yi\s*[5-9]00\y|\yt\s*[3-7]10\y)' THEN 'Medit'
 WHEN p_name ~* '(rayshape|ray shape|edge\s*mini|shape\s*cure)' THEN 'RayShape'
 WHEN p_name ~* '(elegoo|eleggo|mercury)' THEN 'Elegoo'
 WHEN p_name ~* '(nanoclean|smartwash|smartmake)' THEN 'SmartDent'
 WHEN p_name ~* 'exocad' THEN 'exocad'
 WHEN p_name ~* '(3shape|trios)' THEN '3Shape'
 END
$f$;
CREATE OR REPLACE FUNCTION public.fn_equipment_model_key(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $f$
 SELECT regexp_replace(lower(regexp_replace(coalesce(p_name,''), '(scanner|intraoral|impressora|3d|de bancada|notebook)', '', 'gi')), '[^a-z0-9]', '', 'g')
$f$;
CREATE OR REPLACE FUNCTION public.fn_merge_flat_equipment()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $f$
DECLARE f record; v_ids uuid[]; v_id uuid; v_upd integer:=0; v_ins integer:=0; v_cnt integer;
BEGIN
 FOR f IN
 WITH flat AS (
 SELECT l.id lead_id, v.etype declared_type, v.model, v.serial, v.act
 FROM public.lia_attendances l CROSS JOIN LATERAL (VALUES
 ('scanner_intraoral',l.equip_scanner,l.equip_scanner_serial,l.equip_scanner_ativacao),
 ('scanner_bancada',l.equip_scanner_bancada,l.equip_scanner_bancada_serial,l.equip_scanner_bancada_ativacao),
 ('impressora_3d',l.equip_impressora,l.equip_impressora_serial,l.equip_impressora_ativacao),
 ('pos_cura',l.equip_pos_impressao,l.equip_pos_impressao_serial,l.equip_pos_impressao_ativacao),
 ('notebook',l.equip_notebook,l.equip_notebook_serial,l.equip_notebook_ativacao),
 ('fresadora',l.equip_fresadora,l.equip_fresadora_serial,l.equip_fresadora_ativacao),
 ('software_cad',l.equip_cad,l.equip_cad_serial,l.equip_cad_ativacao)) v(etype,model,serial,act)
 WHERE l.merged_into IS NULL AND nullif(btrim(v.model),'') IS NOT NULL
 ), parts AS (
 SELECT lead_id,btrim(s) model, declared_type,
 CASE WHEN model !~ '[,;]' THEN nullif(btrim(serial),'') END serial,
 CASE WHEN model !~ '[,;]' THEN act END act
 FROM flat CROSS JOIN LATERAL regexp_split_to_table(model,'[,;]') s)
 SELECT DISTINCT lead_id,model,coalesce(public.fn_equipment_type(NULL,model),declared_type) etype,serial,act
 FROM parts WHERE public.fn_equipment_type(NULL,model) IS NOT NULL
 LOOP
  SELECT array_agg(u.id) INTO v_ids FROM public.lead_equipment_units u
   WHERE u.lead_id=f.lead_id AND u.equipment_type=f.etype
   AND public.fn_equipment_model_key(u.model)=public.fn_equipment_model_key(f.model);
  IF coalesce(cardinality(v_ids),0)=0 THEN
   INSERT INTO public.lead_equipment_units(lead_id,equipment_type,brand,model,serial_number,activation_date,origin,source)
   VALUES(f.lead_id,f.etype,public.fn_equipment_brand(f.model),f.model,f.serial,f.act,
    CASE WHEN f.serial IS NOT NULL THEN 'smartdent' ELSE 'declarado' END,'lia_flat') ON CONFLICT DO NOTHING;
   GET DIAGNOSTICS v_cnt=ROW_COUNT; v_ins:=v_ins+v_cnt;
  ELSIF cardinality(v_ids)=1 THEN
   v_id:=v_ids[1];
   UPDATE public.lead_equipment_units u SET serial_number=coalesce(nullif(btrim(u.serial_number),''),f.serial),activation_date=coalesce(u.activation_date,f.act)
   WHERE u.id=v_id AND (nullif(btrim(u.serial_number),'') IS NULL AND f.serial IS NOT NULL OR u.activation_date IS NULL AND f.act IS NOT NULL)
   AND (f.serial IS NULL OR NOT EXISTS(SELECT 1 FROM public.lead_equipment_units x WHERE x.id<>v_id AND x.equipment_type=f.etype AND lower(x.serial_number)=lower(f.serial)));
   GET DIAGNOSTICS v_cnt=ROW_COUNT; v_upd:=v_upd+v_cnt;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('atualizadas',v_upd,'inseridas_declaradas',v_ins);
END $f$;
REVOKE ALL ON FUNCTION public.fn_merge_flat_equipment() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fn_merge_flat_equipment() TO service_role;