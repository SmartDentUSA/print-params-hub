-- Mesmas regras de _shared/equipment-classification.ts: blocos CAD, placas, fitas e cursos não são equipamentos.
CREATE OR REPLACE FUNCTION public.fn_equipment_type(p_cat text, p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $f$
 SELECT CASE
 WHEN p_name ~ '[,;]' OR p_name ~* '\yKit\y' THEN NULL
 WHEN p_name ~* '(teflon|bandeja|resina|resin\y|vitality|filme|tanque|plataforma|ponteira|capa\y|manga|treinamento|curso|imers|assinatura|garantia|frete|cartucho|isoprop|[aá]lcool|luva|fresa\y|cabo\y|vidro|suporte|fonte\y|\ylcd\y|picker|refil|reposi[cç][aã]o|pe[cç]a\y|filtro|\ytela\y|\yblocos?\y|\ypontas?\y|\yfita\y|\yplaca\y|cristal|\ybase d|forma[cç][aã]o|\yspray\y|\ypainel\y)' THEN NULL
 WHEN p_name ~* '(mercury|shape\s*cure|p[oó]s\s*-?\s*cura|wash.*cure|nanoclean|smartwash|equipamento\s*uv|rayshape\s*cure|magnabox|lavadora|curadora|\ycure\s*(\+|box)|asiga cure|fabcure|nanocure|\ycuring\y|\yuv\s*-?\s*0?2\y)' THEN 'pos_cura'
 WHEN p_name ~* '(\yt\s*[3-7]10\y|scanner.*bancada|bancada.*scanner|autoscan)' THEN 'scanner_bancada'
 WHEN p_name ~* '(scanner|\yino\s*[12]00\y|\yi\s*[5-9]00\y|trios|primescan|itero|aoralscan|\ycs\s*3[5-8]00\y|virtuo|omnicam|\ysirios\y|\ypanda p\d)' THEN 'scanner_intraoral'
 WHEN p_name ~* '(impressora|printer|edge\s*mini|\ymars\y|\ysaturn\y|photon|halot|miicraft|pionext|phrozen|prusa|\ysonic\y|asiga (max|pro|ultra)|anycubic mono|flashforge hunter)' THEN 'impressora_3d'
 WHEN p_name ~* '(notebook|avell|laptop)' THEN 'notebook'
 WHEN p_name ~* '(fresadora|milling)' THEN 'fresadora'
 WHEN p_cat = 'Software CAD/CAM' OR p_name ~* '(exocad|dentalcad|\ycad\y|software|licen[cç])' THEN 'software_cad'
 WHEN p_cat = 'Hardware' THEN 'notebook'
 END
$f$;
