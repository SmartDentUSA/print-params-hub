-- Conciliação Stripe ↔ histórico do lead (somente leitura + reconciliação explícita). Não altera licença, implantação, CRM nem dispara avisos.

-- 1) Mapa provado do catálogo: 2 famílias, 4 ofertas. Preço fora do mapa fica como "desconhecido" (revisão).
create table public.stripe_price_map (
  price_id text primary key,
  product_id text not null,
  family text not null check (family in ('dentalcad', 'exoplan')),
  offer text not null check (offer in ('ativacao', 'mensalidade')),
  label text not null,
  created_at timestamptz not null default now()
);
revoke all on public.stripe_price_map from public, anon;
grant select on public.stripe_price_map to authenticated;
grant all on public.stripe_price_map to service_role;
alter table public.stripe_price_map enable row level security;
create policy "Admins read stripe price map" on public.stripe_price_map for select to authenticated using (public.is_admin((select auth.uid())));
insert into public.stripe_price_map (price_id, product_id, family, offer, label) values
  ('price_1TokbLP8OI7c9pGRVSJCiYKR', 'prod_UoMzYlc4ToGrOU', 'dentalcad', 'ativacao', 'exocad DentalCAD — Ativação e Implantação Inicial'),
  ('price_1To7xiP8OI7c9pGRuXwGRziR', 'prod_UnjQWYOkltyzYx', 'dentalcad', 'mensalidade', 'exocad DentalCAD — Mensalidade RMS'),
  ('price_1UL67qP8OI7c9pGR4iaV5RNr', 'prod_VLnjPJjuF9LUb1', 'exoplan', 'ativacao', 'exoplan — Ativação e Implantação Inicial'),
  ('price_1UL687P8OI7c9pGRuM0nZH98', 'prod_VLnjKpSvQ3VIZG', 'exoplan', 'mensalidade', 'exoplan — Mensalidade RMS');

-- 2) Trilha de auditoria da reconciliação (uma linha por evento vinculado).
create table public.stripe_reconciliation_log (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  event_id text not null,
  invoice_id text,
  lead_id uuid not null,
  activity_id uuid,
  action text not null,
  amount_paid numeric,
  previous_error text,
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (event_id, action)
);
create index stripe_reconciliation_log_lead_idx on public.stripe_reconciliation_log (lead_id);
revoke all on public.stripe_reconciliation_log from public, anon;
grant select on public.stripe_reconciliation_log to authenticated;
grant all on public.stripe_reconciliation_log to service_role;
alter table public.stripe_reconciliation_log enable row level security;
create policy "Admins read stripe reconciliation log" on public.stripe_reconciliation_log for select to authenticated using (public.is_admin((select auth.uid())));

-- 3) Guarda de ordem: evento mais antigo que o último aplicado não altera o estado atual da assinatura.
alter table public.stripe_subscriptions add column if not exists last_event_at timestamptz;

-- 4) Índices para a busca por ID exato.
create index if not exists idx_stripe_events_customer on public.stripe_webhook_events ((payload->'data'->'object'->>'customer')) where lead_id is not null;
create index if not exists idx_stripe_events_checkout_invoice on public.stripe_webhook_events ((payload->'data'->'object'->>'invoice')) where event_type = 'checkout.session.completed';
create index if not exists idx_stripe_subscriptions_customer on public.stripe_subscriptions (stripe_customer_id);
create index if not exists idx_stripe_payment_units_customer on public.stripe_payment_units (stripe_customer_id);

-- 5) Lead canônico válido: segue a união de cadastros; cadastro de teste, unido sem destino ou inexistente não vale.
create function public.stripe_canonical_lead(p_lead uuid) returns uuid
language sql stable set search_path = '' as $$
  with recursive chain as (
    select l.id, l.merged_into, l.is_test, l.lead_status, 1 as depth from public.lia_attendances l where l.id = p_lead
    union all
    select l.id, l.merged_into, l.is_test, l.lead_status, c.depth + 1
    from public.lia_attendances l join chain c on l.id = c.merged_into where c.depth < 6
  )
  select id from chain
  where merged_into is null and coalesce(is_test, false) = false and coalesce(lead_status, '') <> 'merged'
  limit 1
