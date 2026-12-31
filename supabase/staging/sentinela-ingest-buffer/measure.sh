#!/usr/bin/env bash
# Mede, em Postgres descartável com dados sintéticos, quanto dura a compactação de uma tabela com o mesmo formato da real:
# 34.803 linhas, 7 índices, ~56 MB vivos e ~6,4 GB de espaço morto no TOAST deixado por 4.294 reduções.
set -euo pipefail
dir=/tmp/sentinela-measure/pg; rm -rf "$dir"; mkdir -p "$dir"; port=55451
run() { if [ "$(id -u)" = 0 ]; then setpriv --reuid=nobody --regid=nogroup --clear-groups "$@"; else "$@"; fi; }
[ "$(id -u)" = 0 ] && chown nobody "$dir"
trap 'run pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
run initdb -D "$dir/data" -U postgres -A trust >/dev/null
run pg_ctl -D "$dir/data" -o "-p $port -k $dir -c listen_addresses='' -c max_wal_size=2GB -c wal_level=logical -c autovacuum=off" -l "$dir/log" -w start >/dev/null
P="psql -X -q -v ON_ERROR_STOP=1 -h $dir -p $port -U postgres -d postgres"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE || true
q() { $P -Atc "$1"; }
$P <<'SQL'
create table public.sentinela_group_messages (
  id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), instance_name text not null default 'i',
  group_id uuid, group_jid text not null, group_name text, message_id text, sender_jid text, sender_phone text, sender_name text, lead_id uuid,
  message_text text, media_type text, media_url text, from_me boolean default false, message_ts timestamptz, raw_payload jsonb,
  processed boolean not null default false, processed_at timestamptz, ai_batch_id uuid, sentiment text, intent text, urgency text,
  topics text[], product_mentions text[], competitor_mentions text[], pain_points text[], buy_signals boolean not null default false,
  relevance_score integer, is_group boolean not null default true,
  constraint sentinela_messages_unique unique (instance_name, message_id));
create index on public.sentinela_group_messages (group_id);
create index on public.sentinela_group_messages (message_ts desc);
create index on public.sentinela_group_messages (created_at) where not processed;
create index on public.sentinela_group_messages (message_ts desc) where buy_signals = true;
create index on public.sentinela_group_messages (lead_id) where lead_id is not null;
alter table public.sentinela_group_messages alter column raw_payload set storage external;
insert into public.sentinela_group_messages (instance_name, group_id, group_jid, group_name, message_id, sender_jid, sender_name, message_text, media_type, message_ts, raw_payload)
select 'inst_' || (g % 23), gen_random_uuid(), (g % 400) || '@g.us', 'grupo ' || (g % 400), 'M' || g, (g % 5000) || '@lid', 'nome ' || g,
       repeat(md5(g::text), 4), 'text', now() - (g || ' minutes')::interval,
       jsonb_build_object('key', jsonb_build_object('id', 'M' || g, 'remoteJid', (g % 400) || '@g.us'),
                          'message', jsonb_build_object('conversation', (select string_agg(md5(g::text || i::text), '') from generate_series(1, 45) i)))
from generate_series(1, 34803) g;
SQL
echo "linhas base: $(q "select count(*) from public.sentinela_group_messages")"
# 4.294 mídias de ~1,49 MB cada (6,39 GB), em lotes
for s in $(seq 1 100 4294); do
  q "update public.sentinela_group_messages set media_type='audio', raw_payload = jsonb_set(raw_payload, '{message,base64}', to_jsonb(repeat('A', 1488850))) where message_id in (select 'M' || g from generate_series($s, least($s + 99, 4294)) g)" >/dev/null
done
echo "com mídias: $(q "select pg_total_relation_size('public.sentinela_group_messages')")"
for s in $(seq 1 100 4294); do
  q "update public.sentinela_group_messages set raw_payload = (raw_payload #- '{message,base64}') || '{\"sentinela_midia_removida\":true}' where message_id in (select 'M' || g from generate_series($s, least($s + 99, 4294)) g)" >/dev/null
done
q "vacuum (analyze, truncate false) public.sentinela_group_messages" >/dev/null
q "checkpoint" >/dev/null
echo "ANTES total=$(q "select pg_total_relation_size('public.sentinela_group_messages')") toast=$(q "select pg_total_relation_size(reltoastrelid) from pg_class where oid='public.sentinela_group_messages'::regclass") vivo_raw=$(q "select sum(pg_column_size(raw_payload)) from public.sentinela_group_messages") linhas=$(q "select count(*) from public.sentinela_group_messages") ids=$(q "select md5(string_agg(id::text, ',' order by id)) from public.sentinela_group_messages") conteudo=$(q "select md5(string_agg(md5(raw_payload::text), ',' order by id)) from public.sentinela_group_messages")"
for n in 1 2 3; do
  # gravação concorrente durante a compactação: mede quanto ela espera
  ( sleep 0.15; t0=$(date +%s%N); q "insert into public.sentinela_group_messages (instance_name, group_jid, message_id) values ('inst_1','1@g.us','W$n')" >/dev/null; echo "  rodada $n: gravação concorrente esperou $(( ($(date +%s%N) - t0) / 1000000 )) ms" ) &
  t0=$(date +%s%N); q "vacuum full public.sentinela_group_messages" >/dev/null; ms=$(( ($(date +%s%N) - t0) / 1000000 )); wait
  echo "rodada $n: VACUUM FULL durou ${ms} ms; total=$(q "select pg_total_relation_size('public.sentinela_group_messages')")"
  [ "$n" = 1 ] && echo "DEPOIS total=$(q "select pg_total_relation_size('public.sentinela_group_messages')") linhas=$(q "select count(*) from public.sentinela_group_messages where message_id not like 'W%'") ids=$(q "select md5(string_agg(id::text, ',' order by id)) from public.sentinela_group_messages where message_id not like 'W%'") conteudo=$(q "select md5(string_agg(md5(raw_payload::text), ',' order by id)) from public.sentinela_group_messages where message_id not like 'W%'")"
done
echo FIM
