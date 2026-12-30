#!/usr/bin/env bash
# Testa a fila de transcrição dos áudios do Sentinela (preparo, telefone confirmado, entrega, Docs e atualização da ficha)
# em um Postgres descartável, com fixtures sintéticas. Nunca se conecta ao banco do projeto.
# Uso: nix shell nixpkgs#postgresql_16 -c bash supabase/tests/sentinela-audio.sh [migrações.sql em ordem]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
base="$(grep -l 'function sentinela_archive.media_cleanup_batch' "$here"/../migrations/*.sql | sort | tail -1)"
if [ $# -gt 0 ]; then migs=("$@"); else mapfile -t migs < <(grep -l 'function public.sentinela_audio_next' "$here"/../migrations/*.sql | sort); fi
dir="$(mktemp -d /tmp/sentinela-pga.XXXXXX)"; port=55442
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
for m in "${migs[@]}"; do $P -f "$m"; done
out="$($P -f "$here/sentinela-audio/test.sql" 2>&1 || true)"
echo "$out" | grep -E 'ok:|FALHOU|ERROR' || true
if echo "$out" | grep -qE 'FALHOU|ERROR'; then echo "FALHOU: etapas em sessão única"; exit 1; fi
q() { $P -Atc "$1"; }

# duas rodadas ao mesmo tempo nunca recebem o mesmo áudio
q "update public.sentinela_media_archive set transcript_status = 'pending', transcript_attempts = 0, transcript_next_at = null, status = 'pending' where message_id in ('A1','A2')" >/dev/null
( $P -Atc "begin; select public.a_ids(public.sentinela_audio_next(70000000, 1)); select pg_sleep(1.5); commit;" > "$dir/s1" ) &
sleep 0.5
r="$(q "select public.a_ids(public.sentinela_audio_next(70000000, 10))")"; wait
a="$(grep -o 'A[12]' "$dir/s1" | sort -u | tr '\n' ' ')"; b="$(echo "$r" | grep -o 'A[12]' | sort -u | tr '\n' ' ')"
if [ -n "$a" ] && [ -n "$b" ] && [ "$a" != "$b" ] && [ "$(echo "$a$b" | wc -w)" = 2 ]; then echo "NOTICE:  ok: rodadas simultâneas não recebem o mesmo áudio ($a/ $b)"; else echo "FALHOU: simultâneas: '$a' / '$b'"; exit 1; fi
[ "$(q "select count(*) = count(distinct stable_key) from public.sentinela_media_archive")" = t ] || { echo "FALHOU: fila duplicada"; exit 1; }
echo "TODOS OS TESTES PASSARAM"