$$;

create function public.stripe_cents(p jsonb) returns numeric
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p) = 'number' then round((p #>> '{}')::numeric / 100, 2) end
$$;

create function public.stripe_ref_id(p jsonb) returns text
language sql immutable set search_path = '' as $$
  select case jsonb_typeof(p) when 'string' then nullif(p #>> '{}', '') when 'object' then nullif(p->>'id', '') end
$$;

-- 6) Fatos de uma cobrança paga, lidos do evento original (caminho moderno primeiro, legado aceito).
create function public.stripe_invoice_facts(p_payload jsonb,
  out invoice_id text, out customer_id text, out subscription_id text, out price_id text, out product_id text,
  out line_count integer, out description text, out quantity integer, out amount_paid numeric, out nominal_amount numeric,
  out discount_amount numeric, out currency text, out status text, out paid_at timestamptz, out event_at timestamptz,
  out billing_reason text, out livemode boolean)
language sql immutable set search_path = '' as $$
  with o as (select p_payload->'data'->'object' as o),
  l as (
    select coalesce(nullif(x->'pricing'->'price_details'->>'price', ''), public.stripe_ref_id(x->'price'), public.stripe_ref_id(x->'plan')) as price,
           coalesce(nullif(x->'pricing'->'price_details'->>'product', ''), public.stripe_ref_id(x->'price'->'product'), public.stripe_ref_id(x->'plan'->'product')) as product,
           x->>'description' as descr,
           case when jsonb_typeof(x->'quantity') = 'number' then (x->>'quantity')::numeric::integer end as qty, ord
    from o, jsonb_array_elements(case when jsonb_typeof(o.o->'lines'->'data') = 'array' then o.o->'lines'->'data' else '[]'::jsonb end) with ordinality as t(x, ord)
  ),
  la as (select count(*)::integer as n, count(distinct price)::integer as prices, count(*) filter (where price is null)::integer as no_price,
                min(price) as price, min(product) as product, count(distinct product)::integer as products,
                string_agg(descr, ' | ' order by ord) as descr, sum(qty)::integer as qty from l)
  select o.o->>'id',
         public.stripe_ref_id(o.o->'customer'),
         coalesce(nullif(o.o->'parent'->'subscription_details'->>'subscription', ''), public.stripe_ref_id(o.o->'subscription')),
         case when la.prices = 1 and la.no_price = 0 then la.price end,
         case when la.prices = 1 and la.no_price = 0 and la.products = 1 then la.product end,
         la.n, la.descr, la.qty,
         public.stripe_cents(o.o->'amount_paid'),
         public.stripe_cents(o.o->'subtotal'),
         coalesce((select sum(public.stripe_cents(d->'amount')) from jsonb_array_elements(
           case when jsonb_typeof(o.o->'total_discount_amounts') = 'array' then o.o->'total_discount_amounts' else '[]'::jsonb end) d), 0),
         lower(o.o->>'currency'), o.o->>'status',
         case when jsonb_typeof(o.o->'status_transitions'->'paid_at') = 'number' then to_timestamp((o.o->'status_transitions'->>'paid_at')::numeric) end,
         case when jsonb_typeof(p_payload->'created') = 'number' then to_timestamp((p_payload->>'created')::numeric) end,
         o.o->>'billing_reason',
         case when jsonb_typeof(p_payload->'livemode') = 'boolean' then (p_payload->>'livemode')::boolean end
  from o, la
$$;

-- Ativação, primeira mensalidade, renovação, trial a zero ou desconhecido (preço fora do mapa ou motivo não previsto).
create function public.stripe_charge_type(p_offer text, p_billing_reason text, p_amount_paid numeric) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_offer is null or p_amount_paid is null then 'desconhecido'
    when p_offer = 'ativacao' then 'ativacao'
    when p_offer = 'mensalidade' and p_amount_paid = 0 then 'trial_zero'
    when p_offer = 'mensalidade' and p_billing_reason = 'subscription_create' then 'primeira_mensalidade'
    when p_offer = 'mensalidade' and p_billing_reason = 'subscription_cycle' then 'renovacao'
    else 'desconhecido'
  end
$$;

-- 7) Candidatos a lead por ID exato da Stripe (nunca nome, telefone ou valor).
create function public.stripe_lead_candidates(p_subscription text, p_customer text)
returns table (source text, key_kind text, raw_lead uuid, lead_id uuid)
language sql stable set search_path = '' as $$
  with raw as (
    select 'assinatura'::text as source, 'subscription'::text as key_kind, s.lead_id
      from public.stripe_subscriptions s
     where nullif(p_subscription, '') is not null and s.stripe_subscription_id = p_subscription and s.lead_id is not null
    union
    select 'evento_assinatura', 'subscription', e.lead_id
      from public.stripe_webhook_events e
     where nullif(p_subscription, '') is not null and e.lead_id is not null
       and e.event_type in ('invoice.paid', 'invoice.payment_failed', 'checkout.session.completed')
       and coalesce(e.payload->'data'->'object'->'parent'->'subscription_details'->>'subscription', public.stripe_ref_id(e.payload->'data'->'object'->'subscription')) = p_subscription
    union
    select 'assinatura_cliente', 'customer', s.lead_id
      from public.stripe_subscriptions s
     where nullif(p_customer, '') is not null and s.stripe_customer_id = p_customer and s.lead_id is not null
    union
    select 'unidade_cliente', 'customer', u.lead_id
      from public.stripe_payment_units u
     where nullif(p_customer, '') is not null and u.stripe_customer_id = p_customer and u.lead_id is not null
    union
    select 'evento_cliente', 'customer', e.lead_id
      from public.stripe_webhook_events e
     where nullif(p_customer, '') is not null and e.lead_id is not null
       and e.payload->'data'->'object'->>'customer' = p_customer
  )
  select r.source, r.key_kind, r.lead_id, public.stripe_canonical_lead(r.lead_id) from raw r
$$;

-- Resultado: unique (um único lead canônico, sem contradição), conflict, review ou none.
-- p_strict exige que a assinatura E o cliente apontem, cada um, para o mesmo lead (usado no histórico).
create function public.stripe_resolve_lead(p_subscription text, p_customer text, p_strict boolean default false) returns jsonb
language sql stable set search_path = '' as $$
  with c as (select * from public.stripe_lead_candidates(p_subscription, p_customer)),
  a as (
    select count(*) as total, count(*) filter (where lead_id is null) as invalid, count(distinct lead_id) as leads,
           (array_agg(lead_id) filter (where lead_id is not null))[1] as lead,
           coalesce(bool_or(key_kind = 'subscription' and lead_id is not null), false) as by_sub,
           coalesce(bool_or(key_kind = 'customer' and lead_id is not null), false) as by_cus
    from c
  ),
  s as (select coalesce(jsonb_object_agg(source, n), '{}'::jsonb) as sources from (select source, count(*) as n from c group by source) z),
  d as (
    select case
      when a.total = 0 then 'none'
      when a.invalid > 0 then 'review'
      when a.leads > 1 then 'conflict'
      when p_strict and not (a.by_sub and a.by_cus) then 'review'
      else 'unique' end as status,
      case
      when a.total = 0 then 'sem_candidato'
      when a.invalid > 0 then 'candidato_invalido'
      when a.leads > 1 then 'leads_divergentes'
      when p_strict and not (a.by_sub and a.by_cus) then 'chave_unica'
      else 'ids_concordam' end as reason, a.*
    from a
  )
  select jsonb_build_object('status', d.status, 'reason', d.reason,
    'lead_id', case when d.status = 'unique' then d.lead end,
    'by_subscription', d.by_sub, 'by_customer', d.by_cus, 'sources', s.sources)
  from d, s
$$;

-- 8) Visão financeira somente leitura: uma linha por cobrança paga (invoice.id é a chave econômica; checkout nunca soma).
create view public.stripe_invoice_ledger with (security_invoker = on) as
select distinct on (f.invoice_id)
  f.invoice_id, e.event_id, f.paid_at,
  (f.paid_at at time zone 'America/Sao_Paulo')::date as paid_day,
  to_char(f.paid_at at time zone 'America/Sao_Paulo', 'YYYY-MM') as paid_month,
  e.lead_id, m.family, m.offer,
  public.stripe_charge_type(m.offer, f.billing_reason, f.amount_paid) as charge_type,
  f.amount_paid, f.nominal_amount, f.discount_amount, f.currency, f.billing_reason, f.quantity,
  f.subscription_id, f.customer_id, f.price_id, f.product_id,
  h.n as history_rows,
  case when e.lead_id is null then 'sem_lead' when h.n = 0 then 'sem_historico' when h.n > 1 then 'historico_duplicado' else 'conciliado' end as reconciliation,
  exists (select 1 from public.stripe_webhook_events c
           where c.event_type = 'checkout.session.completed' and c.payload->'data'->'object'->>'invoice' = f.invoice_id) as same_charge_checkout
