#!/usr/bin/env bash
# Testa a proteção da captura do Sentinela em ambiente descartável (nunca no banco do projeto): Postgres e PostgREST próprios,
# funções SQL reais, encaminhador em estágio e os módulos REAIS do receptor do Sentinela, do handler legado e da conferência de
# origem, com bloqueio exclusivo real da tabela. A rede fica restrita a 127.0.0.1: nenhum endereço real é alcançável.
# Uso: nix shell nixpkgs#postgresql_17 nixpkgs#postgrest -c bash supabase/staging/sentinela-ingest-buffer/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d /tmp/sentinela-buf.XXXXXX)"; port=55447; rest=55448
run() { if [ "$(id -u)" = 0 ]; then setpriv --reuid=nobody --regid=nogroup --clear-groups "$@"; else "$@"; fi; }
[ "$(id -u)" = 0 ] && chown nobody "$dir"
cleanup() { [ -n "${rest_pid:-}" ] && kill "$rest_pid" 2>/dev/null || true; run pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
run initdb -D "$dir/data" -U postgres -A trust >/dev/null
run pg_ctl -D "$dir/data" -o "-p $port -k $dir -c listen_addresses='127.0.0.1' -c max_connections=120" -l "$dir/log" -w start >/dev/null
P="psql -X -q -v ON_ERROR_STOP=1 -h $dir -p $port -U postgres -d postgres"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE || true
$P -f "$here/fixtures.sql"
$P -f "$here/schema.sql"
secret="segredo-sintetico-apenas-para-o-teste-descartavel-0001"
PGRST_DB_URI="postgres://authenticator@127.0.0.1:$port/postgres" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET="$secret" \
  PGRST_SERVER_HOST=127.0.0.1 PGRST_SERVER_PORT=$rest PGRST_DB_POOL=40 PGRST_LOG_LEVEL=crit postgrest >"$dir/rest.log" 2>&1 &
rest_pid=$!
for _ in $(seq 1 80); do curl -fsS -o /dev/null "http://127.0.0.1:$rest/" 2>/dev/null && break; sleep 0.25; done
curl -fsS -o /dev/null "http://127.0.0.1:$rest/" || { cat "$dir/rest.log"; echo "FALHOU: PostgREST não iniciou"; exit 1; }
curl -fsS -o /dev/null "http://127.0.0.1:$rest/sentinela_instances?limit=0" 2>/dev/null && { echo "FALHOU: visitante leu tabela"; exit 1; } || true
export NO_COLOR=1 DENO_NO_PACKAGE_JSON=1 SENTINELA_TEST_PGPORT=$port SENTINELA_TEST_REST="http://127.0.0.1:$rest" SENTINELA_TEST_JWT_SECRET="$secret"
deno cache --no-check "$here/unit_test.ts" "$here/integration_test.ts" >/dev/null 2>&1   # baixa dependências antes de fechar a rede
set +e
uo="$(deno test --no-check --cached-only --allow-read --allow-env "$here/unit_test.ts" 2>&1)"; urc=$?
set -e
echo "$uo" | grep -E '\.\.\. |^(ok|FAILED) ' || true
[ "$urc" = 0 ] && echo "$uo" | grep -qE '^ok \| [0-9]+ passed \| 0 failed' || { echo "$uo" | tail -40; echo "FALHOU: teste de regras"; exit 1; }
set +e
out="$(timeout 420 deno test --no-check --cached-only --allow-read --allow-env --allow-sys --allow-net=127.0.0.1 ${SENTINELA_TEST_FILTER:+--filter "$SENTINELA_TEST_FILTER"} "$here/integration_test.ts" 2>&1)"; rc=$?
set -e
[ -n "${SENTINELA_TEST_LOG:-}" ] && printf '%s\n' "$out" > "$SENTINELA_TEST_LOG"
echo "$out" | grep -E '\.\.\. |^(ok|FAILED) |^MEDIDA' || true
[ "$rc" = 0 ] && echo "$out" | grep -qE '^ok \| [0-9]+ passed \| 0 failed' || { echo "$out" | tail -80; echo "FALHOU: teste integrado"; exit 1; }
n="$($P -Atc "select count(*) from public.sentinela_group_messages")"
# Remover a fila com conteúdo não resolvido tem de ser recusado, sem apagar nada.
$P -c "insert into public.sentinela_ingest_buffer (status, reason, content_sha, envelope, proof) values ('quarantine', 'teste_rollback', 'x', '{\"a\":1}', 'service')"
if $P -f "$here/rollback.sql" >/dev/null 2>&1; then echo "FALHOU: rollback apagou conteúdo não resolvido"; exit 1; fi
[ "$($P -Atc "select count(*) from public.sentinela_ingest_buffer where reason = 'teste_rollback'")" = 1 ] || { echo "FALHOU: rollback recusado alterou a fila"; exit 1; }
echo "ok: rollback recusado enquanto há conteúdo não resolvido"
$P -c "delete from public.sentinela_ingest_buffer where reason = 'teste_rollback'"
$P -f "$here/rollback.sql"
[ "$($P -Atc "select to_regclass('public.sentinela_ingest_buffer') is null and to_regclass('public.sentinela_ingest_event') is null and (select count(*) from public.sentinela_group_messages)=$n and (select count(*) from pg_proc where proname like 'sentinela_buffer_%')=0")" = t ] || { echo "FALHOU: rollback"; exit 1; }
echo "ok: rollback remove a fila e preserva as mensagens"
echo "TODOS OS TESTES PASSARAM"
