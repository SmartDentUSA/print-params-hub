-- Reunião cancelada na agenda deixa de contar como atividade em aberto (funil) e como apresentação (dashboard).
-- As funções instaladas são ajustadas no ponto exato; se o trecho esperado não existir, a migração falha sem alterar nada.
DO $$
DECLARE
  r record;
  def text;
  patched text;
  n_board int := 0;
  n_dash int := 0;
BEGIN
  FOR r IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('fn_crm_board', 'fn_crm_dashboard') LOOP
    def := pg_get_functiondef(r.oid);
    IF position('cancelled_at' in def) > 0 THEN
      IF r.proname = 'fn_crm_board' THEN n_board := n_board + 1; ELSE n_dash := n_dash + 1; END IF;
      CONTINUE;
    END IF;
    IF r.proname = 'fn_crm_board' THEN
      patched := replace(def, 'a.deal_id = r.id AND a.done_at IS NULL', 'a.deal_id = r.id AND a.done_at IS NULL AND a.cancelled_at IS NULL');
      IF patched = def THEN RAISE EXCEPTION 'fn_crm_board: trecho das atividades em aberto não encontrado'; END IF;
      n_board := n_board + 1;
    ELSE
      patched := replace(def, 'FROM public.crm_activities a JOIN public.deals d ON d.id = a.deal_id', 'FROM public.crm_activities a JOIN public.deals d ON d.id = a.deal_id AND a.cancelled_at IS NULL');
      IF patched = def THEN RAISE EXCEPTION 'fn_crm_dashboard: trecho das atividades não encontrado'; END IF;
      n_dash := n_dash + 1;
    END IF;
    EXECUTE patched;
  END LOOP;
  IF n_board = 0 OR n_dash = 0 THEN RAISE EXCEPTION 'funções do CRM não encontradas (board %, dashboard %)', n_board, n_dash; END IF;
END $$;