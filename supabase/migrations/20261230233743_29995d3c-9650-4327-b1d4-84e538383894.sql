-- BI Stripe RMS e licenças por unidade: histórico de ciclo de vida/falhas por ID exato, referências comerciais
-- da planilha, auditoria de campos e leituras restritas (administrador / serviço).

-- 1) Campos comerciais e de instalação por unidade (sempre com a fonte)
alter table public.stripe_payment_units
  add column if not exists data_venda date,
  add column if not exists data_venda_fonte text,
  add column if not exists vendedor_informado text,
  add column if not exists vendedor_fonte text,
  add column if not exists instalacao_data date,
  add column if not exists instalacao_fonte text;
comment on column public.stripe_payment_units.data_venda is 'Data comercial da venda (fonte em data_venda_fonte); separada do pagamento (paid_at) e da ativação.';
comment on column public.stripe_payment_units.vendedor_informado is 'Rótulo do vendedor como informado na fonte (vendedor_fonte); não substitui stripe_seller_id.';
comment on column public.stripe_payment_units.instalacao_data is 'Data real de instalação, só com fonte explícita; nunca derivada de pagamento ou vencimento.';

-- 2) Auditoria das alterações de campos das unidades (edição manual, sistema ou carga comprovada)
create table if not exists public.stripe_unit_field_audit (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null,
  field text not null,
  old_value text,
  new_value text,
  source text not null,
  actor uuid,
  created_at timestamptz not null default now()
);
create index if not exists idx_stripe_unit_field_audit_unit on public.stripe_unit_field_audit (unit_id, created_at desc);
grant select on public.stripe_unit_field_audit to authenticated;
grant all on public.stripe_unit_field_audit to service_role;
alter table public.stripe_unit_field_audit enable row level security;
create policy "Admins read stripe unit audit" on public.stripe_unit_field_audit for select to authenticated
  using (public.is_admin((select auth.uid())));

create or replace function public.fn_stripe_unit_audit() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare
  k text; o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); v_uid uuid; v_src text;
begin
  begin
    v_uid := (select auth.uid());
    v_src := coalesce(nullif(current_setting('stripe.audit_source', true), ''), case when v_uid is not null then 'edicao_manual' else 'sistema' end);
    foreach k in array array['lead_id','id_dongle','numero_rms','id_smartdent','stripe_seller_id','pre_ativacao_data','pre_ativacao_status',
      'ativacao_data','ativacao_status','mensalidade_data','mensalidade_status','verificado','hw_suficiente','versoes_piratas','ativo',
      'data_venda','data_venda_fonte','vendedor_informado','vendedor_fonte','instalacao_data','instalacao_fonte'] loop
      if (o->>k) is distinct from (n->>k) then
        insert into public.stripe_unit_field_audit (unit_id, field, old_value, new_value, source, actor)
        values (new.id, k, o->>k, n->>k, v_src, v_uid);
      end if;
    end loop;
  exception when others then
    raise warning 'fn_stripe_unit_audit: %', sqlerrm; -- a auditoria nunca bloqueia a edição
  end;
  return new;
end $fn$;
revoke all on function public.fn_stripe_unit_audit() from public, anon, authenticated;
drop trigger if exists trg_stripe_unit_audit on public.stripe_payment_units;
create trigger trg_stripe_unit_audit after update on public.stripe_payment_units
  for each row execute function public.fn_stripe_unit_audit();

-- 3) Referências comerciais externas (planilha de vendas): só data, valor e rótulo do vendedor; sem nome de cliente
create table if not exists public.stripe_sale_references (
  id uuid primary key default gen_random_uuid(),
  source_doc text not null,
  tab text not null,
  row_number integer not null,
  sale_date date,
  amount numeric,
  seller_label text,
  status text not null default 'revisao' check (status in ('vinculado', 'revisao')),
  review_reason text,
  unit_id uuid,
  invoice_id text,
  checkout_id text,
  lead_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_doc, tab, row_number)
);
create unique index if not exists uq_stripe_sale_references_unit on public.stripe_sale_references (unit_id) where unit_id is not null;
grant select on public.stripe_sale_references to authenticated;
grant all on public.stripe_sale_references to service_role;
alter table public.stripe_sale_references enable row level security;
create policy "Admins read stripe sale references" on public.stripe_sale_references for select to authenticated
  using (public.is_admin((select auth.uid())));

-- 4) Família do produto pelo nome (só quando não há preço real que a determine); vazio nunca vira família
create or replace function public.stripe_family_of(p text) returns text
language sql immutable set search_path = '' as $fn$
  select case
    when nullif(btrim(coalesce(p, '')), '') is null then null
    when lower(p) ~ 'exoplan|guide[ _]creator' then 'exoplan'
    when lower(p) ~ 'dentalcad|exocad|ultimate (lab )?bundle' then 'dentalcad'
    else null end
$fn$;

