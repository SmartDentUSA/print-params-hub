-- As leituras do BI passam a respeitar a RLS de quem chama (a conferência de administrador continua dentro delas).
alter function public.stripe_bi_overview(date, date) security invoker;
alter function public.stripe_bi_units() security invoker;
grant execute on function public.stripe_unit_facts(uuid) to authenticated;
grant execute on function public.stripe_canonical_lead(uuid) to authenticated;