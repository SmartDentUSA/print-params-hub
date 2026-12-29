-- Fixtures sintéticas; roda só no banco descartável criado por sentinela-cleanup.sh.
\set ON_ERROR_STOP on
create extension if not exists pgcrypto;
insert into public.sentinela_archive_control(key, value) values ('cleanup', '{"enabled": false}');

create function public.t_payload(tag text) returns jsonb language sql as $$
  select jsonb_build_object('key', jsonb_build_object('id', tag), 'messageType', 'conversation', 'pushName', 'Fixture ' || tag,
    'message', jsonb_build_object('base64', (select string_agg(md5(random()::text), '') from generate_series(1, 400))))
$$;
create function public.t_msg(tag text, mtype text, lead uuid default null, age interval default '3 days') returns uuid language sql as $$
  insert into public.sentinela_group_messages(created_at, instance_name, group_jid, message_id, media_type, lead_id, raw_payload)
  values (now() - age, 'fixture', 'g@g.us', tag, mtype, lead, public.t_payload(tag)) returning id
$$;
create function public.t_proof(mid uuid, good boolean default true) returns void language sql as $$
  insert into public.sentinela_backup_proof(drive_file_id, manifest_file_id, scope, kind, expected_sha256, actual_sha256, row_ids, ok)
  values ('f-' || mid, 'm', 'fixture', 'jsonl', 'x', 'x', array[mid], good)
$$;
create function public.t_media(mid uuid, tag text, mtype text, st text, tr text default 'not_applicable', restored text default 'h') returns void language sql as $$
  insert into public.sentinela_media_archive(message_row_id, stable_key, instance_name, group_jid, message_id, media_type, message_at, local_day, status, sha256_original, sha256_restored, transcript_status)
  values (mid, 'g@g.us|' || tag || '|' || mtype || '|0', 'fixture', 'g@g.us', tag, mtype, now(), current_date, st, 'h', restored, tr)
$$;
create table public.t_fix(tag text primary key, id uuid, eligible boolean, b bigint, h text);
create function public.t_snap() returns void language sql as $$
  update public.t_fix f set b = pg_column_size(m.raw_payload), h = md5(m.raw_payload::text) from public.sentinela_group_messages m where m.id = f.id
