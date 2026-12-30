-- Esquema mínimo, só com o que a conciliação Stripe lê e grava. Dados sintéticos.
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
create table public.user_roles (user_id uuid, role text);
create function public.is_admin(user_id uuid) returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from public.user_roles where user_roles.user_id = $1 and role = 'admin') $$;
create table public.lia_attendances (id uuid primary key, merged_into uuid, is_test boolean default false, lead_status text, nome text);
create table public.stripe_webhook_events (event_id text primary key, event_type text not null, lead_id uuid, payload jsonb, error text, processed_at timestamptz not null default now());
create table public.stripe_subscriptions (id uuid primary key default gen_random_uuid(), stripe_subscription_id text unique, stripe_customer_id text, lead_id uuid, status text, product text, current_period_end timestamptz, cancel_at_period_end boolean, canceled_at timestamptz);
create table public.stripe_payment_units (id uuid primary key default gen_random_uuid(), lead_id uuid, stripe_customer_id text, charge_kind text, ativacao_status text, mensalidade_status text,
  stripe_event_id text, stripe_checkout_id text, unit_index integer not null default 1, unit_total numeric, product_name text, paid_at timestamptz,
  id_dongle text, stripe_seller_id text, id_smartdent text, numero_rms text, pre_ativacao_data date, pre_ativacao_status text, ativacao_data date,
  mensalidade_data date, verificado boolean, hw_suficiente boolean, versoes_piratas boolean, ativo boolean);
create table public.lead_activity_log (id uuid primary key default gen_random_uuid(), lead_id uuid not null, event_type text not null, event_timestamp timestamptz not null default now(),
  event_data jsonb not null default '{}', entity_type text, entity_id text, entity_name text, value_numeric numeric, source_channel text, dedupe_hash text, created_at timestamptz default now());
create index on public.lead_activity_log (entity_type, entity_id);
create unique index uq_lal_dedupe on public.lead_activity_log (lead_id, event_type, dedupe_hash) where dedupe_hash is not null;
-- mesma regra do banco real: chave explícita vira hash; repetição é descartada em silêncio
create function public.trg_lal_dedupe() returns trigger language plpgsql as $$
declare v_hash text;
begin
  v_hash := coalesce(new.dedupe_hash, case when nullif(new.event_data->>'dedupe_key', '') is not null then md5(new.event_type || '|' || (new.event_data->>'dedupe_key')) end);
  if v_hash is null then return new; end if;
  new.dedupe_hash := v_hash;
  if exists (select 1 from public.lead_activity_log where lead_id = new.lead_id and event_type = new.event_type and dedupe_hash = v_hash) then return null; end if;
  return new;
end $$;
create trigger trg_lal_dedupe_before_insert before insert on public.lead_activity_log for each row execute function public.trg_lal_dedupe();
alter table public.stripe_webhook_events enable row level security;
alter table public.lead_activity_log enable row level security;
alter table public.stripe_subscriptions enable row level security;
grant select on public.stripe_webhook_events, public.lead_activity_log to authenticated;
grant select on public.lia_attendances, public.stripe_subscriptions, public.stripe_payment_units to authenticated;
alter table public.lia_attendances enable row level security;
alter table public.stripe_payment_units enable row level security;
create policy adm on public.lia_attendances for select to authenticated using (public.is_admin(auth.uid()));
create policy adm on public.stripe_subscriptions for select to authenticated using (public.is_admin(auth.uid()));
create policy adm on public.stripe_payment_units for select to authenticated using (public.is_admin(auth.uid()));
grant all on all tables in schema public to service_role;
create policy adm on public.stripe_webhook_events for select to authenticated using (public.is_admin(auth.uid()));
create policy adm on public.lead_activity_log for all to authenticated using (public.is_admin(auth.uid()));
