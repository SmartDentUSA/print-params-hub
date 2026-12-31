-- Só para o ambiente descartável: tabelas mínimas, com as colunas e chaves únicas que os handlers REAIS usam (lidas do esquema
-- de produção em 31/12/2026). Sem gatilhos de produção: efeitos que dependem deles não são exercitados aqui.
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;
alter role authenticator set lock_timeout = '8s'; alter role authenticator set statement_timeout = '8s'; -- como em produção
alter role anon set statement_timeout = '3s';
create table public.sentinela_instances (id uuid primary key default gen_random_uuid(), instance_name text not null unique, label text,
  capture_groups boolean default true, capture_direct boolean default false, active boolean default true, created_at timestamptz default now(), updated_at timestamptz default now());
create table public.wa_groups (id uuid primary key default gen_random_uuid(), group_jid text not null unique, name text not null, instance_name text, picture_url text,
  is_admin boolean, ativo boolean, enabled boolean, synced_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());
create table public.sentinela_config (id uuid primary key default gen_random_uuid(), group_id uuid unique, monitoring_active boolean, updated_at timestamptz default now());
create table public.sentinela_group_messages (id uuid primary key default gen_random_uuid(), created_at timestamptz default now(), instance_name text, group_id uuid,
  group_jid text not null, group_name text, message_id text, sender_jid text, sender_phone text, sender_name text, lead_id uuid, message_text text, media_type text,
  media_url text, from_me boolean, message_ts timestamptz, raw_payload jsonb, processed boolean, is_group boolean);
create unique index sentinela_messages_unique on public.sentinela_group_messages (instance_name, message_id);
create table public.sentinela_archive_control (key text primary key, value jsonb, updated_at timestamptz default now());
create table public.system_health_logs (id uuid primary key default gen_random_uuid(), created_at timestamptz default now(), function_name text not null,
  severity text, error_type text, details jsonb);
create table public.lia_attendances (id uuid primary key default gen_random_uuid(), telefone_normalized text, merged_into uuid);
create table public.wa_lid_phone_map (lid_id text primary key, phone_digits text not null);
create table public.whatsapp_inbox (id uuid primary key default gen_random_uuid(), created_at timestamptz default now(), phone text not null, phone_normalized text,
  lead_id uuid, message_text text, direction text, instance_name text, wa_message_id text, is_group boolean, sender_name text, remote_jid text, raw_payload jsonb, processed_at timestamptz);
create unique index whatsapp_inbox_instance_msg_uidx on public.whatsapp_inbox (instance_name, wa_message_id);
create table public.lead_activity_log (id uuid primary key default gen_random_uuid(), lead_id uuid, event_type text, entity_type text, entity_id text,
  event_data jsonb, source_channel text, event_timestamp timestamptz);
create table public.team_members (id uuid primary key default gen_random_uuid(), evolution_instance_name text, evolution_api_key text, evolution_phone text, ativo boolean default true);
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