$$;
create function public.t_assert(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;

do $$
declare i uuid; lead uuid := gen_random_uuid();
begin
  i := public.t_msg('A', 'text');  perform public.t_proof(i); insert into public.t_fix values ('A', i, true);
  i := public.t_msg('B', 'image'); perform public.t_proof(i); perform public.t_media(i, 'B', 'image', 'stored'); insert into public.t_fix values ('B', i, true);
  i := public.t_msg('C', 'image'); perform public.t_proof(i); perform public.t_media(i, 'C', 'image', 'pending'); insert into public.t_fix values ('C', i, false);
  i := public.t_msg('D', 'text');  insert into public.t_fix values ('D', i, false);                         -- sem prova da cópia
  i := public.t_msg('E', 'text', lead); perform public.t_proof(i);
       insert into public.sentinela_timeline_log(message_row_id, lead_id, status) values (i, lead, 'logged'); insert into public.t_fix values ('E', i, true);
  i := public.t_msg('F', 'text', lead); perform public.t_proof(i); insert into public.t_fix values ('F', i, false);   -- timeline pendente
  i := public.t_msg('G', 'audio'); perform public.t_proof(i); perform public.t_media(i, 'G', 'audio', 'stored', 'pending'); insert into public.t_fix values ('G', i, false);
  i := public.t_msg('H', 'text', null, '0'); perform public.t_proof(i); insert into public.t_fix values ('H', i, false);   -- dia corrente
  i := public.t_msg('I', 'video'); perform public.t_proof(i); perform public.t_media(i, 'I', 'video', 'unrecoverable'); insert into public.t_fix values ('I', i, false);
  i := public.t_msg('J', 'text');  perform public.t_proof(i, false); insert into public.t_fix values ('J', i, false);   -- cópia reprovada
  i := public.t_msg('K', 'image'); perform public.t_proof(i); perform public.t_media(i, 'K', 'image', 'stored', 'not_applicable', 'outro'); insert into public.t_fix values ('K', i, false); -- hash restaurado diverge
  i := public.t_msg('L', 'image'); perform public.t_proof(i); insert into public.t_fix values ('L', i, false);       -- mídia fora da fila
  perform public.t_snap();
end $$;

-- 1. simulação
do $$ declare r jsonb; begin
  r := sentinela_archive.cleanup_batch(false, 100);
  perform public.t_assert((r->>'eligible_in_batch')::int = 3 and (r->>'cleaned')::int = 0, 'simulação lista só as 3 elegíveis: ' || r::text);
  perform public.t_assert((select count(*) from public.sentinela_cleanup_log) = 0, 'simulação não registra nada');
  perform public.t_assert((select bool_and(md5(m.raw_payload::text) = f.h) from public.t_fix f join public.sentinela_group_messages m on m.id = f.id), 'simulação não altera conteúdo');
end $$;

-- 2. desligada
do $$ declare r jsonb; begin
  r := sentinela_archive.cleanup_batch(true, 100);
  perform public.t_assert((r->>'blocked')::boolean and (select count(*) from public.sentinela_cleanup_log) = 0, 'limpeza desligada não executa: ' || r::text);
end $$;

-- 3. execução não vazia
update public.sentinela_archive_control set value = '{"enabled": true}' where key = 'cleanup';
do $$ declare r jsonb; begin
  r := sentinela_archive.cleanup_batch(true, 100);
  perform public.t_assert((r->>'cleaned')::int = 3 and r->>'paused' is null, 'lote não vazio conclui sem se autoexcluir: ' || r::text);
  perform public.t_assert((select count(*) from public.sentinela_cleanup_log) = 3
    and (select bool_and(f.eligible) from public.sentinela_cleanup_log c join public.t_fix f on f.id = c.message_row_id), 'registro só das linhas reduzidas');
  perform public.t_assert((select bool_and(c.bytes_before = f.b and c.bytes_after = pg_column_size(m.raw_payload) and c.bytes_after < c.bytes_before)
    from public.sentinela_cleanup_log c join public.t_fix f on f.id = c.message_row_id join public.sentinela_group_messages m on m.id = c.message_row_id), 'bytes antes = tamanho original; depois = tamanho gravado');
  perform public.t_assert((r->>'bytes_before')::bigint = (select sum(b) from public.t_fix where eligible), 'total de bytes do retorno confere');
  perform public.t_assert((select bool_and(m.raw_payload ? '_sentinela_slim' and m.raw_payload->'key'->>'id' = f.tag and not m.raw_payload ? 'message'
      and (m.raw_payload->'_sentinela_slim'->>'bytes_originais')::bigint = f.b)
    from public.t_fix f join public.sentinela_group_messages m on m.id = f.id where f.eligible), 'conteúdo reduzido preserva a identificação');
  perform public.t_assert((select bool_and(md5(m.raw_payload::text) = f.h) from public.t_fix f join public.sentinela_group_messages m on m.id = f.id where not f.eligible),
    'mídia pendente, sem prova, timeline pendente, áudio sem transcrição, dia corrente, irrecuperável, cópia reprovada, hash divergente e mídia fora da fila ficam intactas');
  perform public.t_assert((select value->>'paused_reason' is null from public.sentinela_archive_control where key = 'cleanup'), 'sem pausa em execução válida');
end $$;

-- 4. repetição
do $$ declare r jsonb; h text; begin
  select md5(string_agg(md5(raw_payload::text), '' order by id)) into h from public.sentinela_group_messages;
  r := sentinela_archive.cleanup_batch(true, 100);
  perform public.t_assert((r->>'eligible_in_batch')::int = 0 and (r->>'cleaned')::int = 0, 'repetição não encontra nada: ' || r::text);
  perform public.t_assert((select count(*) from public.sentinela_cleanup_log) = 3
    and h = (select md5(string_agg(md5(raw_payload::text), '' order by id)) from public.sentinela_group_messages), 'repetição não duplica registro nem altera conteúdo');
end $$;

-- 5. divergência na reconferência: uma linha deixa de ser atualizada -> desfaz o lote inteiro e pausa
do $$ declare i uuid; begin
  i := public.t_msg('M', 'text'); perform public.t_proof(i); insert into public.t_fix values ('M', i, true);
  i := public.t_msg('N', 'text'); perform public.t_proof(i); insert into public.t_fix values ('N', i, true);
  perform public.t_snap();
end $$;
create function public.t_skip_n() returns trigger language plpgsql as $$ begin if old.message_id = 'N' then return null; end if; return new; end $$;
create trigger t_skip_n before update on public.sentinela_group_messages for each row execute function public.t_skip_n();
do $$ declare r jsonb; begin
  r := sentinela_archive.cleanup_batch(true, 100);
  perform public.t_assert((r->>'paused')::boolean and (r->>'cleaned')::int = 0 and r->>'reason' like 'divergência: 2 selecionados, 1 válidos%', 'divergência pausa: ' || r::text);
  perform public.t_assert((select count(*) from public.sentinela_cleanup_log) = 3, 'divergência não registra nada');
  perform public.t_assert((select bool_and(md5(m.raw_payload::text) = f.h) from public.t_fix f join public.sentinela_group_messages m on m.id = f.id where f.tag in ('M', 'N')), 'divergência desfaz também a linha que tinha sido reduzida');
  perform public.t_assert((select value->>'paused_reason' is not null and value->>'enabled' = 'true' from public.sentinela_archive_control where key = 'cleanup'), 'pausa gravada');
  r := sentinela_archive.cleanup_batch(true, 100);
  perform public.t_assert((r->>'blocked')::boolean, 'pausada não tenta de novo: ' || r::text);
end $$;
drop trigger t_skip_n on public.sentinela_group_messages;

-- 6. falha ao registrar -> desfaz a redução
update public.sentinela_archive_control set value = '{"enabled": true}' where key = 'cleanup';
create function public.t_log_fail() returns trigger language plpgsql as $$ begin raise exception 'falha sintética do registro'; end $$;
create trigger t_log_fail before insert on public.sentinela_cleanup_log for each row execute function public.t_log_fail();
do $$ declare r jsonb; begin
  r := sentinela_archive.cleanup_batch(true, 100);
  perform public.t_assert((r->>'paused')::boolean and r->>'reason' = 'falha sintética do registro', 'falha no registro pausa: ' || r::text);
  perform public.t_assert((select count(*) from public.sentinela_cleanup_log) = 3
    and (select bool_and(md5(m.raw_payload::text) = f.h) from public.t_fix f join public.sentinela_group_messages m on m.id = f.id where f.tag in ('M', 'N')), 'sem registro não há redução');
end $$;
drop trigger t_log_fail on public.sentinela_cleanup_log;

-- 7. depois de liberada, o mesmo lote conclui uma única vez
update public.sentinela_archive_control set value = '{"enabled": true}' where key = 'cleanup';
do $$ declare r jsonb; begin
  r := sentinela_archive.cleanup_batch(true, 100);
  perform public.t_assert((r->>'cleaned')::int = 2 and (select count(*) from public.sentinela_cleanup_log) = 5, 'lote retomado conclui: ' || r::text);
end $$;

-- fixtures da etapa de concorrência (executada pelo script, em sessões separadas)
do $$ declare i uuid; begin
  i := public.t_msg('P', 'image'); perform public.t_proof(i); perform public.t_media(i, 'P', 'image', 'stored'); insert into public.t_fix values ('P', i, true);
  i := public.t_msg('Q', 'text');  perform public.t_proof(i); insert into public.t_fix values ('Q', i, true);
  perform public.t_snap();
end $$;
