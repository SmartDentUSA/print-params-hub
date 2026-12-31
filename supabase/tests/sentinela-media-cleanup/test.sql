-- Fixtures sintéticas; roda só no banco descartável criado por sentinela-media-cleanup.sh.
\set ON_ERROR_STOP on
create extension if not exists pgcrypto;
create function public.t_bytes(kb int) returns bytea language sql as $$ select string_agg(gen_random_bytes(1024), ''::bytea) from generate_series(1, kb) $$;
create function public.t_b64(b bytea) returns text language sql as $$ select translate(encode(b, 'base64'), E'\n', '') $$;
create table public.t_fix(tag text primary key, id uuid, sha text, old jsonb, rowh text);
create function public.t_rowh(i uuid) returns text language sql as $$
  select md5(row((to_jsonb(m) - 'raw_payload'))::text) from public.sentinela_group_messages m where m.id = i $$;
-- mensagem com mídia; por padrão: antes do corte, cópia do registro conferida e prova de restauração correta
create function public.t_msg(tag text, mtype text default 'image', kb int default 40, lead uuid default null, created timestamptz default '2026-12-01 12:00+00',
    ts timestamptz default '2026-12-01 12:00+00', file_ok boolean default true, proof text default 'ok', thumb_kb int default 1) returns uuid language plpgsql as $$
declare i uuid; b bytea := public.t_bytes(kb); s text := encode(sha256(b), 'hex'); p jsonb;
begin
  p := jsonb_build_object('key', jsonb_build_object('id', tag), 'pushName', 'Fixture ' || tag, 'messageType', mtype || 'Message',
         'message', jsonb_build_object(mtype || 'Message', jsonb_build_object('caption', 'legenda ' || tag, 'url', 'https://exemplo.invalid/' || tag,
            'fileSha256', encode(sha256(b), 'base64'), 'jpegThumbnail', public.t_b64(public.t_bytes(thumb_kb))), 'base64', public.t_b64(b)));
  insert into public.sentinela_group_messages(created_at, message_ts, instance_name, group_jid, message_id, media_type, lead_id, message_text, raw_payload)
  values (created, ts, 'fixture', 'g@g.us', tag, mtype, lead, case when mtype = 'audio' then null else 'texto ' || tag end, p) returning id into i;
  insert into public.sentinela_backup_proof(drive_file_id, manifest_file_id, scope, kind, expected_sha256, actual_sha256, bytes, row_ids, ok)
  values ('f-' || tag, 'm', 'fixture', 'jsonl', 'x', 'x', 1000, array[i], file_ok);
  if proof <> 'none' then
    insert into public.sentinela_media_restore_proof(message_row_id, media_type, ok, reason, source_kind, drive_file_ids, file_sha256s, media_sha256, media_bytes, declared_match, prechecked_at, precheck_ok)
    values (i, mtype, proof <> 'bad', case when proof = 'bad' then 'mídia da cópia difere do registro atual' end, 'jsonl', array['f-' || tag], array['x'],
            case when proof = 'stale' then repeat('0', 64) else s end, length(b), true, now(), true);
  end if;
  insert into public.t_fix values (tag, i, s, p, public.t_rowh(i));
  return i;