-- 5) Fatos por unidade de licença (uso interno): compra, pagamento real, assinatura só quando o vínculo é provado
create or replace function public.stripe_unit_facts(p_lead uuid default null)
returns setof jsonb language sql stable set search_path = '' as $fn$
  with led as materialized (select * from public.stripe_invoice_ledger),
  co as materialized (
    select e.payload->'data'->'object'->>'id' as checkout_id,
           min(e.payload->'data'->'object'->>'invoice') as invoice_id,
           count(distinct e.payload->'data'->'object'->>'invoice') as n_inv
    from public.stripe_webhook_events e
    where e.event_type = 'checkout.session.completed' and e.payload->'data'->'object'->>'id' is not null
    group by 1
  ),
  sub as materialized (
    select s.stripe_subscription_id, s.stripe_customer_id, s.status, s.current_period_end, s.cancel_at_period_end, s.canceled_at,
           public.stripe_canonical_lead(s.lead_id) as canonical_lead,
           coalesce(f.family, public.stripe_family_of(s.product)) as family,
           f.paid_count, f.first_paid_at, f.last_paid_at, f.last_paid_amount, f.trial_count
    from public.stripe_subscriptions s
    left join lateral (
      select case when count(distinct l.family) = 1 then min(l.family) end as family,
             count(*) filter (where l.amount_paid > 0) as paid_count,
             min(l.paid_at) filter (where l.amount_paid > 0) as first_paid_at,
             max(l.paid_at) filter (where l.amount_paid > 0) as last_paid_at,
             (array_agg(l.amount_paid order by l.paid_at desc) filter (where l.amount_paid > 0))[1] as last_paid_amount,
             count(*) filter (where l.charge_type = 'trial_zero') as trial_count
      from led l where l.subscription_id = s.stripe_subscription_id
    ) f on true
    where s.stripe_subscription_id is not null
  ),
  u as materialized (
    select x.*, public.stripe_canonical_lead(x.lead_id) as canonical_lead,
           count(*) over (partition by coalesce(x.stripe_checkout_id, x.id::text)) as units_in_checkout
    from public.stripe_payment_units x
  ),
  b as (
    select u.*, c.invoice_id as co_invoice, l.paid_at as inv_paid_at, l.amount_paid as inv_paid, l.nominal_amount as inv_nominal,
           l.discount_amount as inv_discount, l.charge_type as inv_type, l.reconciliation as inv_recon,
           coalesce(l.family, public.stripe_family_of(u.product_name),
             (select case when count(distinct x.family) = 1 then min(x.family) end from sub x
               where u.stripe_customer_id is not null and x.stripe_customer_id = u.stripe_customer_id)) as family
    from u
    left join co c on c.checkout_id = u.stripe_checkout_id and c.n_inv = 1
    left join led l on l.invoice_id = c.invoice_id
    where p_lead is null or u.canonical_lead = public.stripe_canonical_lead(p_lead)
  )
  select jsonb_build_object(
      'unit_id', b.id, 'lead_id', b.lead_id, 'canonical_lead', b.canonical_lead, 'lead_valido', b.canonical_lead is not null,
      'family', b.family, 'charge_kind', coalesce(b.charge_kind, 'ativacao'), 'product_name', b.product_name,
      'unit_index', b.unit_index, 'units_in_checkout', b.units_in_checkout,
      'placeholder', coalesce(b.charge_kind, 'ativacao') = 'mensalidade' and b.stripe_event_id is null,
      'checkout_id', b.stripe_checkout_id, 'invoice_id', b.co_invoice, 'customer_id', b.stripe_customer_id,
      'paid_at', coalesce(b.inv_paid_at, case when b.stripe_event_id is not null then b.paid_at end),
      'paid_at_fonte', case when b.inv_paid_at is not null then 'fatura' when b.stripe_event_id is not null then 'checkout' end,
      'registro_em', b.paid_at,
      'valor_tabela_unidade', b.unit_total,
      'fatura_paga', b.inv_paid, 'fatura_nominal', b.inv_nominal, 'fatura_desconto', b.inv_discount,
      'pago_unidade', round(b.inv_paid / b.units_in_checkout, 2),
      'desconto_unidade', round(b.inv_discount / b.units_in_checkout, 2),
      'charge_type', b.inv_type, 'conciliacao', b.inv_recon,
      'data_venda', b.data_venda, 'data_venda_fonte', b.data_venda_fonte,
      'vendedor_informado', b.vendedor_informado, 'vendedor_fonte', b.vendedor_fonte, 'stripe_seller_id', b.stripe_seller_id)
    || jsonb_build_object(
      'id_dongle', nullif(b.id_dongle, ''), 'numero_rms', nullif(b.numero_rms, ''), 'id_smartdent', nullif(b.id_smartdent, ''),
      'identificador_em_outro_lead', exists (
        select 1 from u o where o.id <> b.id and o.canonical_lead is distinct from b.canonical_lead and (
          (nullif(b.numero_rms, '') is not null and o.numero_rms = b.numero_rms) or (nullif(b.id_dongle, '') is not null and o.id_dongle = b.id_dongle))),
      'pre_ativacao_data', b.pre_ativacao_data, 'pre_ativacao_status', b.pre_ativacao_status,
      'ativacao_status', b.ativacao_status,
      'ativacao_data', case when b.ativacao_status = 'Concluída' then b.ativacao_data end,
      'ativacao_prevista', case when b.ativacao_status is distinct from 'Concluída' then b.ativacao_data end,
      'ativacao_prevista_igual_compra', b.ativacao_status is distinct from 'Concluída' and b.ativacao_data is not null
        and b.ativacao_data = (b.paid_at at time zone 'America/Sao_Paulo')::date,
      'instalacao_data', b.instalacao_data, 'instalacao_fonte', b.instalacao_fonte,
      'mensalidade_data', b.mensalidade_data, 'mensalidade_status', b.mensalidade_status,
      'verificado', b.verificado, 'hw_suficiente', b.hw_suficiente, 'versoes_piratas', b.versoes_piratas, 'ativo', b.ativo,
      'assinatura_vinculo', case when b.canonical_lead is null or b.family is null then 'sem_base'
        when ex.n = 1 then 'exata' when ex.n > 1 then 'multiplas'
        when lf.n = 1 then 'unica_no_lead' when lf.n > 1 then 'multiplas' else 'sem_assinatura' end,
      'assinatura_id', s.stripe_subscription_id, 'assinatura_status', s.status,
      'assinatura_vencimento', s.current_period_end, 'assinatura_cancela_no_fim', s.cancel_at_period_end, 'assinatura_cancelada_em', s.canceled_at,
      'mensalidades_pagas', s.paid_count, 'primeira_mensalidade_paga_em', s.first_paid_at,
      'ultima_mensalidade_paga_em', s.last_paid_at, 'ultima_mensalidade_valor', s.last_paid_amount, 'trials_zero', s.trial_count)
  from b
  left join lateral (
    select count(*) as n, min(x.stripe_subscription_id) as sid from sub x
    where x.canonical_lead = b.canonical_lead and x.family = b.family and x.stripe_customer_id = b.stripe_customer_id
  ) ex on true
  left join lateral (
    select count(*) as n, min(x.stripe_subscription_id) as sid from sub x
    where x.canonical_lead = b.canonical_lead and x.family = b.family
  ) lf on true
  left join sub s on b.canonical_lead is not null and b.family is not null
    and s.stripe_subscription_id = case when ex.n = 1 then ex.sid when ex.n = 0 and lf.n = 1 then lf.sid end
  order by b.paid_at nulls last, b.unit_index
