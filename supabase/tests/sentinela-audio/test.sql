-- Fixtures sintéticas dos áudios do Sentinela; roda só no banco descartável criado por sentinela-audio.sh.
\set ON_ERROR_STOP on
create extension if not exists pgcrypto;
create function public.t_assert(ok boolean, msg text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'FALHOU: %', msg; end if; raise notice 'ok: %', msg; end $$;
create function public.a_msg(tag text, phone text default null, jid text default null, lead uuid default null, proof text default 'ok', kb int default 4,
    queued boolean default true, file text default null, ts timestamptz default '2026-12-10 12:00+00') returns uuid language plpgsql as $$
declare i uuid; b bytea := (select string_agg(gen_random_bytes(1024), ''::bytea) from generate_series(1, greatest(kb, 1))); p jsonb; f text := coalesce(file, 'f-' || tag);
begin
  p := jsonb_build_object('key', jsonb_build_object('id', tag), 'message', jsonb_build_object('audioMessage',
         jsonb_build_object('seconds', 12, 'mimetype', 'audio/ogg; codecs=opus', 'fileSha256', encode(sha256(b), 'base64')))
         || case when kb > 0 then jsonb_build_object('base64', translate(encode(b, 'base64'), E'\n', '')) else '{}'::jsonb end);
  insert into public.sentinela_group_messages(created_at, message_ts, instance_name, group_jid, group_name, message_id, media_type, lead_id, sender_phone, sender_jid, sender_name, raw_payload, processed)
  values (ts, ts, 'fixture', 'g@g.us', 'Grupo fixture', tag, 'audio', lead, phone, jid, 'Fulano ' || tag, p, true) returning id into i;
  insert into public.sentinela_backup_proof(drive_file_id, manifest_file_id, scope, kind, expected_sha256, actual_sha256, bytes, row_ids, ok)
  values (f, 'm', 'fixture', 'jsonl', 'x', 'x', 1000, array[i], true)
  on conflict (drive_file_id) do update set row_ids = public.sentinela_backup_proof.row_ids || excluded.row_ids;
  if proof <> 'none' then
    insert into public.sentinela_media_restore_proof(message_row_id, media_type, ok, reason, source_kind, drive_file_ids, file_sha256s, media_sha256, media_bytes, declared_match)
    values (i, 'audio', proof = 'ok', case when proof = 'bad' then 'cópia sem os bytes da mídia' end, 'jsonl', array[f], array['x'], encode(sha256(b), 'hex'), length(b), true);
  end if;
  if queued then
    insert into public.sentinela_media_archive(message_row_id, stable_key, instance_name, group_jid, group_name, message_id, media_type, message_at, local_day, sender_name, status, next_attempt_at, transcript_status)
    values (i, 'g@g.us|' || tag || '|audio|0', 'fixture', 'g@g.us', 'Grupo fixture', tag, 'audio', ts, (ts at time zone 'America/Sao_Paulo')::date, 'Fulano ' || tag, 'pending', null, 'pending');
  end if;
  return i;
end $$;
create function public.a(tag text) returns public.sentinela_media_archive language sql as $$ select * from public.sentinela_media_archive where message_id = tag $$;
create function public.a_ids(j jsonb) returns text[] language sql as $$ select coalesce(array_agg(t->>'message_id' order by t->>'message_id'), '{}') from jsonb_array_elements(coalesce(j->'targets', '[]'::jsonb)) t $$;

insert into public.wa_lid_phone_map(lid_id, phone_digits) values ('111', '5516999990001'), ('222', '5516999990002'), ('333', '5516999990003'), ('444', '5516988880004'), ('555', '5516999990005');
insert into public.team_members(whatsapp_number, ativo) values ('+55 (16) 98888-0004', true);
insert into public.lia_attendances(id, telefone_normalized) values ('00000000-0000-0000-0000-0000000000a1', '+5516999990001'), ('00000000-0000-0000-0000-0000000000a4', '+5516988880004');

do $$
declare lead uuid := '00000000-0000-0000-0000-0000000000a1'; r jsonb; j jsonb; i uuid; n int; o uuid; l2 uuid := '00000000-0000-0000-0000-0000000000b2'; l3 uuid := '00000000-0000-0000-0000-0000000000b3'; ev text := 'sentinela_interacao_monitorada';
begin
  perform public.a_msg('A1', '5516999990001', '111@lid', lead, file => 'arq1');          -- lead identificado
  perform public.a_msg('A2', '5516999990001', '111@lid', file => 'arq1');                -- mesmo remetente, mesmo arquivo
  perform public.a_msg('B1', '5516999990002', '222@lid', queued => false);               -- ficou fora da fila
  perform public.a_msg('C1', null, '999@lid');                                           -- sem telefone
  perform public.a_msg('C2', '5516999990009', '333@lid');                                -- telefone da mensagem diverge do mapa
  perform public.a_msg('C3', '120363000000000001', 'g@g.us');                            -- só o grupo
  perform public.a_msg('C4', null, '555@lid');                                           -- telefone só no mapa
  perform public.a_msg('C5', '5516999990006', '5516999990006:12@s.whatsapp.net');        -- identificador com o próprio número
  perform public.a_msg('D1', '5516988880004', '444@lid', '00000000-0000-0000-0000-0000000000a4'); -- remetente da equipe
  perform public.a_msg('E1', '5516999990002', '222@lid', proof => 'bad');                -- cópia reprovada
  perform public.a_msg('E2', '5516999990002', '222@lid', proof => 'none', kb => 0);      -- sem prova e já sem bytes
  perform public.a_msg('E3', '5516999990002', '222@lid', proof => 'none', kb => 8);      -- sem prova, bytes ainda no registro
  perform public.a_msg('N1', '5516999990002', '222@lid', queued => false, ts => '2026-12-30 01:00+00'); -- depois do corte

  r := public.sentinela_audio_prepare(300);
  perform public.t_assert((r->>'incluidos')::int = 1 and (public.a('B1')).status = 'pending' and (public.a('B1')).next_attempt_at is null and (public.a('N1')).id is null,
    'inclui só o áudio antigo que ficou fora da fila: ' || r::text);
  r := public.sentinela_audio_prepare(300);
  perform public.t_assert((r->>'incluidos')::int = 0 and (r->>'identificados')::int = 0 and (select count(*) = count(distinct stable_key) from public.sentinela_media_archive),
    'reexecução não duplica: ' || r::text);
  perform public.t_assert((public.a('A1')).sender_e164 = '+5516999990001' and (public.a('A1')).phone_status = 'confirmado' and (public.a('A1')).phone_doc_key = '+5516999990001'
    and (public.a('C4')).sender_e164 = '+5516999990005' and (public.a('C5')).sender_e164 = '+5516999990006', 'telefone confirmado pelo identificador ou pelo mapa');
  perform public.t_assert((select bool_and(a.sender_e164 is null and a.phone_status = 'sem_telefone' and a.phone_doc_key = 'sem-telefone:2026-12') from public.sentinela_media_archive a
    where a.message_id in ('C1','C2','C3')), 'sem mapa, telefone divergente ou só o grupo: fica marcado sem telefone, nada inventado');
  perform public.t_assert((public.a('D1')).sender_is_team and not (public.a('A1')).sender_is_team, 'remetente da equipe sinalizado');
  perform public.t_assert((public.a('E1')).status = 'backup_unavailable' and (public.a('E1')).transcript_status = 'failed' and (public.a('E1')).transcript is null
    and (public.a('E2')).status = 'backup_unavailable' and (public.a('E3')).status = 'pending' and (public.a('E3')).transcript_status = 'pending',
    'cópia reprovada ou ausente fica sinalizada, sem transcrição vazia; com bytes no registro continua aguardando');

  perform public.t_assert(public.sentinela_audio_next(70000000, 5) is null, 'desligada não entrega áudio');
  insert into public.sentinela_archive_control(key, value) values ('audio_transcribe', '{"enabled": true}');
  j := public.sentinela_audio_next(70000000, 1);
  perform public.t_assert(jsonb_array_length(j->'targets') = 1 and j->'file'->>'drive_file_id' is not null and (j->'targets'->0->>'attempts')::int = 1
    and j->'targets'->0->>'expected_sha256' is not null and j->'targets'->0->>'seconds' = '12', 'piloto de 1: um arquivo, um áudio, tentativa contada');
  perform public.sentinela_audio_release(array[(j->'targets'->0->>'id')::uuid]);
  perform public.t_assert((select transcript_attempts = 0 and transcript_next_at > now() from public.sentinela_media_archive where id = (j->'targets'->0->>'id')::uuid),
    'tentativa devolvida quando a interrupção não é do áudio');
  update public.sentinela_media_archive set transcript_next_at = null where media_type = 'audio';
  n := 0;
  loop
    j := public.sentinela_audio_next(70000000, 10);
    exit when j is null;
    n := n + jsonb_array_length(j->'targets');
    perform public.t_assert(not public.a_ids(j) && array['E1','E2','E3','N1'], 'nunca entrega áudio sem cópia comprovada: ' || public.a_ids(j)::text);
    perform public.t_assert((select count(distinct p.drive_file_ids[1]) = 1 from jsonb_array_elements(j->'targets') t join public.sentinela_media_restore_proof p on p.message_row_id = (t->>'message_row_id')::uuid),
      'cada entrega é de um único arquivo de cópia');
  end loop;
  perform public.t_assert(n = 9, 'entrega cada áudio com cópia uma única vez: ' || n);
  perform public.t_assert(public.sentinela_audio_next(70000000, 10) is null and (select bool_and(transcript_next_at > now()) from public.sentinela_media_archive where transcript_attempts = 1),
    'em espera depois da tentativa: não é reentregue na rodada seguinte');

  -- A1 falha, A2 conclui, C1 sem fala
  update public.sentinela_media_archive set status = 'backup_verified', backup_file_id = 'arq1', transcript_status = 'failed', transcript_error = 'serviço indisponível', timeline_dirty = true where message_id = 'A1';
  update public.sentinela_media_archive set status = 'backup_verified', backup_file_id = 'arq1', transcript_status = 'done', transcript = 'texto sintético A2', transcript_next_at = null, phone_doc_dirty = true, timeline_dirty = true where message_id = 'A2';
  update public.sentinela_media_archive set status = 'backup_verified', transcript_status = 'no_speech', transcript_next_at = null, phone_doc_dirty = true where message_id = 'C1';
  update public.sentinela_media_archive set transcript_next_at = now() - interval '1 minute' where message_id in ('A1','A2');
  j := public.sentinela_audio_next(70000000, 10);
  perform public.t_assert(public.a_ids(j) = array['A1'] and (j->'targets'->0->>'attempts')::int = 2, 'falha volta depois da espera; concluído nunca volta: ' || public.a_ids(j)::text);
  update public.sentinela_media_archive set transcript_attempts = 5, transcript_next_at = now() - interval '1 minute' where message_id = 'A1';
  perform public.t_assert(public.sentinela_audio_next(70000000, 10) is null, 'limite de tentativas respeitado');
  perform public.sentinela_audio_release('{}'::uuid[], 'serviço de transcrição sem saldo');
  update public.sentinela_media_archive set transcript_attempts = 1 where message_id = 'A1';
  perform public.t_assert(public.sentinela_audio_next(70000000, 10) is null and (select value->>'paused_reason' is not null from public.sentinela_archive_control where key = 'audio_transcribe'), 'pausada não entrega');
  update public.sentinela_archive_control set value = '{"enabled": true}' where key = 'audio_transcribe';

  -- Docs por telefone
  perform public.t_assert((select array_agg(k order by k) from public.sentinela_audio_doc_keys(20) k) = array['+5516999990001','sem-telefone:2026-12'], 'Docs só para áudios com transcrição real');
  r := public.sentinela_audio_doc_rows('+5516999990001');
  perform public.t_assert(jsonb_array_length(r) = 1 and r->0->>'message_id' = 'A2' and r->0->>'lead_e164' is null and r->0->>'backup_file_id' = 'arq1', 'Doc lista só o transcrito, com a referência da cópia; sem lead enquanto a ficha não confirma');

  -- Ficha: registrado com falha, a transcrição chega depois na MESMA chave
  r := public.sentinela_timeline_candidates(50);
  perform public.t_assert((select count(*) = 1 and bool_and(c->>'message_id' = 'A1' and c->'media'->>'transcript_status' = 'failed' and c->'media'->>'transcript' is null) from jsonb_array_elements(r) c where c->>'media_type' = 'audio' and c->>'canonical_lead_id' = lead::text),
    'ficha: áudio com cópia validada vira candidato mesmo com a transcrição em falha');
  i := (public.a('A1')).message_row_id;
  insert into public.sentinela_timeline_log(message_row_id, lead_id, status, dedupe_hash) values (i, lead, 'logged', 'sentinela:g@g.us:A1:' || lead);
  insert into public.lead_activity_log(lead_id, event_type, dedupe_hash, entity_id, event_data) values (lead, 'sentinela_interacao_monitorada', 'sentinela:g@g.us:A1:' || lead, i::text,
    '{"titulo": "Sentinela – interação monitorada", "transcricao": null, "transcricao_situacao": "failed", "remetente": "Fulano A1"}');
  insert into public.lead_activity_log(lead_id, event_type, dedupe_hash, event_data) values (lead, 'outro_evento', 'x', '{"nota": "intocado"}');
  n := public.sentinela_timeline_refresh(100);
  perform public.t_assert(n = 1 and (select event_data->>'transcricao_situacao' = 'failed' from public.lead_activity_log where event_type = 'sentinela_interacao_monitorada'), 'ficha reflete a falha sem inventar texto');
  update public.sentinela_media_archive set transcript_status = 'done', transcript = 'texto sintético A1', phone_doc_file_id = 'doc-1', timeline_dirty = true, phone_doc_dirty = true where message_id = 'A1';
  n := public.sentinela_timeline_refresh(100);
  perform public.t_assert(n = 1 and (select count(*) = 1 and bool_and(event_data->>'transcricao' = 'texto sintético A1' and event_data->>'transcricao_situacao' = 'done'
      and event_data->>'drive_doc_link' = 'https://docs.google.com/document/d/doc-1/edit' and event_data->>'remetente' = 'Fulano A1')
    from public.lead_activity_log where event_type = 'sentinela_interacao_monitorada')
    and (select event_data = '{"nota": "intocado"}' from public.lead_activity_log where event_type = 'outro_evento') and (select count(*) = 2 from public.lead_activity_log),
    'falha → sucesso: a transcrição tardia atualiza o MESMO evento, sem duplicar e sem tocar em outros');
  perform public.t_assert(public.sentinela_timeline_refresh(100) = 0 and not (public.a('A1')).timeline_dirty and not (public.a('A2')).timeline_dirty, 'reexecução não altera nada; áudio sem lead não gera evento');
  r := public.sentinela_audio_doc_rows('+5516999990001');
  perform public.t_assert(jsonb_array_length(r) = 2 and (select bool_or(x->>'lead_e164' = '+5516999990001') and bool_or(x->>'lead_e164' is null) from jsonb_array_elements(r) x), 'telefone do lead só no áudio com ficha confirmada');

  -- remetente da equipe: interação não registrada, nada a atualizar
  update public.sentinela_media_archive set status = 'backup_verified', transcript_status = 'done', transcript = 'texto interno', timeline_dirty = true where message_id = 'D1';
  insert into public.sentinela_timeline_log(message_row_id, lead_id, status, reason) values ((public.a('D1')).message_row_id, '00000000-0000-0000-0000-0000000000a4', 'skipped', 'remetente_interno');
  perform public.t_assert(public.sentinela_timeline_refresh(100) = 0 and not (public.a('D1')).timeline_dirty and (select count(*) = 2 from public.lead_activity_log), 'remetente da equipe nunca vira evento do lead');

  -- identificação posterior do "sem telefone"
  update public.sentinela_media_archive set phone_doc_file_id = 'doc-sem', phone_doc_dirty = false where message_id = 'C1';
  insert into public.wa_lid_phone_map(lid_id, phone_digits) values ('999', '5516999990077');
  r := public.sentinela_audio_prepare(300);
  perform public.t_assert((r->>'reidentificados')::int = 1 and (public.a('C1')).sender_e164 = '+5516999990077' and (public.a('C1')).phone_doc_file_id is null and (public.a('C1')).phone_doc_dirty
    and (select value->>'sem-telefone:2026-12' = 'doc-sem' from public.sentinela_archive_control where key = 'audio_docs_stale'), 'identificado depois: muda de Doc e o antigo fica marcado para reescrita');
  r := public.sentinela_audio_report();
  perform public.t_assert((r->>'na_fila')::int = 12 and (r->>'copia_indisponivel')::int = 2 and (r->>'transcricao_completa')::int = 3 and (r->>'sem_fala')::int = 1 and (r->>'sem_telefone')::int = 2
    and (r->>'ficha_vinculada')::int = 1, 'contadores: ' || r::text);
  -- ===== ficha: só o evento exato, identidade reconferida, nada dado como feito sem alteração real =====
  -- outra captura da MESMA mensagem é a dona do evento: atualiza esse único evento
  i := public.a_msg('F1', '5516999990001', '111@lid', lead, file => 'arq1');
  insert into public.sentinela_group_messages(created_at, message_ts, instance_name, group_jid, group_name, message_id, media_type, lead_id, sender_phone, sender_jid, sender_name, raw_payload, processed)
  values ('2026-12-10 12:00+00', '2026-12-10 12:00+00', 'fixture2', 'g@g.us', 'Grupo fixture', 'F1', 'audio', lead, '5516999990001', '111@lid', 'Fulano F1', '{}', true) returning id into o;
  insert into public.sentinela_timeline_log(message_row_id, lead_id, status, reason, dedupe_hash) values (o, lead, 'logged', null, 'sentinela:g@g.us:F1:' || lead), (i, lead, 'skipped', 'captura_duplicada', 'sentinela:g@g.us:F1:' || lead);
  insert into public.lead_activity_log(lead_id, event_type, dedupe_hash, entity_id, event_data) values (lead, ev, 'sentinela:g@g.us:F1:' || lead, o::text, '{"transcricao_situacao": "pending"}');
  update public.sentinela_media_archive set status = 'backup_verified', transcript_status = 'done', transcript = 'texto F1', phone_doc_file_id = 'doc-1', timeline_dirty = true where message_id = 'F1';
  n := public.sentinela_timeline_refresh(100);
  perform public.t_assert(n = 1 and not (public.a('F1')).timeline_dirty and (public.a('F1')).timeline_note is null
    and (select count(*) = 1 and bool_and(event_data->>'transcricao' = 'texto F1' and entity_id = o::text) from public.lead_activity_log where dedupe_hash = 'sentinela:g@g.us:F1:' || lead),
    'captura duplicada: atualiza o único evento da mensagem, sem criar outro');

  -- mesma chave, mas o evento é de OUTRA mensagem: não é tocado e a marca continua
  i := public.a_msg('G1', '5516999990001', '111@lid', lead);
  o := public.a_msg('G9', '5516999990001', '111@lid', lead);
  insert into public.sentinela_timeline_log(message_row_id, lead_id, status, dedupe_hash) values (i, lead, 'logged', 'sentinela:g@g.us:G1:' || lead);
  insert into public.lead_activity_log(lead_id, event_type, dedupe_hash, entity_id, event_data) values (lead, ev, 'sentinela:g@g.us:G1:' || lead, o::text, '{"transcricao": "original"}');
  update public.sentinela_media_archive set status = 'backup_verified', transcript_status = 'done', transcript = 'texto G1', timeline_dirty = true where message_id = 'G1';
  n := public.sentinela_timeline_refresh(100);
  perform public.t_assert(n = 0 and (public.a('G1')).timeline_dirty and (public.a('G1')).timeline_note = 'evento_de_outra_mensagem'
    and (select event_data = '{"transcricao": "original"}' from public.lead_activity_log where dedupe_hash = 'sentinela:g@g.us:G1:' || lead), 'evento de outra mensagem nunca é alterado');

  -- falha ou vazio nunca apagam a transcrição já gravada
  update public.sentinela_media_archive set transcript_status = 'failed', transcript = null, timeline_dirty = true where message_id = 'A1';
  n := public.sentinela_timeline_refresh(100);
  perform public.t_assert((select event_data->>'transcricao' = 'texto sintético A1' and event_data->>'transcricao_situacao' = 'done' from public.lead_activity_log where dedupe_hash = 'sentinela:g@g.us:A1:' || lead),
    'falha posterior não sobrescreve a transcrição da ficha');

  -- marcado como registrado, mas a inserção foi descartada (evento não existe): nada é dado como feito
  i := public.a_msg('H1', '5516999990001', '111@lid', lead);
  insert into public.sentinela_timeline_log(message_row_id, lead_id, status, dedupe_hash, attempts) values (i, lead, 'logged', 'sentinela:g@g.us:H1:' || lead, 2);
  update public.sentinela_media_archive set status = 'backup_verified', transcript_status = 'done', transcript = 'texto H1', timeline_dirty = true where message_id = 'H1';
  n := public.sentinela_timeline_refresh(100);
  perform public.t_assert((public.a('H1')).timeline_dirty and (public.a('H1')).timeline_note = 'evento_ausente'
    and (select status = 'error' and attempts = 0 from public.sentinela_timeline_log where message_row_id = i)
    and not exists (select 1 from public.lead_activity_log where dedupe_hash = 'sentinela:g@g.us:H1:' || lead), 'evento ausente: marca mantida e registro volta para a fila, sem criar nada aqui');

  -- remetente que passou a ser da equipe: o evento existente não recebe nada
  insert into public.lia_attendances(id, telefone_normalized) values (l2, '+5516977770008'), (l3, '+5516966660009');
  i := public.a_msg('I1', '5516977770008', '5516977770008@s.whatsapp.net', l2);
  insert into public.sentinela_timeline_log(message_row_id, lead_id, status, dedupe_hash) values (i, l2, 'logged', 'sentinela:g@g.us:I1:' || l2);
  insert into public.lead_activity_log(lead_id, event_type, dedupe_hash, entity_id, event_data) values (l2, ev, 'sentinela:g@g.us:I1:' || l2, i::text, '{"transcricao": null}');
  update public.sentinela_media_archive set status = 'backup_verified', transcript_status = 'done', transcript = 'texto I1', timeline_dirty = true where message_id = 'I1';
  insert into public.team_members(whatsapp_number, ativo) values ('5516977770008', true);
  n := public.sentinela_timeline_refresh(100);
  perform public.t_assert((public.a('I1')).timeline_dirty and (public.a('I1')).timeline_note = 'remetente_interno'
    and (select event_data = '{"transcricao": null}' from public.lead_activity_log where dedupe_hash = 'sentinela:g@g.us:I1:' || l2), 'remetente da equipe: evento não é atualizado');

  -- telefone que passou a pertencer a dois cadastros: identidade deixou de ser confiável
  i := public.a_msg('K1', '5516999990001', '111@lid', lead);
  insert into public.sentinela_timeline_log(message_row_id, lead_id, status, dedupe_hash) values (i, lead, 'logged', 'sentinela:g@g.us:K1:' || lead);
  insert into public.lead_activity_log(lead_id, event_type, dedupe_hash, entity_id, event_data) values (lead, ev, 'sentinela:g@g.us:K1:' || lead, i::text, '{"transcricao": null}');
  update public.sentinela_media_archive set status = 'backup_verified', transcript_status = 'done', transcript = 'texto K1', timeline_dirty = true where message_id = 'K1';
  insert into public.lia_attendances(id, telefone_normalized) values ('00000000-0000-0000-0000-0000000000c9', '+5516999990001');
  n := public.sentinela_timeline_refresh(100);
  perform public.t_assert((public.a('K1')).timeline_dirty and (public.a('K1')).timeline_note = 'telefone_compartilhado'
    and (select event_data = '{"transcricao": null}' from public.lead_activity_log where dedupe_hash = 'sentinela:g@g.us:K1:' || lead), 'telefone compartilhado: evento não é atualizado');
  delete from public.lia_attendances where id = '00000000-0000-0000-0000-0000000000c9';
  n := public.sentinela_timeline_refresh(100);
  perform public.t_assert(n >= 1 and not (public.a('K1')).timeline_dirty and (select event_data->>'transcricao' = 'texto K1' from public.lead_activity_log where dedupe_hash = 'sentinela:g@g.us:K1:' || lead),
    'identidade volta a ser única: a mesma linha é atualizada na rodada seguinte');

  -- cadastro unido a outro depois do registro: nenhum evento novo, nenhum evento alterado
  i := public.a_msg('J1', '5516966660009', '5516966660009@s.whatsapp.net', l3);
  insert into public.sentinela_timeline_log(message_row_id, lead_id, status, dedupe_hash) values (i, l3, 'logged', 'sentinela:g@g.us:J1:' || l3);
  insert into public.lead_activity_log(lead_id, event_type, dedupe_hash, entity_id, event_data) values (l3, ev, 'sentinela:g@g.us:J1:' || l3, i::text, '{"transcricao": null}');
  update public.sentinela_media_archive set status = 'backup_verified', transcript_status = 'done', transcript = 'texto J1', timeline_dirty = true where message_id = 'J1';
  update public.lia_attendances set merged_into = lead where id = l3;
  n := (select count(*) from public.lead_activity_log);
  perform public.sentinela_timeline_refresh(100);
  perform public.t_assert((public.a('J1')).timeline_dirty and (public.a('J1')).timeline_note = 'lead_canonico_mudou' and (select count(*) = n from public.lead_activity_log)
    and (select status = 'logged' from public.sentinela_timeline_log where message_row_id = i)
    and (select event_data = '{"transcricao": null}' from public.lead_activity_log where dedupe_hash = 'sentinela:g@g.us:J1:' || l3), 'cadastro unido depois: nada é criado nem alterado');

  -- reexecução: nenhuma linha nova, nenhuma duplicata por chave
  n := (select count(*) from public.lead_activity_log);
  perform public.sentinela_timeline_refresh(100); perform public.sentinela_timeline_refresh(100);
  perform public.t_assert((select count(*) = n from public.lead_activity_log)
    and not exists (select 1 from public.lead_activity_log group by lead_id, event_type, dedupe_hash having count(*) > 1), 'reexecuções não criam nem duplicam eventos');
  r := public.sentinela_audio_report();
  perform public.t_assert((r->>'ficha_recusada')::int >= 3 and (r->>'ficha_atualizada')::int >= 3, 'contadores da ficha: ' || (r - 'controle')::text);
end $$;
