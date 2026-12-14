ALTER TABLE public.smartops_short_links DROP CONSTRAINT smartops_short_links_default_target_check;
ALTER TABLE public.smartops_short_links ADD CONSTRAINT smartops_short_links_default_target_check CHECK (default_target IN ('form','landing_page','whatsapp','sdr'));
DO $$ DECLARE definition text; BEGIN
 SELECT pg_get_functiondef(p.oid) INTO definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='generate_short_link' AND p.pronargs=2;
 IF position('(''form'',''landing_page'',''whatsapp'')' IN definition)=0 THEN RAISE EXCEPTION 'Unexpected generate_short_link definition'; END IF;
 definition := replace(definition, '(''form'',''landing_page'',''whatsapp'')', '(''form'',''landing_page'',''whatsapp'',''sdr'')');
 definition := replace(definition, '  SELECT short_code INTO v_existing', '  IF p_target = ''sdr'' AND NOT EXISTS (SELECT 1 FROM public.smartops_forms f WHERE f.slug = p_form_slug AND f.form_purpose IN (''sdr_captacao'', ''captacao'')) THEN RAISE EXCEPTION ''SDR links require a commercial capture form''; END IF;
  SELECT short_code INTO v_existing');
 EXECUTE definition;
END $$;
CREATE OR REPLACE FUNCTION public.fn_form_sdr_short_link() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN
 IF NEW.form_purpose IN ('sdr_captacao','captacao') AND NEW.slug IS NOT NULL AND length(trim(NEW.slug))>0 THEN PERFORM public.generate_short_link(NEW.slug,'sdr'::varchar); END IF; RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.fn_form_sdr_short_link() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trg_form_sdr_short_link AFTER INSERT OR UPDATE OF slug,form_purpose ON public.smartops_forms FOR EACH ROW EXECUTE FUNCTION public.fn_form_sdr_short_link();
DO $$ DECLARE f record; BEGIN FOR f IN SELECT slug FROM public.smartops_forms WHERE form_purpose IN ('sdr_captacao','captacao') AND slug IS NOT NULL AND length(trim(slug))>0 LOOP PERFORM public.generate_short_link(f.slug,'sdr'::varchar); END LOOP; END $$;