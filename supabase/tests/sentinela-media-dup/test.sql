-- Fixtures sintéticas; roda só no banco descartável criado por sentinela-media-dup.sh, depois de sentinela-media-cleanup/test.sql.
\set ON_ERROR_STOP on
-- original (com fila, transcrição e Doc) + segunda captura da mesma mensagem com os mesmos bytes
create function public.d_pair(tag text, lead uuid, o_tl text default 'logged', d_reason text default 'captura_duplicada', o_reason text default null) returns void language plpgsql as $$
declare o uuid; d uuid; s text; p jsonb;
begin
  o := public.t_msg(tag || 'o', 'audio', 20, lead);
  select sha, old into s, p from public.t_fix where t_fix.tag = d_pair.tag || 'o';
  update public.sentinela_group_messages set message_id = tag, sender_jid = 'r@lid', sender_phone = '5511900000000', from_me = false where id = o;
  insert into public.sentinela_group_messages(created_at, message_ts, instance_name, group_jid, message_id, media_type, lead_id, raw_payload, sender_jid, sender_phone, from_me)
  select created_at, message_ts, 'fixture-2', group_jid, tag, 'audio', lead, p, 'r@lid', '5511900000000', false from public.sentinela_group_messages where id = o returning id into d;
  insert into public.sentinela_backup_proof(drive_file_id, manifest_file_id, scope, kind, expected_sha256, actual_sha256, bytes, row_ids, ok)
  values ('f-' || tag || 'd', 'm', 'fixture', 'jsonl', 'x', 'x', 1000, array[d], true);
  insert into public.sentinela_media_restore_proof(message_row_id, media_type, ok, source_kind, drive_file_ids, file_sha256s, media_sha256, media_bytes, declared_match, prechecked_at, precheck_ok)
  values (d, 'audio', true, 'jsonl', array['f-' || tag || 'd'], array['x'], s, 20480, true, now(), true);
  insert into public.sentinela_media_archive(message_row_id, stable_key, instance_name, group_jid, message_id, media_type, message_at, local_day, status,
      sha256_original, sha256_restored, transcript_status, transcript, phone_doc_file_id, phone_doc_synced_at, phone_doc_dirty, timeline_dirty)
  values (o, 'g@g.us|' || tag || '|audio|0', 'fixture', 'g@g.us', tag, 'audio', '2026-12-01 12:00+00', '2026-12-01', 'backup_verified', s, s, 'done', 'texto', 'doc', now(), false, false);
  insert into public.sentinela_timeline_log(message_row_id, lead_id, status, reason) values (o, lead, o_tl, o_reason), (d, lead, 'skipped', d_reason);
  insert into public.t_fix select tag || 'd', d, s, p, public.t_rowh(d);
  update public.t_fix f set old = m.raw_payload, rowh = public.t_rowh(m.id) from public.sentinela_group_messages m where m.id = f.id and f.tag = d_pair.tag || 'o';
end $$;
create function public.d_el(tag text) returns boolean language sql as $$ select sentinela_archive.is_media_cleanup_eligible(id) from public.t_fix where t_fix.tag = d_el.tag $$;
create function public.d_id(tag text) returns uuid language sql as $$ select id from public.t_fix where t_fix.tag = d_id.tag $$;