$fn$;

-- 6) Licenças RMS de um lead (uso do servidor do CRM, que confere a carteira antes de chamar)
create or replace function public.stripe_lead_licenses(p_lead uuid)
returns jsonb language sql stable set search_path = '' as $fn$
  with c as (select public.stripe_canonical_lead(p_lead) as id),
  units as (select coalesce(jsonb_agg(f), '[]'::jsonb) as j from public.stripe_unit_facts(p_lead) f, c where c.id is not null),
  pay as (
    select coalesce(jsonb_agg(jsonb_build_object('invoice_id', l.invoice_id, 'paid_at', l.paid_at, 'family', l.family, 'offer', l.offer,
             'charge_type', l.charge_type, 'amount_paid', l.amount_paid, 'nominal_amount', l.nominal_amount, 'discount_amount', l.discount_amount,
             'subscription_id', l.subscription_id) order by l.paid_at), '[]'::jsonb) as j
    from public.stripe_invoice_ledger l, c
    where c.id is not null and l.lead_id is not null and public.stripe_canonical_lead(l.lead_id) = c.id
  )
  select jsonb_build_object('lead_id', c.id, 'units', units.j, 'payments', pay.j) from c, units, pay
$fn$;

-- 7) Indicadores do BI Stripe (administradores): valor baixado por cobrança única, separado de nominal, falhas, ciclo de vida e pendências
create or replace function public.stripe_bi_overview(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_uid uuid := (select auth.uid()); v jsonb;
begin
  -- administrador logado, ou chamada do próprio servidor (sem usuário e sem papel de usuário comum)
  if not ((v_uid is not null and public.is_admin(v_uid))
       or (v_uid is null and coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', 'service_role') = 'service_role')) then
    raise exception 'acesso restrito a administradores' using errcode = '42501';
  end if;
  with led as materialized (
    select * from public.stripe_invoice_ledger l
  ), per as (
    select * from led l where (p_from is null or l.paid_day >= p_from) and (p_to is null or l.paid_day <= p_to)
  ), ev as materialized (
    select e.event_id, e.event_type, e.lead_id is not null as linked, e.payload->'data'->'object'->>'id' as object_id,
           (coalesce(case when (e.payload->>'created') ~ '^\d+$' then to_timestamp((e.payload->>'created')::bigint) end, e.processed_at)
              at time zone 'America/Sao_Paulo')::date as dia
    from public.stripe_webhook_events e
    where e.event_type in ('invoice.payment_failed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted')
  ), evp as (
    select * from ev where (p_from is null or ev.dia >= p_from) and (p_to is null or ev.dia <= p_to)
  ), uf as materialized (
    select f from public.stripe_unit_facts() f
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'by_type', (select coalesce(jsonb_agg(x order by x.family, x.charge_type), '[]'::jsonb) from (
        select coalesce(family, 'desconhecido') as family, charge_type, count(*) as invoices, sum(amount_paid) as amount_paid,
               sum(nominal_amount) as nominal_amount, sum(discount_amount) as discount_amount,
               count(*) filter (where same_charge_checkout) as with_checkout
        from per group by 1, 2) x),
    'review', (select coalesce(jsonb_agg(x order by x.reconciliation), '[]'::jsonb) from (
        select reconciliation, count(*) as invoices, sum(amount_paid) as amount_paid from per where reconciliation <> 'conciliado' group by 1) x),
    'review_all', (select coalesce(jsonb_agg(x order by x.reconciliation), '[]'::jsonb) from (
        select reconciliation, count(*) as invoices, sum(amount_paid) as amount_paid from led where reconciliation <> 'conciliado' group by 1) x),
    'months', (select coalesce(jsonb_agg(x order by x.paid_month), '[]'::jsonb) from (
        select paid_month, count(*) as invoices, sum(amount_paid) as amount_paid,
               sum(amount_paid) filter (where charge_type = 'ativacao') as ativacao,
               sum(amount_paid) filter (where charge_type = 'primeira_mensalidade') as primeira_mensalidade,
               sum(amount_paid) filter (where charge_type = 'renovacao') as renovacao
        from led group by 1) x),
    'failures', (select jsonb_build_object('events', count(*), 'invoices', count(distinct object_id),
        'linked', count(*) filter (where linked), 'unlinked', count(*) filter (where not linked)) from evp where event_type = 'invoice.payment_failed'),
    'lifecycle', (select coalesce(jsonb_agg(x order by x.event_type), '[]'::jsonb) from (
        select event_type, count(*) as events, count(*) filter (where linked) as linked, count(*) filter (where not linked) as unlinked
        from evp where event_type like 'customer.subscription.%' group by 1) x),
    'subscriptions', (select coalesce(jsonb_agg(x order by x.family, x.status), '[]'::jsonb) from (
        select coalesce(z.family, 'desconhecido') as family, coalesce(z.status, 'sem_status') as status, count(*) as n from (
          select coalesce((select case when count(distinct l.family) = 1 then min(l.family) end from led l where l.subscription_id = s.stripe_subscription_id),
                          public.stripe_family_of(s.product)) as family, s.status
          from public.stripe_subscriptions s) z group by 1, 2) x),
    'units_nominal', (select coalesce(jsonb_agg(x order by x.family), '[]'::jsonb) from (
        select coalesce(f->>'family', 'desconhecido') as family, count(*) as units, sum((f->>'valor_tabela_unidade')::numeric) as valor_tabela
        from uf where f->>'charge_kind' = 'ativacao'
          and (p_from is null or ((f->>'registro_em')::timestamptz at time zone 'America/Sao_Paulo')::date >= p_from)
          and (p_to is null or ((f->>'registro_em')::timestamptz at time zone 'America/Sao_Paulo')::date <= p_to)
        group by 1) x),
    'coverage', (select coalesce(jsonb_agg(x order by x.family, x.charge_kind), '[]'::jsonb) from (
        select coalesce(f->>'family', 'desconhecido') as family, f->>'charge_kind' as charge_kind, count(*) as units,
               count(*) filter (where (f->>'placeholder')::boolean) as placeholders,
               count(*) filter (where (f->>'lead_valido')::boolean) as lead_valido,
               count(*) filter (where f->>'invoice_id' is not null and f->>'fatura_paga' is not null) as pagamento_comprovado,
               count(*) filter (where f->>'data_venda' is not null) as data_venda,
               count(*) filter (where f->>'vendedor_informado' is not null or f->>'stripe_seller_id' is not null) as vendedor,
               count(*) filter (where f->>'id_dongle' is not null) as id_dongle,
               count(*) filter (where f->>'numero_rms' is not null) as numero_rms,
               count(*) filter (where f->>'id_smartdent' is not null) as id_smartdent,
               count(*) filter (where f->>'pre_ativacao_data' is not null) as pre_ativacao_data,
               count(*) filter (where f->>'ativacao_status' = 'Concluída') as ativacao_concluida,
               count(*) filter (where f->>'ativacao_data' is not null) as ativacao_data,
               count(*) filter (where f->>'instalacao_data' is not null) as instalacao_data,
               count(*) filter (where f->>'assinatura_vinculo' = 'exata') as assinatura_exata,
               count(*) filter (where f->>'assinatura_vinculo' = 'unica_no_lead') as assinatura_unica_no_lead,
               count(*) filter (where (f->>'identificador_em_outro_lead')::boolean) as identificador_em_outro_lead
        from uf group by 1, 2) x),
    'sheet', (select coalesce(jsonb_agg(x order by x.status, x.review_reason), '[]'::jsonb) from (
        select status, coalesce(review_reason, '') as review_reason, count(*) as rows, sum(amount) as amount
        from public.stripe_sale_references r
        where (p_from is null or r.sale_date >= p_from) and (p_to is null or r.sale_date <= p_to) group by 1, 2) x)
  ) into v;
  return v;
end $fn$;

-- 8) Unidades com os fatos derivados, para a ferramenta Stripe (administradores)
create or replace function public.stripe_bi_units()
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_uid uuid := (select auth.uid());
begin
  -- administrador logado, ou chamada do próprio servidor (sem usuário e sem papel de usuário comum)
  if not ((v_uid is not null and public.is_admin(v_uid))
       or (v_uid is null and coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', 'service_role') = 'service_role')) then
    raise exception 'acesso restrito a administradores' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(f), '[]'::jsonb) from public.stripe_unit_facts() f);
end $fn$;

-- 9) Histórico de ciclo de vida da assinatura e de falhas de cobrança, só por ID exato (assinatura E cliente no mesmo lead).
--    Não altera a assinatura, a licença, o negócio nem dispara nada; um registro por evento Stripe.
create or replace function public.stripe_reconcile_history_events(p_event_ids text[] default null, p_dry_run boolean default true)
returns jsonb language plpgsql set search_path = '' as $fn$
declare
  r record; o jsonb; v_res jsonb; v_status text; v_lead uuid; v_act uuid; v_run uuid := gen_random_uuid();
  v_by jsonb := '{}'::jsonb; v_n integer := 0; v_written integer := 0; v_type text; v_title text; v_key text;
  v_sub text; v_cus text; v_fail boolean; v_at timestamptz;
begin
  if not p_dry_run and (p_event_ids is null or cardinality(p_event_ids) = 0 or cardinality(p_event_ids) > 60) then
    raise exception 'a gravação exige a lista explícita de 1 a 60 eventos';
  end if;
  for r in
    select e.event_id, e.event_type, e.error, e.payload, e.processed_at
    from public.stripe_webhook_events e
    where e.lead_id is null
      and e.event_type in ('customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.payment_failed')
      and (p_event_ids is null or e.event_id = any (p_event_ids))
    order by e.processed_at, e.event_id
  loop
    v_n := v_n + 1; v_lead := null; v_res := null; o := r.payload->'data'->'object';
    v_fail := r.event_type = 'invoice.payment_failed';
    v_sub := case when v_fail then coalesce(nullif(o->'parent'->'subscription_details'->>'subscription', ''), public.stripe_ref_id(o->'subscription')) else o->>'id' end;
    v_cus := public.stripe_ref_id(o->'customer');
    v_type := case r.event_type when 'customer.subscription.created' then 'stripe_subscription_created'
                                when 'customer.subscription.updated' then 'stripe_subscription_updated'
                                when 'customer.subscription.deleted' then 'stripe_subscription_canceled'
                                else 'stripe_invoice_failed' end;
    if nullif(o->>'id', '') is null or (r.payload->>'livemode') = 'false' then
      v_status := 'invalido';
    elsif exists (select 1 from public.lead_activity_log a where a.entity_type = 'stripe' and a.entity_id = o->>'id'
                    and a.event_type = v_type and a.event_data->>'stripe_event_id' = r.event_id) then
      v_status := 'historico_existente';
    else
      v_res := public.stripe_resolve_lead(v_sub, v_cus, true);
      v_status := v_res->>'status';
      if v_status = 'unique' then v_lead := (v_res->>'lead_id')::uuid; end if;
    end if;
    v_key := r.event_type || ':' || v_status;
    v_by := jsonb_set(v_by, array[v_key], to_jsonb(coalesce((v_by->>v_key)::integer, 0) + 1), true);
    continue when p_dry_run or v_status <> 'unique';

    update public.stripe_webhook_events set lead_id = v_lead, error = 'reconciled_by_stripe_ids'
     where event_id = r.event_id and lead_id is null;
    continue when not found;

    v_at := coalesce(case when (r.payload->>'created') ~ '^\d+$' then to_timestamp((r.payload->>'created')::bigint) end, r.processed_at);
    v_title := case v_type when 'stripe_subscription_created' then 'Stripe: subscription created'
                           when 'stripe_subscription_updated' then 'Stripe: subscription updated'
                           when 'stripe_subscription_canceled' then 'Stripe: subscription canceled'
                           else 'Stripe: invoice failed' end
               || case when not v_fail and nullif(o->>'status', '') is not null then ' — ' || (o->>'status') else '' end;

    insert into public.lead_activity_log (lead_id, event_type, event_timestamp, event_data, entity_type, entity_id, entity_name, value_numeric, source_channel)
    values (v_lead, v_type, v_at,
      jsonb_strip_nulls(jsonb_build_object(
        'activity_type', case when v_fail then 'payment' else 'subscription' end, 'channel', 'stripe', 'source', 'stripe_webhook',
        'title', v_title, 'status', o->>'status',
        'stripe_event_id', r.event_id, 'stripe_object_id', o->>'id',
        'stripe_invoice_id', case when v_fail then o->>'id' end,
        'stripe_subscription_id', v_sub, 'stripe_customer_id', v_cus,
        'billing_reason', case when v_fail then o->>'billing_reason' end,
        'attempt_count', case when v_fail then o->'attempt_count' end,
        'amount_due', case when v_fail then public.stripe_cents(o->'amount_due') end,
        'cancel_at_period_end', case when not v_fail then o->'cancel_at_period_end' end,
        'livemode', r.payload->'livemode'))
      || jsonb_build_object('amount', null, 'dedupe_key', 'event:' || r.event_id,
        'backfill_reason', 'reconciled_by_stripe_ids', 'backfilled_at', now(),
        'reconciliation', jsonb_build_object('run_id', v_run, 'keys', jsonb_build_array('subscription_id', 'customer_id'), 'sources', v_res->'sources')),
      'stripe', o->>'id', v_title, null, 'stripe')
    returning id into v_act;
    if v_act is null then
      raise exception 'histórico não gravado para o evento %; nada foi alterado', r.event_id;
    end if;

    insert into public.stripe_reconciliation_log (run_id, event_id, invoice_id, lead_id, activity_id, action, amount_paid, previous_error, evidence)
    values (v_run, r.event_id, case when v_fail then o->>'id' end, v_lead, v_act,
            case when v_fail then 'linked_failure' else 'linked_lifecycle' end, null, r.error,
            jsonb_build_object('resolution', v_res - 'lead_id', 'event_type', r.event_type));
    v_written := v_written + 1;
  end loop;
  return jsonb_build_object('dry_run', p_dry_run, 'run_id', case when p_dry_run then null else v_run end,
    'evaluated', v_n, 'by_type_status', v_by, 'written', v_written);
end $fn$;

-- 10) Cobrança paga que já tem lead mas ficou sem registro no histórico: grava o registro único da cobrança no lead canônico
create or replace function public.stripe_backfill_invoice_history(p_event_ids text[] default null, p_dry_run boolean default true)
returns jsonb language plpgsql set search_path = '' as $fn$
declare
  r record; v_res jsonb; v_status text; v_lead uuid; v_act uuid; v_run uuid := gen_random_uuid();
  v_by jsonb := '{}'::jsonb; v_n integer := 0; v_written integer := 0; v_written_amount numeric := 0;
  v_type text; v_title text; v_seen text[] := '{}';