from public.stripe_webhook_events e
cross join lateral public.stripe_invoice_facts(e.payload) f
left join public.stripe_price_map m on m.price_id = f.price_id and m.product_id = f.product_id
cross join lateral (select count(*)::integer as n from public.lead_activity_log a
                     where a.entity_type = 'stripe' and a.entity_id = f.invoice_id and a.event_type = 'stripe_invoice_paid') h
where e.event_type = 'invoice.paid' and f.status = 'paid' and f.paid_at is not null and f.invoice_id is not null and f.livemode is not false
order by f.invoice_id, (e.lead_id is null), e.processed_at;

create view public.stripe_invoice_daily with (security_invoker = on) as
select paid_day, paid_month, family, offer, charge_type, currency,
       count(*)::integer as invoices, sum(amount_paid) as amount_paid, sum(nominal_amount) as nominal_amount, sum(discount_amount) as discount_amount,
       count(*) filter (where reconciliation <> 'conciliado')::integer as unreconciled,
       coalesce(sum(amount_paid) filter (where reconciliation <> 'conciliado'), 0) as unreconciled_amount
from public.stripe_invoice_ledger
group by paid_day, paid_month, family, offer, charge_type, currency;

revoke all on public.stripe_invoice_ledger, public.stripe_invoice_daily from public, anon;
grant select on public.stripe_invoice_ledger, public.stripe_invoice_daily to authenticated, service_role;

