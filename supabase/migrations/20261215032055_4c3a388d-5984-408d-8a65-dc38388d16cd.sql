DO $mig$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('painel_comercial_atividades','painel_comercial_funil','painel_comercial_kpis_cache','painel_comercial_origens','painel_comercial_top_produtos','painel_comercial_vendedores')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon', r.sig);
  END LOOP;
END $mig$;