begin
  if not p_dry_run and (p_event_ids is null or cardinality(p_event_ids) = 0 or cardinality(p_event_ids) > 20) then
    raise exception 'a gravação exige a lista explícita de 1 a 20 eventos';
  end if;
  for r in
    select e.event_id, e.error, e.lead_id as raw_lead, e.payload, f.*, m.family, m.offer
    from public.stripe_webhook_events e
    cross join lateral public.stripe_invoice_facts(e.payload) f
    left join public.stripe_price_map m on m.price_id = f.price_id and m.product_id = f.product_id
    where e.event_type = 'invoice.paid' and e.lead_id is not null
      and (p_event_ids is null or e.event_id = any (p_event_ids))
      and not exists (select 1 from public.lead_activity_log a where a.entity_type = 'stripe' and a.entity_id = f.invoice_id and a.event_type = 'stripe_invoice_paid')
    order by f.paid_at nulls last, e.event_id
  loop
    v_n := v_n + 1; v_res := null;
    v_lead := public.stripe_canonical_lead(r.raw_lead);
    v_type := public.stripe_charge_type(r.offer, r.billing_reason, r.amount_paid);
    if r.status is distinct from 'paid' or r.paid_at is null or r.invoice_id is null or r.livemode is false then
      v_status := 'invalido';
    elsif r.invoice_id = any (v_seen) then
      v_status := 'evento_repetido';
    elsif v_lead is null then
      v_status := 'lead_invalido';
    else
      -- os IDs Stripe da cobrança não podem apontar para outro lead
      v_res := public.stripe_resolve_lead(r.subscription_id, r.customer_id, false);
      v_status := case when v_res->>'status' in ('conflict', 'review') then 'conflito'
                       when v_res->>'status' = 'unique' and (v_res->>'lead_id')::uuid <> v_lead then 'conflito'
                       else 'apto' end;
    end if;
    if r.invoice_id is not null then v_seen := v_seen || r.invoice_id; end if;
    v_by := jsonb_set(v_by, array[v_status], jsonb_build_object(
      'n', coalesce((v_by->v_status->>'n')::integer, 0) + 1,
      'amount', coalesce((v_by->v_status->>'amount')::numeric, 0) + coalesce(r.amount_paid, 0)), true);
    continue when p_dry_run or v_status <> 'apto';

    v_title := concat_ws(' — ', 'Stripe: invoice paid',
      'R$ ' || translate(to_char(r.amount_paid, 'FM999G999G990D00'), ',.', '.,'), nullif(r.description, ''));
    insert into public.lead_activity_log (lead_id, event_type, event_timestamp, event_data, entity_type, entity_id, entity_name, value_numeric, source_channel)
    values (v_lead, 'stripe_invoice_paid', coalesce(r.event_at, r.paid_at),
      jsonb_build_object(
        'activity_type', 'payment', 'channel', 'stripe', 'source', 'stripe_webhook', 'title', v_title, 'description', r.description,
        'amount', r.amount_paid, 'currency', r.currency, 'status', r.status,
        'mode', case when r.subscription_id is not null then 'subscription' else 'payment' end,
        'stripe_event_id', r.event_id, 'stripe_object_id', r.invoice_id, 'stripe_invoice_id', r.invoice_id,
        'stripe_subscription_id', r.subscription_id, 'stripe_customer_id', r.customer_id,
        'products', jsonb_build_array(jsonb_build_object('name', r.description, 'price_id', r.price_id, 'product_id', r.product_id, 'qty', r.quantity, 'amount', r.amount_paid)),
        'livemode', r.livemode)
      || jsonb_build_object(
        'billing_reason', r.billing_reason, 'product_family', r.family, 'offer', r.offer, 'charge_type', v_type,
        'discount', r.discount_amount, 'nominal_amount', r.nominal_amount, 'paid_at', r.paid_at,
        'dedupe_key', 'invoice:' || r.invoice_id,
        'backfill_reason', 'history_missing', 'backfilled_at', now(),
        'reconciliation', jsonb_build_object('run_id', v_run, 'keys', jsonb_build_array('event_lead'), 'sources', v_res->'sources')),
      'stripe', r.invoice_id, v_title, r.amount_paid, 'stripe')
    returning id into v_act;
    if v_act is null then
      raise exception 'histórico não gravado para o evento %; nada foi alterado', r.event_id;
    end if;
    insert into public.stripe_reconciliation_log (run_id, event_id, invoice_id, lead_id, activity_id, action, amount_paid, previous_error, evidence)
    values (v_run, r.event_id, r.invoice_id, v_lead, v_act, 'history_added', r.amount_paid, r.error,
            jsonb_build_object('raw_lead', r.raw_lead, 'resolution', v_res - 'lead_id', 'charge_type', v_type, 'family', r.family, 'offer', r.offer));
    v_written := v_written + 1; v_written_amount := v_written_amount + coalesce(r.amount_paid, 0);
  end loop;
  return jsonb_build_object('dry_run', p_dry_run, 'run_id', case when p_dry_run then null else v_run end,
    'evaluated', v_n, 'by_status', v_by, 'written', v_written, 'written_amount', v_written_amount);
