#!/usr/bin/env bash
# Testa a fila de proteção da captura do Sentinela em um Postgres descartável (nunca no banco do projeto),
# incluindo um bloqueio exclusivo simulado na tabela de mensagens, como o de uma compactação física.
# Uso: nix shell nixpkgs#postgresql_17 -c bash supabase/staging/sentinela-ingest-buffer/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d /tmp/sentinela-buf.XXXXXX)"; port=55447
run() { if [ "$(id -u)" = 0 ]; then setpriv --reuid=nobody --regid=nogroup --clear-groups "$@"; else "$@"; fi; }
[ "$(id -u)" = 0 ] && chown nobody "$dir"
cleanup() { run pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
run initdb -D "$dir/data" -U postgres -A trust >/dev/null
run pg_ctl -D "$dir/data" -o "-p $port -k $dir -c listen_addresses=''" -l "$dir/log" -w start >/dev/null
P="psql -X -q -v ON_ERROR_STOP=1 -h $dir -p $port -U postgres -d postgres"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE || true
$P -c "create role anon; create role authenticated; create role service_role bypassrls;
  create table public.sentinela_group_messages (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
    instance_name text not null, group_jid text not null, message_id text, raw_payload jsonb,
    constraint sentinela_messages_unique unique (instance_name, message_id));
  grant select, insert on public.sentinela_group_messages to service_role;"
$P -f "$here/schema.sql"
out="$($P -f "$here/test.sql" 2>&1 || true)"
echo "$out" | grep -E 'ok:|FALHOU|ERROR' || true
if echo "$out" | grep -qE 'FALHOU|ERROR'; then exit 1; fi
echo "$out" | grep -q 'fim do teste em sessão única' || { echo "FALHOU: teste incompleto"; exit 1; }
q() { $P -Atc "$1"; }
S="set role service_role;"
check() { if [ "$(q "$2" | tail -1)" = t ]; then echo "NOTICE:  ok: $1"; else echo "FALHOU: $1"; exit 1; fi; }
q "delete from public.sentinela_ingest_buffer; delete from public.sentinela_group_messages" >/dev/null

# A. bloqueio exclusivo na tabela de mensagens (o que um VACUUM FULL faz) por 4 s
( $P -c "begin; lock table public.sentinela_group_messages in access exclusive mode; select pg_sleep(4); commit;" >/dev/null ) &
sleep 0.6
t0=$(date +%s%N)
for i in 1 2 3 4 5; do q "$S select public.sentinela_buffer_enqueue('inst_a','m:L$i',array['L$i'],'{\"data\":{\"key\":{\"id\":\"L$i\"}}}')->>'state'" | grep -q new || { echo "FALHOU: guardar durante bloqueio"; exit 1; }; done
ms=$(( ($(date +%s%N) - t0) / 1000000 ))
[ "$ms" -lt 2500 ] || { echo "FALHOU: guardar esperou o bloqueio (${ms} ms)"; exit 1; }
echo "NOTICE:  ok: 5 avisos guardados em ${ms} ms com a tabela de mensagens bloqueada"
if q "$S set lock_timeout='500ms'; insert into public.sentinela_group_messages (instance_name, group_jid, message_id) values ('inst_a','g@g.us','L1')" >/dev/null 2>&1; then echo "FALHOU: gravação direta deveria ficar bloqueada"; exit 1; fi
echo "NOTICE:  ok: gravação direta na tabela fica bloqueada (é o que perderia a mensagem hoje)"
check "nada perdido: 5 pendentes com conteúdo" "$S select count(*)=5 and bool_and(payload is not null) from public.sentinela_ingest_buffer where status='pending'"
wait

# B. depois do bloqueio: reenvio entrega (gravação com a regra de repetição da tabela) e confirma
q "update public.sentinela_ingest_buffer set lease_until = now() - interval '1 second'" >/dev/null
q "$S do \$\$ declare r record; begin
  for r in select * from public.sentinela_buffer_claim(10,120) loop
    insert into public.sentinela_group_messages (instance_name, group_jid, message_id, raw_payload)
      values (r.instance_name,'g@g.us', r.payload->'data'->'key'->>'id', r.payload->'data') on conflict (instance_name, message_id) do nothing;
    perform public.sentinela_buffer_done(r.id, r.lease_token, array[r.payload->'data'->'key'->>'id'], 0);
  end loop; end \$\$" >/dev/null
check "todas as 5 mensagens do período bloqueado estão na tabela, sem duplicata" "select count(*)=5 and count(distinct message_id)=5 from public.sentinela_group_messages"
check "conferência por instância + ID sem faltas e fila vazia" "$S select (r->>'saved_ids_missing')::int=0 and (r->>'pending')::int=0 and (r->>'saved_ids')::int=5 from public.sentinela_buffer_report() r"

# C. duas rotinas de reenvio ao mesmo tempo nunca pegam o mesmo aviso
for i in 1 2 3 4 5 6; do q "$S select public.sentinela_buffer_enqueue('inst_a','m:P$i',array['P$i'],'{\"a\":1}','none',1)" >/dev/null; done
sleep 1.2
( $P -Atc "$S begin; select count(*) from public.sentinela_buffer_claim(4,120); select pg_sleep(1); commit;" > "$dir/c1" ) &
sleep 0.3
c2="$(q "$S select count(*) from public.sentinela_buffer_claim(4,120)")"; wait
c1="$(head -1 "$dir/c1")"
[ "$c1" = 4 ] && [ "$c2" = 2 ] || { echo "FALHOU: reservas simultâneas: $c1 / $c2"; exit 1; }
echo "NOTICE:  ok: reservas simultâneas não se sobrepõem ($c1 + $c2 de 6)"
check "cada aviso reservado uma única vez" "select count(*)=6 and count(distinct lease_token)=6 and bool_and(attempts=2) from public.sentinela_ingest_buffer where event_key like 'm:P%'"

# D. desfazer o estágio não toca na tabela de mensagens
n="$(q "select count(*) from public.sentinela_group_messages")"
$P -f "$here/rollback.sql"
check "rollback remove a fila e preserva as mensagens" "select to_regclass('public.sentinela_ingest_buffer') is null and (select count(*) from public.sentinela_group_messages)=$n and (select count(*) from pg_proc where proname like 'sentinela_buffer_%')=0"
echo "TODOS OS TESTES PASSARAM"
