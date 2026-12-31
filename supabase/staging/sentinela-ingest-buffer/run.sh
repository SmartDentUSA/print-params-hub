#!/usr/bin/env bash
# Testa a proteção da captura do Sentinela em ambiente descartável (nunca no banco do projeto): Postgres próprio,
# funções SQL reais, encaminhador em estágio e receptor/legado simulados por HTTP, com bloqueio exclusivo real da tabela.
# Uso: nix shell nixpkgs#postgresql_17 -c bash supabase/staging/sentinela-ingest-buffer/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d /tmp/sentinela-buf.XXXXXX)"; port=55447
run() { if [ "$(id -u)" = 0 ]; then setpriv --reuid=nobody --regid=nogroup --clear-groups "$@"; else "$@"; fi; }
[ "$(id -u)" = 0 ] && chown nobody "$dir"
cleanup() { run pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
run initdb -D "$dir/data" -U postgres -A trust >/dev/null
run pg_ctl -D "$dir/data" -o "-p $port -k $dir -c listen_addresses='127.0.0.1'" -l "$dir/log" -w start >/dev/null
P="psql -X -q -v ON_ERROR_STOP=1 -h $dir -p $port -U postgres -d postgres"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE || true
$P -c "create role anon; create role authenticated; create role service_role bypassrls;
  create table public.sentinela_group_messages (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
    instance_name text not null, group_jid text not null, message_id text, raw_payload jsonb,
    constraint sentinela_messages_unique unique (instance_name, message_id));
  create table public.sentinela_instances (id uuid primary key default gen_random_uuid(), instance_name text not null, active boolean not null default true,
    capture_groups boolean not null default true, capture_direct boolean not null default false);
  create table public.wa_groups (id uuid primary key default gen_random_uuid(), group_jid text not null);
  create table public.sentinela_config (group_id uuid, monitoring_active boolean);
  grant select, insert on public.sentinela_group_messages to service_role;
  grant select on public.sentinela_instances, public.wa_groups, public.sentinela_config to service_role;"
$P -f "$here/schema.sql"
NO_COLOR=1 DENO_NO_PACKAGE_JSON=1 deno test -A "$here/unit_test.ts" 2>&1 | grep -E '\.\.\. |^(ok|FAILED)|error' || true
out="$(NO_COLOR=1 DENO_NO_PACKAGE_JSON=1 SENTINELA_TEST_PGPORT=$port timeout 240 deno test -A "$here/integration_test.ts" 2>&1 | tee "${SENTINELA_TEST_LOG:-/dev/null}" || true)"
echo "$out" | grep -E '\.\.\. |^(ok|FAILED) ' || true
echo "$out" | grep -qE '^ok \| [0-9]+ passed \| 0 failed' || { echo "$out" | tail -60; echo "FALHOU: teste integrado"; exit 1; }
n="$($P -Atc "select count(*) from public.sentinela_group_messages")"
$P -f "$here/rollback.sql"
[ "$($P -Atc "select to_regclass('public.sentinela_ingest_buffer') is null and (select count(*) from public.sentinela_group_messages)=$n and (select count(*) from pg_proc where proname like 'sentinela_buffer_%')=0")" = t ] || { echo "FALHOU: rollback"; exit 1; }
echo "ok: rollback remove a fila e preserva as mensagens"
echo "TODOS OS TESTES PASSARAM"