end $fn$;

-- 11) Vínculo de uma referência comercial (linha da planilha) a uma unidade: só com checkout, fatura, data e valor conferindo.
--     Preenche apenas campos vazios da unidade; valor já preenchido e diferente fica como divergência, sem sobrescrever.
create or replace function public.stripe_link_sale_reference(p_ref uuid, p_unit uuid, p_invoice text, p_checkout text, p_dry_run boolean default true)
returns jsonb language plpgsql set search_path = '' as $fn$
declare
  ref public.stripe_sale_references; u public.stripe_payment_units; l record; v_lead uuid; v_co_inv text; v_n integer; v_fonte text;
  v_fail text := null; v_filled text[] := '{}'; v_div text[] := '{}';
begin
  select * into ref from public.stripe_sale_references where id = p_ref for update;
  select * into u from public.stripe_payment_units where id = p_unit for update;
  if ref.id is null then v_fail := 'referencia_inexistente';
  elsif u.id is null then v_fail := 'unidade_inexistente';
  elsif ref.status = 'vinculado' and ref.unit_id is distinct from p_unit then v_fail := 'referencia_ja_vinculada';
  elsif exists (select 1 from public.stripe_sale_references x where x.unit_id = p_unit and x.id <> p_ref) then v_fail := 'unidade_ja_vinculada';
  elsif coalesce(u.charge_kind, 'ativacao') <> 'ativacao' then v_fail := 'unidade_nao_e_ativacao';
  elsif u.stripe_checkout_id is distinct from p_checkout or nullif(p_checkout, '') is null then v_fail := 'checkout_diverge';
  else
    select count(*) into v_n from public.stripe_payment_units x where x.stripe_checkout_id = p_checkout;
    select min(e.payload->'data'->'object'->>'invoice') into v_co_inv from public.stripe_webhook_events e
     where e.event_type = 'checkout.session.completed' and e.payload->'data'->'object'->>'id' = p_checkout
     having count(distinct e.payload->'data'->'object'->>'invoice') = 1;
    select * into l from public.stripe_invoice_ledger x where x.invoice_id = p_invoice;
    v_lead := public.stripe_canonical_lead(u.lead_id);
    if v_n <> 1 then v_fail := 'checkout_com_varias_unidades';
    elsif v_co_inv is distinct from p_invoice or nullif(p_invoice, '') is null then v_fail := 'fatura_diverge_do_checkout';
    elsif l.invoice_id is null then v_fail := 'fatura_nao_paga';
    elsif l.reconciliation <> 'conciliado' then v_fail := 'fatura_nao_conciliada';
    elsif v_lead is null or public.stripe_canonical_lead(l.lead_id) is distinct from v_lead then v_fail := 'lead_diverge';
    elsif l.paid_day is distinct from ref.sale_date then v_fail := 'data_diverge';
    elsif ref.amount is null or abs(l.amount_paid - ref.amount) > 1 then v_fail := 'valor_diverge';
    end if;
  end if;
  if v_fail is not null then
    return jsonb_build_object('ok', false, 'reason', v_fail, 'dry_run', p_dry_run);
  end if;

  v_fonte := 'planilha:' || ref.source_doc || ':' || ref.tab || ':L' || ref.row_number;
  if u.data_venda is null then v_filled := v_filled || 'data_venda'::text;
  elsif u.data_venda <> ref.sale_date then v_div := v_div || 'data_venda'::text; end if;
  if nullif(btrim(coalesce(ref.seller_label, '')), '') is not null then
    if u.vendedor_informado is null then v_filled := v_filled || 'vendedor_informado'::text;
    elsif upper(btrim(u.vendedor_informado)) <> upper(btrim(ref.seller_label)) then v_div := v_div || 'vendedor_informado'::text; end if;
  end if;
  if p_dry_run then
    return jsonb_build_object('ok', true, 'dry_run', true, 'filled', to_jsonb(v_filled), 'divergent', to_jsonb(v_div), 'has_seller_id', u.stripe_seller_id is not null);
  end if;

  perform set_config('stripe.audit_source', v_fonte, true);
  update public.stripe_payment_units x set
    data_venda = coalesce(x.data_venda, ref.sale_date),
    data_venda_fonte = case when x.data_venda is null then v_fonte else x.data_venda_fonte end,
    vendedor_informado = coalesce(x.vendedor_informado, nullif(btrim(coalesce(ref.seller_label, '')), '')),
    vendedor_fonte = case when x.vendedor_informado is null and nullif(btrim(coalesce(ref.seller_label, '')), '') is not null then v_fonte else x.vendedor_fonte end
  where x.id = p_unit;
  perform set_config('stripe.audit_source', '', true);
  update public.stripe_sale_references x set status = 'vinculado', review_reason = nullif(array_to_string(v_div, ','), ''),
    unit_id = p_unit, invoice_id = p_invoice, checkout_id = p_checkout, lead_id = v_lead, updated_at = now()
  where x.id = p_ref;
  return jsonb_build_object('ok', true, 'dry_run', false, 'filled', to_jsonb(v_filled), 'divergent', to_jsonb(v_div), 'has_seller_id', u.stripe_seller_id is not null);
end $fn$;

-- 12) Permissões: nada para visitante; leitura do BI só para administrador (conferido dentro da função); o resto só o servidor
revoke all on function public.stripe_family_of(text) from public, anon;
revoke all on function public.stripe_unit_facts(uuid) from public, anon, authenticated;
revoke all on function public.stripe_lead_licenses(uuid) from public, anon, authenticated;
revoke all on function public.stripe_bi_overview(date, date) from public, anon;
revoke all on function public.stripe_bi_units() from public, anon;
revoke all on function public.stripe_reconcile_history_events(text[], boolean) from public, anon, authenticated;
revoke all on function public.stripe_backfill_invoice_history(text[], boolean) from public, anon, authenticated;
revoke all on function public.stripe_link_sale_reference(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.stripe_family_of(text) to authenticated, service_role;
grant execute on function public.stripe_bi_overview(date, date) to authenticated, service_role;
grant execute on function public.stripe_bi_units() to authenticated, service_role;
grant execute on function public.stripe_unit_facts(uuid), public.stripe_lead_licenses(uuid),
  public.stripe_reconcile_history_events(text[], boolean), public.stripe_backfill_invoice_history(text[], boolean),
  public.stripe_link_sale_reference(uuid, uuid, text, text, boolean) to service_role;