do $$
declare lead uuid := gen_random_uuid(); other uuid := gen_random_uuid(); r jsonb; n0 int; ev0 int; tl0 text; ar0 text;
begin
  update public.sentinela_archive_control set value = '{"enabled": false}' where key = 'media_cleanup';
  perform public.d_pair('P1', lead);                                                          -- repetição comprovada, original registrada
  perform public.d_pair('P2', lead, 'skipped', 'vinculo_nao_confirmado', 'vinculo_nao_confirmado'); -- as duas dispensadas pelo mesmo motivo
  perform public.d_pair('X1', lead); update public.sentinela_media_restore_proof set media_sha256 = repeat('1', 64) where message_row_id = public.d_id('X1d'); -- bytes diferentes
  perform public.d_pair('X2', lead); update public.sentinela_group_messages set lead_id = other where id = public.d_id('X2d');                 -- outro lead
  perform public.d_pair('X3', lead); update public.sentinela_group_messages set sender_jid = 'z@lid' where id = public.d_id('X3d');            -- outro remetente
  perform public.d_pair('X4', lead); update public.sentinela_media_archive set transcript_status = 'failed' where message_row_id = public.d_id('X4o'); -- original sem transcrição
  perform public.d_pair('X5', lead); update public.sentinela_media_archive set phone_doc_dirty = true where message_row_id = public.d_id('X5o');      -- Doc não sincronizado
  perform public.d_pair('X6', lead); update public.sentinela_media_archive set timeline_dirty = true where message_row_id = public.d_id('X6o');       -- ficha em reavaliação
  perform public.d_pair('X7', lead, 'skipped', 'vinculo_nao_confirmado', 'telefone_compartilhado');                                            -- motivos diferentes
  perform public.d_pair('X8', lead); update public.sentinela_group_messages set sender_phone = '5511911111111' where id = public.d_id('X8d'); -- outro telefone
  perform public.d_pair('X9', lead); update public.sentinela_timeline_log set status = 'error' where message_row_id = public.d_id('X9o');     -- original com ficha pendente
  perform public.d_pair('XA', lead);                                                                                                          -- terceira captura: sem unicidade
  insert into public.sentinela_group_messages(created_at, message_ts, instance_name, group_jid, message_id, media_type, lead_id, raw_payload)
  values ('2026-12-01 12:00+00', '2026-12-01 12:00+00', 'fixture-3', 'g@g.us', 'XA', 'audio', lead, '{}');
  perform public.d_pair('XB', lead); update public.sentinela_group_messages set message_ts = '2026-12-02 12:00+00' where id = public.d_id('XBd'); -- outro horário
  perform public.d_pair('XC', lead); update public.sentinela_group_messages set created_at = '2026-12-30 01:00+00' where id = public.d_id('XCd'); -- capturada após o corte

  update public.t_fix f set old = m.raw_payload, rowh = public.t_rowh(m.id) from public.sentinela_group_messages m where m.id = f.id and f.tag ~ '^(P|X)[0-9A-C][od]$';
  perform public.t_assert(public.d_el('P1d') and public.d_el('P1o') and public.d_el('P2d') and public.d_el('P2o'), 'repetição comprovada e sua original são elegíveis');
  perform public.t_assert(not (public.d_el('X1d') or public.d_el('X2d') or public.d_el('X3d') or public.d_el('X4d') or public.d_el('X5d') or public.d_el('X6d')
      or public.d_el('X7d') or public.d_el('X8d') or public.d_el('X9d') or public.d_el('XAd') or public.d_el('XBd') or public.d_el('XCd')),
    'repetição sem prova integral (bytes, lead, remetente, telefone, horário, transcrição, Doc, ficha, unicidade, corte) não é elegível');
  perform public.t_assert(not public.d_el('X6o') and public.d_el('X5o'), 'áudio com ficha em reavaliação fica preservado');

  select count(*) into n0 from public.sentinela_group_messages;
  select count(*) into ev0 from public.lead_activity_log;
  select md5(string_agg(t::text, '|' order by message_row_id)) into tl0 from public.sentinela_timeline_log t;
  select md5(string_agg(a::text, '|' order by id)) into ar0 from public.sentinela_media_archive a;
  update public.sentinela_archive_control set value = '{"enabled": true}' where key = 'media_cleanup';
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert(r->>'paused' is null and public.t_reduced(array['P1d','P1o','P2d','P2o']), 'repetições comprovadas reduzidas: só o campo da mídia saiu: ' || r::text);
  perform public.t_assert(public.t_intact(array['X1d','X2d','X3d','X4d','X5d','X6d','X6o','X7d','X8d','X9d','XAd','XBd','XCd']), 'não comprovadas e em reavaliação intactas');
  perform public.t_assert((select count(*) from public.sentinela_group_messages) = n0 and (select count(*) from public.lead_activity_log) = ev0
    and (select md5(string_agg(t::text, '|' order by message_row_id)) from public.sentinela_timeline_log t) = tl0
    and (select md5(string_agg(a::text, '|' order by id)) from public.sentinela_media_archive a) = ar0, 'nenhuma mensagem, ficha, fila ou transcrição alterada');
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'cleaned')::int = 0, 'repetição da rodada não reduz nada: ' || r::text);
  r := sentinela_archive.media_cleanup_report();
  perform public.t_assert((r->'total'->'ficha_em_reavaliacao'->>'n')::int = 1 and (r->'total'->'elegivel') is null, 'relatório mostra a reavaliação e nenhuma elegível restante: ' || (r->'total')::text);
  update public.sentinela_archive_control set value = '{"enabled": false}' where key = 'media_cleanup';
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'blocked')::boolean, 'desligada ao final não executa');
  -- reconferência prévia: sem ela, reprovada ou vencida, a mídia fica; a fila entrega um arquivo com as candidatas dele
  update public.sentinela_archive_control set value = '{"enabled": true}' where key = 'media_cleanup';
  perform public.t_msg('Q1'); perform public.t_msg('Q2'); perform public.t_msg('Q3'); perform public.t_msg('Q4', proof => 'bad');
  update public.sentinela_media_restore_proof set prechecked_at = null, precheck_ok = null where message_row_id in (public.d_id('Q1'), public.d_id('Q4'));
  update public.sentinela_media_restore_proof set precheck_ok = false where message_row_id = public.d_id('Q2');
  update public.sentinela_media_restore_proof set prechecked_at = now() - interval '25 hours' where message_row_id = public.d_id('Q3');
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'cleaned')::int = 0 and public.t_intact(array['Q1','Q2','Q3','Q4']), 'sem reconferência prévia aprovada e recente nada é reduzido: ' || r::text);
  r := sentinela_archive.media_cleanup_report();
  perform public.t_assert((r->'total'->'aguardando_reconferencia_previa'->>'n')::int = 2 and (r->'total'->'copia_reprovada_na_reconferencia_previa'->>'n')::int = 1, 'relatório separa aguardando e reprovada na reconferência prévia: ' || (r->'total')::text);
  r := public.sentinela_precheck_next(100000000);
  perform public.t_assert((r->>'pre')::boolean and jsonb_array_length(r->'targets') = 1 and (r->'targets'->0->>'id')::uuid = public.d_id('Q1')
    and r->'targets'->0->>'expected_sha256' = (select sha from public.t_fix where tag = 'Q1') and r->'files'->0->>'drive_file_id' = 'f-Q1', 'fila da reconferência prévia entrega só a candidata pendente, com o hash provado');
  update public.sentinela_media_restore_proof set prechecked_at = now(), precheck_ok = true where message_row_id = public.d_id('Q1');
  perform public.t_assert(public.sentinela_precheck_next(100000000) is null, 'fila da reconferência prévia vazia depois de conferida; reprovada e vencida não voltam sozinhas');
  r := sentinela_archive.media_cleanup_batch(true, 50);
  perform public.t_assert((r->>'cleaned')::int = 1 and public.t_reduced(array['Q1']) and public.t_intact(array['Q2','Q3','Q4']), 'só a reconferida e aprovada é reduzida: ' || r::text);
  update public.sentinela_archive_control set value = '{"enabled": false}' where key = 'media_cleanup';
  -- pós-redução: só as novas reduzidas (com prévia) e não reconferidas; entrega todas de um arquivo
  update public.sentinela_media_restore_proof set rechecked_at = now() where message_row_id <> public.d_id('Q1');
  r := public.sentinela_postcheck_next(100000000);
  perform public.t_assert(jsonb_array_length(r->'targets') = 1 and (r->'targets'->0->>'id')::uuid = public.d_id('Q1') and r->'files'->0->>'drive_file_id' = 'f-Q1', 'pós-redução: fila entrega só as novas reduzidas ainda não reconferidas');
  update public.sentinela_media_restore_proof set rechecked_at=now(), recheck_ok=true where message_row_id=public.d_id('Q1');
  perform public.t_assert(public.sentinela_postcheck_next(100000000) is null, 'pós-redução: fila vazia depois de conferir');
  perform public.t_assert(true, 'fim das regras de repetição');
end $$;