end $$;
create function public.t_new(tag text) returns uuid language sql as $$ select public.t_msg(tag) $$;
create function public.t_assert(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;
create function public.t_intact(tags text[]) returns boolean language sql as $$
  select bool_and(m.raw_payload = f.old and public.t_rowh(m.id) = f.rowh) from public.t_fix f join public.sentinela_group_messages m on m.id = f.id where f.tag = any(tags) $$;
create function public.t_reduced(tags text[]) returns boolean language sql as $$
  select bool_and(not (m.raw_payload->'message' ? 'base64')
      and (m.raw_payload - 'sentinela_midia_removida') = (f.old #- '{message,base64}')            -- todo o resto do JSON igual
      and m.raw_payload->'sentinela_midia_removida'->>'sha256' = f.sha
      and m.raw_payload->'sentinela_midia_removida'->'arquivos_drive' = to_jsonb(array['f-' || f.tag])
      and public.t_rowh(m.id) = f.rowh)                                                              -- texto, lead, classificação e demais colunas iguais
    from public.t_fix f join public.sentinela_group_messages m on m.id = f.id where f.tag = any(tags) $$;

do $$
declare i uuid; lead uuid := gen_random_uuid();
begin
  perform public.t_msg('A');
  i := public.t_msg('B', 'video', 60, lead); insert into public.sentinela_timeline_log(message_row_id, lead_id, status) values (i, lead, 'logged');
  perform public.t_msg('C', 'audio', 20);
  i := public.t_msg('D', 'audio', 20, lead); insert into public.sentinela_timeline_log(message_row_id, lead_id, status) values (i, lead, 'logged'); -- áudio de lead sem transcrição
  perform public.t_msg('E', 'image', 40, lead);                                        -- timeline pendente
  perform public.t_msg('F', proof => 'bad');                                           -- prova reprovada
  perform public.t_msg('G', proof => 'none');                                          -- sem prova de restauração
  perform public.t_msg('H', 'unknown');                                                -- tipo não reconhecido
  perform public.t_msg('I', created => '2026-12-30 01:00+00', ts => '2026-12-30 01:00+00');   -- depois do corte
  perform public.t_msg('J', created => '2026-12-30 01:00+00', ts => '2026-12-29 23:00+00');   -- capturada depois do corte
  perform public.t_msg('J2', created => '2026-12-29 23:00+00', ts => '2026-12-29 23:28:30+00'); -- mensagem no instante do corte
  perform public.t_msg('L', kb => 4);                                                  -- pequena
  perform public.t_msg('M', file_ok => false);                                         -- cópia do registro reprovada
  i := public.t_msg('N'); update public.sentinela_media_restore_proof set rechecked_at = now(), recheck_ok = false where message_row_id = i;
  perform public.t_msg('S', kb => 9, thumb_kb => 200);                                 -- sem ganho real
  perform public.t_msg('K', proof => 'stale');                                         -- bytes atuais diferentes dos provados
end $$;

do $$ declare r jsonb; begin
  r := sentinela_archive.media_cleanup_batch(false, 50);
  perform public.t_assert((r->>'selected')::int = 5 and (r->>'cleaned')::int = 0, 'simulação seleciona só A, B, C, S e K: ' || r::text);
  perform public.t_assert((select public.t_intact(array_agg(tag)) from public.t_fix) and (select count(*) from public.sentinela_media_cleanup_log) = 0, 'simulação não altera nem registra');
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'blocked')::boolean and (select public.t_intact(array_agg(tag)) from public.t_fix), 'desligada não executa: ' || r::text);

  update public.sentinela_archive_control set value = '{"enabled": true}' where key = 'media_cleanup';
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'paused')::boolean and r->>'reason' like 'divergência:%', 'bytes atuais diferentes da prova: desfaz o lote e pausa: ' || r::text);
  perform public.t_assert((select public.t_intact(array_agg(tag)) from public.t_fix) and (select count(*) from public.sentinela_media_cleanup_log) = 0
    and (select count(*) from public.sentinela_media_restore_proof where skip_reason is not null) = 0, 'lote divergente desfeito por inteiro');
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'blocked')::boolean, 'pausada não executa até revisão');

  update public.sentinela_media_restore_proof set ok = false where message_row_id = (select id from public.t_fix where tag = 'K');
  update public.sentinela_archive_control set value = '{"enabled": true}' where key = 'media_cleanup';
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'cleaned')::int = 3 and (r->>'no_gain_skipped')::int = 1 and (r->>'bytes_after')::bigint < (r->>'bytes_before')::bigint / 10, 'reduz A, B e C: ' || r::text);
  perform public.t_assert(public.t_reduced(array['A','B','C']), 'só o campo da mídia saiu; JSON restante, legenda, texto, lead e demais colunas iguais; referência da cópia gravada');
  perform public.t_assert(public.t_intact(array['D','E','F','G','H','I','J','J2','L','M','N','S','K']), 'preservadas intactas: áudio de lead, timeline pendente, prova reprovada/ausente, unknown, depois do corte, pequena, cópia reprovada, reconferência reprovada, sem ganho');
  perform public.t_assert((select count(*) = 3 and bool_and(bytes_after < bytes_before and media_bytes > 0) from public.sentinela_media_cleanup_log), 'registro com bytes antes e depois só das 3 reduzidas');
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'cleaned')::int = 0 and (select count(*) from public.sentinela_media_cleanup_log) = 3, 'repetição não reduz nem duplica: ' || r::text);
end $$;

-- falha ao registrar desfaz a redução
create function public.t_boom() returns trigger language plpgsql as $$ begin raise exception 'falha simulada no registro'; end $$;
create trigger t_boom before insert on public.sentinela_media_cleanup_log for each row execute function public.t_boom();
do $$ declare r jsonb; begin
  perform public.t_new('T');
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'paused')::boolean and public.t_intact(array['T']), 'falha no registro desfaz a redução e pausa: ' || r::text);
end $$;
drop trigger t_boom on public.sentinela_media_cleanup_log;
do $$ declare r jsonb; begin
  update public.sentinela_archive_control set value = '{"enabled": true}' where key = 'media_cleanup';
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'cleaned')::int = 1 and public.t_reduced(array['T']), 'retomada conclui: ' || r::text);
end $$;

-- prova: próximo arquivo lista só mídia antiga sem prova; hash atual calculado no banco
do $$ declare r jsonb; c record; g uuid := (select id from public.t_fix where tag = 'G'); begin
  r := public.sentinela_restore_next(100000000, false);
  perform public.t_assert(r->>'kind' = 'jsonl' and jsonb_array_length(r->'targets') = 1 and (r->'targets'->0->>'id')::uuid = g, 'próxima prova: só a mídia antiga ainda sem prova');
  select * into c from public.sentinela_restore_current(array[g]);
  perform public.t_assert(c.db_sha256 = (select sha from public.t_fix where tag = 'G') and c.db_bytes = 40960, 'hash e tamanho dos bytes atuais conferem');
  select * into c from public.sentinela_restore_current(array[(select id from public.t_fix where tag = 'A')]);
  perform public.t_assert(c.db_sha256 is null, 'registro já reduzido não tem bytes para comparar');
  r := public.sentinela_restore_next(100000000, true);
  perform public.t_assert((r->>'recheck')::boolean and r->'targets'->0->>'expected_sha256' is not null, 'reconferência aponta uma mídia já reduzida com o hash provado');
  r := to_jsonb(sentinela_archive.enqueue_media(100));
  perform public.t_assert(r = '3' and (select count(*) = 3 and bool_and(message_id in ('I','J','J2')) from public.sentinela_media_archive), 'fila de mídias novas só recebe o que veio depois do corte');
  r := sentinela_archive.media_cleanup_report();
  perform public.t_assert((r->'total'->'reduzida'->>'n')::int = 4 and (r->'total'->'audio_de_lead_sem_transcricao'->>'n')::int = 1 and (r->'total'->'timeline_do_lead_pendente'->>'n')::int = 1, 'relatório separa reduzidas e causas de preservação');
end $$;
