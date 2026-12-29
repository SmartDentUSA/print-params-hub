#!/usr/bin/env bash
# Testa sentinela_archive.cleanup_batch em um Postgres descartável, com fixtures sintéticas.
# Nunca se conecta ao banco do projeto. Uso: nix shell nixpkgs#postgresql_16 -c bash supabase/tests/sentinela-cleanup.sh [arquivo.sql da função]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
fn="${1:-$(grep -l 'function sentinela_archive.cleanup_batch' "$here"/../migrations/*.sql | sort | tail -1)}"
dir="$(mktemp -d /tmp/sentinela-pg.XXXXXX)"; port=55439
run() { if [ "$(id -u)" = 0 ]; then setpriv --reuid=nobody --regid=nogroup --clear-groups "$@"; else "$@"; fi; }
[ "$(id -u)" = 0 ] && chown nobody "$dir"
cleanup() { run pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
run initdb -D "$dir/data" -U postgres -A trust >/dev/null
run pg_ctl -D "$dir/data" -o "-p $port -k $dir -c listen_addresses=''" -l "$dir/log" -w start >/dev/null
P="psql -X -q -v ON_ERROR_STOP=1 -h $dir -p $port -U postgres -d postgres"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE || true
$P -f "$here/sentinela-cleanup/schema.sql"
# da migração entra só a função da limpeza
python3 - "$fn" > "$dir/fn.sql" <<'PY'
import re, sys
s = open(sys.argv[1]).read()
m = re.search(r"create or replace function sentinela_archive\.cleanup_batch.*?\$function\$;", s, re.S | re.I)
assert m, "função cleanup_batch não encontrada em " + sys.argv[1]
print(m.group(0))
PY
$P -f "$dir/fn.sql"
out="$($P -f "$here/sentinela-cleanup/test.sql" 2>&1 || true)"
echo "$out" | grep -E 'ok:|FALHOU|ERROR' || true
if echo "$out" | grep -qE 'FALHOU|ERROR'; then echo "FALHOU: etapas em sessão única"; exit 1; fi
q() { $P -Atc "$1"; }
check() { if [ "$(q "$2")" = t ]; then echo "NOTICE:  ok: $1"; else echo "FALHOU: $1"; exit 1; fi; }
[ "$(q "select count(*) from public.sentinela_cleanup_log")" = 5 ] || { echo "FALHOU: etapas em sessão única"; exit 1; }

# 8. concorrência: a mídia de P perde a prova enquanto a limpeza espera a linha -> reconferência reprova, desfaz e pausa
( $P -c "begin; update public.sentinela_media_archive set status='failed' where message_id='P'; select 1 from public.sentinela_group_messages where message_id='P' for update; select pg_sleep(1.2); commit;" >/dev/null ) &
sleep 0.4
r="$(q "select sentinela_archive.cleanup_batch(true, 100)")"; wait
echo "$r" | grep -q '"paused": true' && echo "$r" | grep -q '2 selecionados, 1 válidos' || { echo "FALHOU: concorrência com perda de prova: $r"; exit 1; }
echo "NOTICE:  ok: prova perdida durante a espera reprova o lote: $r"
check "lote concorrente desfeito por inteiro, sem registro" "select (select count(*) from public.sentinela_cleanup_log) = 5 and (select bool_and(md5(m.raw_payload::text) = f.h) from public.t_fix f join public.sentinela_group_messages m on m.id = f.id where f.tag in ('P','Q'))"

# 9. linha travada por outra sessão além do limite -> não espera, desfaz e pausa
q "update public.sentinela_archive_control set value='{\"enabled\": true}' where key='cleanup'" >/dev/null
( $P -c "begin; select 1 from public.sentinela_group_messages where message_id='Q' for update; select pg_sleep(3.5); commit;" >/dev/null ) &
sleep 0.4
r="$(q "select sentinela_archive.cleanup_batch(true, 100)")"; wait
echo "$r" | grep -q '"paused": true' || { echo "FALHOU: linha travada: $r"; exit 1; }
echo "NOTICE:  ok: linha travada por outra sessão pausa sem alterar: $r"
check "nada alterado com linha travada" "select (select count(*) from public.sentinela_cleanup_log) = 5 and (select md5(m.raw_payload::text) = f.h from public.t_fix f join public.sentinela_group_messages m on m.id = f.id where f.tag = 'Q')"

# 10. duas limpezas ao mesmo tempo: a segunda sai sem tocar em nada, sem pausa e sem duplicar
q "update public.sentinela_archive_control set value='{\"enabled\": true}' where key='cleanup'" >/dev/null
( $P -Atc "begin; select sentinela_archive.cleanup_batch(true, 100); select pg_sleep(1.5); commit;" > "$dir/s1" ) &
sleep 0.5
r="$(q "select sentinela_archive.cleanup_batch(true, 100)")"; wait
echo "$r" | grep -q '"busy": true' || { echo "FALHOU: segunda limpeza simultânea: $r"; exit 1; }
grep -q '"cleaned": 1' "$dir/s1" || { echo "FALHOU: primeira limpeza simultânea: $(cat "$dir/s1")"; exit 1; }
echo "NOTICE:  ok: limpezas simultâneas: primeira conclui 1, segunda sai ocupada"
check "sem duplicata e sem pausa após simultâneas; P segue intacta" "select (select count(*) from public.sentinela_cleanup_log) = 6 and (select count(distinct message_row_id) from public.sentinela_cleanup_log) = 6 and (select value->>'paused_reason' is null from public.sentinela_archive_control where key='cleanup') and (select md5(m.raw_payload::text) = f.h from public.t_fix f join public.sentinela_group_messages m on m.id = f.id where f.tag = 'P')"
echo "TODOS OS TESTES PASSARAM"
