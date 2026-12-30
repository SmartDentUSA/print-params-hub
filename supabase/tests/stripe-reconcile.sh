#!/usr/bin/env bash
# Testa a conciliação Stripe ↔ histórico do lead (resolução por ID exato, visão financeira, reconciliação e acesso)
# em um Postgres descartável, com fixtures sintéticas. Nunca se conecta ao banco do projeto.
# Uso: nix shell nixpkgs#postgresql_16 -c bash supabase/tests/stripe-reconcile.sh [migrações.sql em ordem]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
if [ $# -gt 0 ]; then migs=("$@"); else mapfile -t migs < <(grep -l 'function public.stripe_reconcile_paid_invoices' "$here"/../migrations/*.sql | sort); fi
dir="$(mktemp -d /tmp/stripe-pg.XXXXXX)"; port=55447
run() { if [ "$(id -u)" = 0 ]; then setpriv --reuid=nobody --regid=nogroup --clear-groups "$@"; else "$@"; fi; }
[ "$(id -u)" = 0 ] && chown nobody "$dir"
cleanup() { run pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
run initdb -D "$dir/data" -U postgres -A trust >/dev/null
run pg_ctl -D "$dir/data" -o "-p $port -k $dir -c listen_addresses=''" -l "$dir/log" -w start >/dev/null
P="psql -X -q -v ON_ERROR_STOP=1 -h $dir -p $port -U postgres -d postgres"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE || true
$P -f "$here/stripe-reconcile/schema.sql"
for m in "${migs[@]}"; do $P -f "$m"; done
out="$($P -f "$here/stripe-reconcile/test.sql" 2>&1 || true)"
echo "$out" | grep -E 'ok:|FALHOU|ERROR' || true
if echo "$out" | grep -qE 'FALHOU|ERROR'; then echo "FALHOU"; exit 1; fi
n="$(echo "$out" | grep -c 'ok:')"
echo "TODOS OS TESTES PASSARAM ($n)"
