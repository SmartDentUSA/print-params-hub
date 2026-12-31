#!/usr/bin/env bash
# Testa a redução das mídias antigas do Sentinela (media_cleanup_batch, funções de prova, reconferência prévia, repetição comprovada
# de captura e ficha em reavaliação) em um Postgres descartável, com fixtures sintéticas. Nunca se conecta ao banco do projeto.
# Uso: nix shell nixpkgs#postgresql_16 -c bash supabase/tests/sentinela-media-cleanup.sh [migrações-novas.sql em ordem]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
base="$(grep -l 'function sentinela_archive.media_cleanup_batch' "$here"/../migrations/*.sql | sort | tail -1)"
mapfile -t migs < <(grep -l 'function public.sentinela_audio_next' "$here"/../migrations/*.sql | sort)
if [ $# -gt 0 ]; then extra=("$@"); else mapfile -t extra < <(grep -lE 'function sentinela_archive.(audio_duplicate_proven|is_media_cleanup_candidate)|function public.sentinela_postcheck_next' "$here"/../migrations/*.sql | sort); fi
dir="$(mktemp -d /tmp/sentinela-pgm.XXXXXX)"; port=55441
run() { if [ "$(id -u)" = 0 ]; then setpriv --reuid=nobody --regid=nogroup --clear-groups "$@"; else "$@"; fi; }
[ "$(id -u)" = 0 ] && chown nobody "$dir"
cleanup() { run pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"; }
trap cleanup EXIT
run initdb -D "$dir/data" -U postgres -A trust >/dev/null
run pg_ctl -D "$dir/data" -o "-p $port -k $dir -c listen_addresses=''" -l "$dir/log" -w start >/dev/null
P="psql -X -q -v ON_ERROR_STOP=1 -h $dir -p $port -U postgres -d postgres"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE || true
$P -f "$here/sentinela-cleanup/schema.sql"
$P -c "create role anon; create role authenticated; create role service_role;
       create function public.fn_is_internal_staff() returns boolean language sql as 'select false';
       create function sentinela_archive.requeue_recoverable() returns integer language sql as 'select 0';
       create table public.wa_lid_phone_map (lid_id text primary key, phone_digits text);
       create table public.team_members (whatsapp_number text, evolution_phone text, notification_phone text, ativo boolean);
       create table public.lia_attendances (id uuid primary key, merged_into uuid, telefone_normalized text, telefone_raw text, wa_phone text, is_test boolean, whatsapp_lid text);
       create table public.lead_activity_log (id uuid primary key default gen_random_uuid(), lead_id uuid, event_type text, dedupe_hash text, entity_id text, event_data jsonb);
       create function public.sentinela_canonical_lead(p uuid) returns uuid language sql stable as 'select coalesce(merged_into, id) from public.lia_attendances where id = p';"
$P -f "$base"
for m in "${migs[@]}" "${extra[@]}"; do $P -f "$m"; done
out="$( { $P -f "$here/sentinela-media-cleanup/test.sql" && $P -f "$here/sentinela-media-dup/test.sql"; } 2>&1 || true)"
echo "$out" | grep -E 'ok:|FALHOU|ERROR' || true
if echo "$out" | grep -qE 'FALHOU|ERROR'; then echo "FALHOU: etapas em sessão única"; exit 1; fi
echo "$out" | grep -q 'ok: fim das regras de repetição' || { echo "FALHOU: teste incompleto"; exit 1; }
$P -c "update public.sentinela_archive_control set value = '{\"enabled\": true}' where key = 'media_cleanup'"
q() { $P -Atc "$1"; }
check() { if [ "$(q "$2")" = t ]; then echo "NOTICE:  ok: $1"; else echo "FALHOU: $1"; exit 1; fi; }
n0="$(q "select count(*) from public.sentinela_media_cleanup_log")"

# linha em uso por outra sessão: fica para a próxima rodada, sem esperar, sem pausar e sem tocar nela
q "select public.t_new('U1'); select public.t_new('U2')" >/dev/null
( $P -c "begin; select 1 from public.sentinela_group_messages where message_id='U1' for update; select pg_sleep(1.5); commit;" >/dev/null ) &
sleep 0.4
r="$(q "select sentinela_archive.media_cleanup_batch(true, 20)")"; wait
echo "$r" | grep -q '"cleaned": 1' && echo "$r" | grep -q '"in_use_skipped": 1' || { echo "FALHOU: linha em uso: $r"; exit 1; }
echo "NOTICE:  ok: linha em uso é pulada, a livre é reduzida: $r"
check "linha em uso intacta e sem pausa" "select (select m.raw_payload->'message' ? 'base64' from public.sentinela_group_messages m where m.message_id='U1') and (select value->>'paused_reason' is null from public.sentinela_archive_control where key='media_cleanup')"
r="$(q "select sentinela_archive.media_cleanup_batch(true, 20)")"
echo "$r" | grep -q '"cleaned": 1' || { echo "FALHOU: rodada seguinte: $r"; exit 1; }
echo "NOTICE:  ok: rodada seguinte reduz a que estava em uso"

# duas reduções ao mesmo tempo: a segunda sai ocupada
q "select public.t_new('V1')" >/dev/null
( $P -Atc "begin; select sentinela_archive.media_cleanup_batch(true, 20); select pg_sleep(1.5); commit;" > "$dir/s1" ) &
sleep 0.5
r="$(q "select sentinela_archive.media_cleanup_batch(true, 20)")"; wait
echo "$r" | grep -q '"busy": true' && grep -q '"cleaned": 1' "$dir/s1" || { echo "FALHOU: simultâneas: $r / $(cat "$dir/s1")"; exit 1; }
echo "NOTICE:  ok: reduções simultâneas: a primeira conclui, a segunda sai ocupada"
check "sem duplicata no registro" "select count(*) = $n0 + 3 and count(distinct message_row_id) = $n0 + 3 from public.sentinela_media_cleanup_log"
echo "TODOS OS TESTES PASSARAM"