-- 9) Reconciliação dos pagamentos sem lead. Ensaio por padrão; a gravação exige a lista explícita dos eventos.
create function public.stripe_reconcile_paid_invoices(p_event_ids text[] default null, p_dry_run boolean default true,
  p_from timestamptz default null, p_to timestamptz default null) returns jsonb
language plpgsql set search_path = '' as $$
declare
  r record; v_res jsonb; v_status text; v_lead uuid; v_act uuid; v_run uuid := gen_random_uuid();
  v_by jsonb := '{}'::jsonb; v_types jsonb := '{}'::jsonb; v_n integer := 0; v_written integer := 0; v_written_amount numeric := 0;
  v_type text; v_title text; v_data jsonb; v_seen text[] := '{}';
begin
  if not p_dry_run and (p_event_ids is null or cardinality(p_event_ids) = 0 or cardinality(p_event_ids) > 20) then
    raise exception 'a gravação exige a lista explícita de 1 a 20 eventos';
  end if;
  for r in
    select e.event_id, e.error, e.payload, f.*, m.family, m.offer
    from public.stripe_webhook_events e
    cross join lateral public.stripe_invoice_facts(e.payload) f
    left join public.stripe_price_map m on m.price_id = f.price_id and m.product_id = f.product_id
    where e.event_type = 'invoice.paid' and e.lead_id is null
      and (p_event_ids is null or e.event_id = any (p_event_ids))
      and (p_from is null or f.paid_at >= p_from) and (p_to is null or f.paid_at < p_to)
    order by f.paid_at nulls last, e.event_id
  loop
    v_n := v_n + 1; v_lead := null; v_res := null;
    v_type := public.stripe_charge_type(r.offer, r.billing_reason, r.amount_paid);
    if r.status is distinct from 'paid' or r.paid_at is null or r.invoice_id is null or r.livemode is false then
      v_status := 'invalido';
    elsif exists (select 1 from public.lead_activity_log a where a.entity_type = 'stripe' and a.entity_id = r.invoice_id and a.event_type = 'stripe_invoice_paid') then
      v_status := 'historico_existente';
    elsif r.invoice_id = any (v_seen) or exists (select 1 from public.stripe_webhook_events o where o.event_type = 'invoice.paid' and o.event_id <> r.event_id
                   and o.payload->'data'->'object'->>'id' = r.invoice_id and o.lead_id is not null) then
      v_status := 'evento_repetido';
    else
      v_res := public.stripe_resolve_lead(r.subscription_id, r.customer_id, true);
      v_status := v_res->>'status';
      if v_status = 'unique' then v_lead := (v_res->>'lead_id')::uuid; end if;
    end if;
    if r.invoice_id is not null then v_seen := v_seen || r.invoice_id; end if;
    v_by := jsonb_set(v_by, array[v_status], jsonb_build_object(
      'n', coalesce((v_by->v_status->>'n')::integer, 0) + 1,
      'amount', coalesce((v_by->v_status->>'amount')::numeric, 0) + coalesce(r.amount_paid, 0)), true);
    if v_status = 'unique' then
      v_types := jsonb_set(v_types, array[coalesce(r.family, 'desconhecido') || ':' || v_type], jsonb_build_object(
        'n', coalesce((v_types->(coalesce(r.family, 'desconhecido') || ':' || v_type)->>'n')::integer, 0) + 1,
        'amount', coalesce((v_types->(coalesce(r.family, 'desconhecido') || ':' || v_type)->>'amount')::numeric, 0) + coalesce(r.amount_paid, 0)), true);
    end if;
    continue when p_dry_run or v_status <> 'unique';

    -- vínculo atômico: só grava se o evento ainda estiver sem lead
    update public.stripe_webhook_events set lead_id = v_lead, error = 'reconciled_by_stripe_ids'
     where event_id = r.event_id and lead_id is null;
    continue when not found;

    v_title := concat_ws(' — ', 'Stripe: invoice paid',
      'R$ ' || translate(to_char(r.amount_paid, 'FM999G999G990D00'), ',.', '.,'), nullif(r.description, ''));
    v_data := jsonb_build_object(
      'activity_type', 'payment', 'channel', 'stripe', 'source', 'stripe_webhook', 'title', v_title, 'description', r.description,
      'amount', r.amount_paid, 'currency', r.currency, 'status', r.status,
      'mode', case when r.subscription_id is not null then 'subscription' else 'payment' end,
      'stripe_event_id', r.event_id, 'stripe_object_id', r.invoice_id, 'stripe_invoice_id', r.invoice_id,
      'stripe_subscription_id', r.subscription_id, 'stripe_customer_id', r.customer_id,
      'customer', jsonb_build_object('name', r.payload->'data'->'object'->>'customer_name',
                                     'email', r.payload->'data'->'object'->>'customer_email',
                                     'phone', r.payload->'data'->'object'->>'customer_phone'),
      'products', jsonb_build_array(jsonb_build_object('name', r.description, 'price_id', r.price_id, 'product_id', r.product_id, 'qty', r.quantity, 'amount', r.amount_paid)),
      'livemode', r.livemode)
      || jsonb_build_object(
      'billing_reason', r.billing_reason, 'product_family', r.family, 'offer', r.offer, 'charge_type', v_type,
      'discount', r.discount_amount, 'nominal_amount', r.nominal_amount, 'paid_at', r.paid_at,
      'dedupe_key', 'invoice:' || r.invoice_id,
      'backfill_reason', 'reconciled_by_stripe_ids', 'backfilled_at', now(),
      'reconciliation', jsonb_build_object('run_id', v_run, 'keys', jsonb_build_array('subscription_id', 'customer_id'), 'sources', v_res->'sources'));

    insert into public.lead_activity_log (lead_id, event_type, event_timestamp, event_data, entity_type, entity_id, entity_name, value_numeric, source_channel)
    values (v_lead, 'stripe_invoice_paid', coalesce(r.event_at, r.paid_at), v_data, 'stripe', r.invoice_id, v_title, r.amount_paid, 'stripe')
    returning id into v_act;
    if v_act is null then
      raise exception 'histórico não gravado para o evento %; nada foi alterado', r.event_id;
    end if;

    insert into public.stripe_reconciliation_log (run_id, event_id, invoice_id, lead_id, activity_id, action, amount_paid, previous_error, evidence)
    values (v_run, r.event_id, r.invoice_id, v_lead, v_act, 'linked', r.amount_paid, r.error,
            jsonb_build_object('resolution', v_res - 'lead_id', 'charge_type', v_type, 'family', r.family, 'offer', r.offer, 'billing_reason', r.billing_reason));
    v_written := v_written + 1; v_written_amount := v_written_amount + coalesce(r.amount_paid, 0);
  end loop;
  return jsonb_build_object('dry_run', p_dry_run, 'run_id', case when p_dry_run then null else v_run end, 'evaluated', v_n,
    'by_status', v_by, 'unique_by_type', v_types, 'written', v_written, 'written_amount', v_written_amount);
