-- "Scanner Intraoral BLZ INO200" e "INO 200 - BLZ" são o mesmo modelo; marca sem modelo continua sendo só a marca.
CREATE OR REPLACE FUNCTION public.fn_equipment_model_key(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $f$
 WITH a AS (SELECT regexp_replace(lower(coalesce(p_name,'')), '(a impressora 3d para odontologia|scanner|intraoral|impressora|3d|de bancada|notebook|equipamento)', '', 'g') n)
 SELECT coalesce(nullif(regexp_replace(regexp_replace(n, '(blz|medit|elegoo|eleggo|ray\s?shape)', '', 'g'), '[^a-z0-9+]', '', 'g'), ''), regexp_replace(n, '[^a-z0-9]', '', 'g')) FROM a
$f$;
