-- Licenças RMS: leitura e edição direta só para administradores (vendedor lê pela ficha do lead, via servidor, só a própria carteira).
drop policy if exists "Authenticated can view payment units" on public.stripe_payment_units;
drop policy if exists "Authenticated can insert payment units" on public.stripe_payment_units;
drop policy if exists "Authenticated can update payment units" on public.stripe_payment_units;
drop policy if exists "Authenticated can delete payment units" on public.stripe_payment_units;
create policy "Admins read payment units" on public.stripe_payment_units for select to authenticated using (public.is_admin((select auth.uid())));
create policy "Admins insert payment units" on public.stripe_payment_units for insert to authenticated with check (public.is_admin((select auth.uid())));
create policy "Admins update payment units" on public.stripe_payment_units for update to authenticated
  using (public.is_admin((select auth.uid()))) with check (public.is_admin((select auth.uid())));
create policy "Admins delete payment units" on public.stripe_payment_units for delete to authenticated using (public.is_admin((select auth.uid())));

revoke all on public.stripe_sale_references, public.stripe_unit_field_audit from anon;

-- Indicadores: só assinaturas de verdade (com ID de assinatura da Stripe) entram na contagem por situação.
do $do$
declare v_def text; v_old text := 'from public.stripe_subscriptions s) z group by 1, 2'; v_new text := 'from public.stripe_subscriptions s where s.stripe_subscription_id is not null) z group by 1, 2';
begin
  v_def := pg_get_functiondef('public.stripe_bi_overview(date, date)'::regprocedure);
  if position(v_new in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'stripe_bi_overview: trecho das assinaturas não encontrado exatamente uma vez';
  end if;
  execute replace(v_def, v_old, v_new);
end $do$;