end
$$;

-- 10) Relatório agregado dos eventos sem lead (pagamentos, falhas e ciclo de vida), sem gravar nada.
create function public.stripe_unlinked_report(p_from timestamptz default null, p_to timestamptz default null)
returns table (event_type text, status text, reason text, events bigint, amount numeric)
language sql stable set search_path = '' as $$
  with e as (
    select w.event_type, w.payload->'data'->'object' as o, w.processed_at
    from public.stripe_webhook_events w
    where w.lead_id is null and (p_from is null or w.processed_at >= p_from) and (p_to is null or w.processed_at < p_to)
      and (w.event_type like 'invoice.%' or w.event_type like 'customer.subscription.%' or w.event_type like 'checkout.session.%')
  ),
  k as (
    select e.event_type, e.o,
      case when e.event_type like 'customer.subscription.%' then e.o->>'id'
           else coalesce(nullif(e.o->'parent'->'subscription_details'->>'subscription', ''), public.stripe_ref_id(e.o->'subscription')) end as sub,
      public.stripe_ref_id(e.o->'customer') as cus
    from e
  ),
  z as (select k.event_type, public.stripe_resolve_lead(k.sub, k.cus, true) as res,
               case when k.event_type = 'invoice.paid' then public.stripe_cents(k.o->'amount_paid') end as amount from k)
  select z.event_type, z.res->>'status', z.res->>'reason', count(*), sum(z.amount)
  from z group by 1, 2, 3
$$;

revoke all on function public.stripe_canonical_lead(uuid), public.stripe_lead_candidates(text, text), public.stripe_resolve_lead(text, text, boolean),
  public.stripe_reconcile_paid_invoices(text[], boolean, timestamptz, timestamptz), public.stripe_unlinked_report(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.stripe_canonical_lead(uuid), public.stripe_lead_candidates(text, text), public.stripe_resolve_lead(text, text, boolean),
  public.stripe_reconcile_paid_invoices(text[], boolean, timestamptz, timestamptz), public.stripe_unlinked_report(timestamptz, timestamptz) to service_role;
revoke all on function public.stripe_invoice_facts(jsonb), public.stripe_charge_type(text, text, numeric), public.stripe_cents(jsonb), public.stripe_ref_id(jsonb) from public, anon;
grant execute on function public.stripe_invoice_facts(jsonb), public.stripe_charge_type(text, text, numeric), public.stripe_cents(jsonb), public.stripe_ref_id(jsonb) to authenticated, service_role;