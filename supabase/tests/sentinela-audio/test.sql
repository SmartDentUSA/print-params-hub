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
  perform public.t_assert((select count(*) = 1 and bool_and(c->>'message_id' = 'A1' and c->'media'->>'transcript_status' = 'failed' and c->'media'->>'transcript' is null) from jsonb_array_elements(r) c where c->>'media_type' = 'audio' and c->>'lead_id' = lead::text)
      and (select count(*) = 1 and bool_and(c->>'strong_lead' = lead::text) from jsonb_array_elements(r) c where c->>'message_id' = 'A2'),
    'ficha: áudio com cópia validada vira candidato mesmo com a transcrição em falha; o áudio sem lead do mesmo número completo entra só com a prova');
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
  perform public.t_assert(public.sentinela_timeline_refresh(100) = 0 and not (public.a('A1')).timeline_dirty and (public.a('A2')).timeline_note = 'aguardando_registro' and (select count(*) = 2 from public.lead_activity_log), 'reexecução não altera nada; a atualização da ficha nunca cria evento');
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

  -- ===== vínculo por número COMPLETO de um único cadastro (nunca por variação do nono dígito) =====
  declare r1 uuid := '00000000-0000-0000-0000-0000000000d1'; x1 uuid := '00000000-0000-0000-0000-0000000000d2'; x2 uuid := '00000000-0000-0000-0000-0000000000d3';
    v1 uuid := '00000000-0000-0000-0000-0000000000d4'; t1 uuid := '00000000-0000-0000-0000-0000000000d5'; w1 uuid := '00000000-0000-0000-0000-0000000000d6';
    y1 uuid := '00000000-0000-0000-0000-0000000000d7'; y2 uuid := '00000000-0000-0000-0000-0000000000d8'; mine text[] := array['R1','R2','O1','X1','V1','T1','W1','Y1','M1','S1','FM','D2'];
    got text[]; ro uuid; oo uuid; before int;
  begin
    insert into public.lia_attendances(id, telefone_normalized, telefone_raw, wa_phone, is_test, whatsapp_lid) values
      (r1, '+5516991112222', '+55 (16) 9111-2222', null, false, null),   -- cadastro gravou o nono dígito; o informado é igual ao do WhatsApp
      (x1, '+5516981113333', '55 16 8111-3333', null, false, null), (x2, '+5516981113333', null, null, false, null),   -- dois cadastros para o mesmo número
      (v1, '+5516971114444', null, null, false, null),                   -- só a variação com nono dígito
      (t1, '+5516961115555', '551661115555', null, true, null),          -- cadastro de teste
      (w1, null, null, '551651116666', false, null),                     -- só o número do WhatsApp
      (y1, '+5516941117777', '551641117777', null, false, null), (y2, null, null, null, false, '777');  -- identificador do WhatsApp é de outro cadastro
    insert into public.wa_lid_phone_map(lid_id, phone_digits) values ('777', '551641117777');
    ro := public.a_msg('R1', '551691112222', '551691112222@s.whatsapp.net', r1);
    perform public.a_msg('R2', '551691112222', '551691112222@s.whatsapp.net', r1);
    oo := public.a_msg('O1', '551691112222', '551691112222@s.whatsapp.net');
    perform public.a_msg('X1', '551681113333', '551681113333@s.whatsapp.net', x1);
    perform public.a_msg('V1', '551671114444', '551671114444@s.whatsapp.net', v1);
    perform public.a_msg('T1', '551661115555', '551661115555@s.whatsapp.net', t1);
    perform public.a_msg('W1', '551651116666', '551651116666@s.whatsapp.net');
    perform public.a_msg('Y1', null, '777@lid');
    perform public.a_msg('M1', '551691112222', '551691112222@s.whatsapp.net', v1);            -- a mensagem aponta outro lead
    perform public.a_msg('S1', '5516977770008', '5516977770008@s.whatsapp.net', l2);          -- remetente da equipe
    perform public.a_msg('FM', '551691112222', '551691112222@s.whatsapp.net');                -- enviada pela própria conta
    perform public.a_msg('D2', '551691112222', '551691112222@s.whatsapp.net', r1);            -- outra captura já tratada
    update public.sentinela_group_messages set from_me = true where message_id = 'FM';
    perform public.sentinela_audio_prepare(300);
    update public.sentinela_media_archive set status = 'backup_verified', transcript_status = 'done', transcript = 'texto ' || message_id, phone_doc_dirty = false where message_id = any(mine);
    insert into public.sentinela_timeline_log(message_row_id, lead_id, status, reason)
    select m.id, m.lead_id, 'skipped', case m.message_id when 'D2' then 'captura_duplicada' when 'S1' then 'remetente_interno' else 'vinculo_nao_confirmado' end
      from public.sentinela_group_messages m where m.message_id in ('R1','X1','V1','T1','M1','S1','D2');
    perform public.t_assert((select array_agg(m.message_id || ':' || e.verdict order by m.message_id) from public.sentinela_group_messages m cross join lateral sentinela_archive.audio_lead_evidence(m.id) e where m.message_id = any(mine))
      = array['D2:comprovado','FM:direcao_nao_comprovada','M1:lead_da_mensagem_diverge','O1:comprovado','R1:comprovado','R2:comprovado','S1:remetente_interno','T1:lead_teste','V1:so_variante','W1:comprovado','X1:telefone_compartilhado','Y1:identificador_de_outro_cadastro'],
      'prova de identidade: só número completo de um único cadastro, fora da equipe, não teste, sem conflito');
    r := public.sentinela_timeline_candidates(300);
    got := (select array_agg(c->>'message_id' order by c->>'message_id') from jsonb_array_elements(r) c where c->>'message_id' = any(mine));
    perform public.t_assert(got = array['O1','R1','R2','W1'], 'candidatos novos: só os comprovados (antes não registrado, sem lead, ou ainda sem registro): ' || got::text);
    perform public.t_assert((select bool_and(c->>'strong_lead' = c->>'canonical_lead_id' and (c->>'strong_lead')::uuid = case when c->>'message_id' = 'W1' then w1 else r1 end)
        from jsonb_array_elements(r) c where c->>'message_id' = any(mine)) and (select count(*) = count(distinct c->>'id') from jsonb_array_elements(r) c), 'cada candidato traz o lead comprovado, uma vez só');
    perform public.t_assert(not exists (select 1 from public.lia_attendances where id not in (lead, l2, l3, r1, x1, x2, v1, t1, w1, y1, y2, '00000000-0000-0000-0000-0000000000a4'))
      and (select lead_id is null from public.sentinela_group_messages where id = oo), 'nenhum lead criado e a mensagem original segue sem alteração');
    -- a rotina registra R1 (antes não registrado) e O1 (sem lead na mensagem)
    update public.sentinela_timeline_log set status = 'logged', reason = null, lead_id = r1, dedupe_hash = 'sentinela:g@g.us:R1:' || r1 where message_row_id = ro;
    insert into public.sentinela_timeline_log(message_row_id, lead_id, status, dedupe_hash) values (oo, r1, 'logged', 'sentinela:g@g.us:O1:' || r1);
    insert into public.lead_activity_log(lead_id, event_type, dedupe_hash, entity_id, event_data) values
      (r1, ev, 'sentinela:g@g.us:R1:' || r1, ro::text, '{"transcricao": null}'), (r1, ev, 'sentinela:g@g.us:O1:' || r1, oo::text, '{"transcricao": null}');
    update public.sentinela_media_archive set timeline_dirty = true, phone_doc_file_id = 'doc-r' where message_id in ('R1','O1');
    before := (select count(*) from public.lead_activity_log);
    perform public.sentinela_timeline_refresh(100);
    perform public.t_assert((select count(*) = 2 and bool_and(event_data->>'transcricao' = 'texto ' || split_part(dedupe_hash, ':', 3) and event_data->>'drive_doc_link' like '%doc-r%') from public.lead_activity_log where lead_id = r1)
      and not (public.a('R1')).timeline_dirty and not (public.a('O1')).timeline_dirty and (select count(*) = before from public.lead_activity_log),
      'registro comprovado: a transcrição entra no evento exato, inclusive da mensagem sem lead, sem evento novo');
    r := public.sentinela_timeline_candidates(300);
    perform public.t_assert((select array_agg(c->>'message_id' order by c->>'message_id') from jsonb_array_elements(r) c where c->>'message_id' = any(mine)) = array['R2','W1'], 'registrados não voltam como candidatos');
    r := public.sentinela_audio_doc_rows('+551691112222');
    perform public.t_assert((select count(*) filter (where x->>'lead_e164' = '+5516991112222') = 2 and count(*) filter (where x->>'lead_e164' is null) >= 3 from jsonb_array_elements(r) x), 'Doc mostra o telefone do cadastro só nos áudios registrados na ficha');
    -- aparece um segundo cadastro com o mesmo número: a prova cai e nada mais é escrito nos eventos
    insert into public.lia_attendances(id, telefone_raw) values ('00000000-0000-0000-0000-0000000000d9', '551691112222');
    update public.sentinela_media_archive set timeline_dirty = true, transcript = 'outro texto' where message_id in ('R1','O1');
    perform public.sentinela_timeline_refresh(100);
    perform public.t_assert((select bool_and(event_data->>'transcricao' like 'texto %') from public.lead_activity_log where lead_id = r1)
      and (public.a('R1')).timeline_note = 'vinculo_nao_confirmado' and (public.a('O1')).timeline_note = 'sem_lead'
      and not exists (select 1 from jsonb_array_elements(public.sentinela_timeline_candidates(300)) c where c->>'message_id' = any(mine) and c->>'message_id' <> 'W1' and (c->>'strong_lead' is not null or c->>'message_id' <> 'R2')), 'número que passou a ter dois cadastros: nenhum evento alterado, nenhum candidato com prova');
    delete from public.lia_attendances where id = '00000000-0000-0000-0000-0000000000d9';
    r := public.sentinela_audio_identity_report();
    perform public.t_assert((r->>'eventos_duplicados')::int = 0 and (r->>'equipe_com_evento')::int = 1 and (r->>'comprovados_sem_registro')::int >= 2, 'relatório de identidade: ' || (r - 'por_situacao')::text);
    r := public.sentinela_audio_index_rows();
    perform public.t_assert(jsonb_array_length(r) >= 1 and (select bool_and(x->>'doc' is not null and x->>'month' ~ '^\d{4}-\d{2}$') from jsonb_array_elements(r) x), 'índice: só documentos gravados, por mês e telefone');
  end;

  -- reexecução: nenhuma linha nova, nenhuma duplicata por chave
  n := (select count(*) from public.lead_activity_log);
  perform public.sentinela_timeline_refresh(100); perform public.sentinela_timeline_refresh(100);
  perform public.t_assert((select count(*) = n from public.lead_activity_log)
    and not exists (select 1 from public.lead_activity_log group by lead_id, event_type, dedupe_hash having count(*) > 1), 'reexecuções não criam nem duplicam eventos');
  r := public.sentinela_audio_report();
  perform public.t_assert((r->>'ficha_recusada')::int >= 3 and (r->>'ficha_atualizada')::int >= 3, 'contadores da ficha: ' || (r - 'controle')::text);
end $$;
