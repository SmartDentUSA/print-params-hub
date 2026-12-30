-- Sentinela (áudios): ficha atualizada só no evento exato e com identidade reconferida, registro de causa para o áudio sem bytes,
-- lotes maiores por arquivo de cópia e rodadas extras só de áudio pela mesma rotina (um único executor por vez).
alter table public.sentinela_media_archive
  add column if not exists timeline_note text,
  add column if not exists timeline_checked_at timestamptz,
  add column if not exists recovery_note text,
  add column if not exists recovery_checked_at timestamptz,
  add column if not exists recovery_attempts integer not null default 0;

-- Identidade do remetente reconferida com os dados de AGORA (mesma regra do registro inicial). Devolve o motivo da recusa ou null.
create or replace function sentinela_archive.timeline_identity(p_row uuid, p_lead uuid) returns text
language sql stable set search_path to '' as $$
  select case
    when m.id is null then 'mensagem_ausente'
    when l.id is null then 'lead_nao_canonico'
    when public.sentinela_canonical_lead(m.lead_id) is distinct from p_lead then 'lead_canonico_mudou'
    when sentinela_archive.phone_is_team(m.sender_phone) or sentinela_archive.phone_is_team(l.telefone_normalized) then 'remetente_interno'
    when m.sender_phone is not null then
      case when (select count(*) from (select 1 from public.lia_attendances x where x.merged_into is null
                   and x.telefone_normalized = '+' || case when m.sender_phone like '55%' then m.sender_phone else '55' || m.sender_phone end limit 3) q) > 1 then 'telefone_compartilhado'
           when not exists (select 1 from public.lia_attendances x where x.merged_into is null and x.id = p_lead
                   and x.telefone_normalized = '+' || case when m.sender_phone like '55%' then m.sender_phone else '55' || m.sender_phone end) then 'vinculo_nao_confirmado' end
    when m.sender_jid ilike '%@lid' and (select count(*) = 1 and bool_and(x.id = p_lead) from public.lia_attendances x
                   where x.merged_into is null and x.whatsapp_lid = regexp_replace(split_part(m.sender_jid, '@', 1), '\D', '', 'g')) then null
    else 'identidade_nao_comprovada' end
  from (select p_row as id) k
  left join public.sentinela_group_messages m on m.id = k.id
  left join public.lia_attendances l on l.id = p_lead and l.merged_into is null
$$;

-- Transcrição ou Doc que chegam depois: atualiza o evento EXATO da ficha (mesmo lead canônico, mesma chave e a mensagem dona do evento),
-- com a identidade reconferida. Só baixa a marca quando a atualização realmente alterou uma linha ou quando não há ficha a atualizar,
-- com o motivo anotado. Falha ou vazio nunca substituem uma transcrição já gravada.
create or replace function public.sentinela_timeline_refresh(p_limit integer default 100) returns integer
language plpgsql security definer set search_path to '' as $$
declare n integer := 0; r record; ev record; tl record; lead uuid; hash text; why text; done boolean; patch jsonb; cnt integer; own uuid;
  good constant text[] := array['done','low_confidence','no_speech'];
begin
  for r in
    select a.id, a.message_row_id, a.media_type, a.transcript, a.transcript_status, a.status, coalesce(a.phone_doc_file_id, a.doc_file_id) as doc,
           m.id as msg_id, m.group_jid, m.message_id, m.lead_id as msg_lead
      from public.sentinela_media_archive a left join public.sentinela_group_messages m on m.id = a.message_row_id
     where a.timeline_dirty order by a.timeline_checked_at nulls first, a.updated_at limit least(greatest(p_limit, 1), 500) for update of a skip locked
  loop
    why := null; done := false;
    select t.status, t.reason, t.lead_id into tl from public.sentinela_timeline_log t where t.message_row_id = r.message_row_id;
    if r.msg_id is null or r.msg_lead is null then
      why := 'sem_lead'; done := true;                                   -- mensagem sem lead: não existe ficha a atualizar
    else
      lead := public.sentinela_canonical_lead(r.msg_lead);
      if lead is null then why := 'lead_inexistente';
      else
        hash := 'sentinela:' || coalesce(r.group_jid, 'direto') || ':' || r.message_id || ':' || lead;
        select l.id, l.entity_id, l.event_data into ev from public.lead_activity_log l
         where l.lead_id = lead and l.event_type = 'sentinela_interacao_monitorada' and l.dedupe_hash = hash for update;
        if not found then
          if tl.status = 'skipped' and coalesce(tl.reason, '') <> 'captura_duplicada' then
            why := 'nao_registrado:' || coalesce(tl.reason, 'sem_motivo'); done := true;   -- interação que não entra na ficha (motivo verificado no registro)
          elsif tl.status = 'logged' and tl.lead_id = lead then
            -- marcado como registrado, mas o evento não existe: volta para a fila de registro; nada é dado como feito
            update public.sentinela_timeline_log set status = 'error', attempts = 0, reason = 'evento ausente na ficha' where message_row_id = r.message_row_id;
            why := 'evento_ausente';
          elsif tl.status is not null and tl.lead_id is distinct from lead then why := 'lead_canonico_mudou';
          else why := 'aguardando_registro';
          end if;
        else
          own := case when ev.entity_id ~ '^[0-9a-fA-F-]{36}$' then ev.entity_id::uuid end;
          if own is null then why := 'evento_sem_mensagem';
          elsif own <> r.message_row_id and not exists (select 1 from public.sentinela_group_messages g
                  where g.id = own and g.message_id = r.message_id and g.group_jid is not distinct from r.group_jid and g.media_type = r.media_type) then
            why := 'evento_de_outra_mensagem';
          elsif not exists (select 1 from public.sentinela_timeline_log t where t.message_row_id = own and t.status = 'logged' and t.lead_id = lead) then
            why := 'registro_divergente';
          else
            why := sentinela_archive.timeline_identity(own, lead);
          end if;
          if why is null then
            patch := '{}'::jsonb;
            if r.media_type = 'audio' then
              if r.transcript_status = any(good) then
                patch := patch || jsonb_build_object('transcricao_situacao', r.transcript_status);
                if nullif(btrim(coalesce(r.transcript, '')), '') is not null then patch := patch || jsonb_build_object('transcricao', r.transcript); end if;
              elsif not (coalesce(ev.event_data->>'transcricao_situacao', '') = any(good)) then
                patch := patch || jsonb_build_object('transcricao_situacao', r.transcript_status);
              end if;
            end if;
            if r.status in ('stored','backup_verified') or coalesce(ev.event_data->>'midia_situacao', '') not in ('stored','backup_verified') then
              patch := patch || jsonb_build_object('midia_situacao', r.status);
            end if;
            if r.doc is not null then patch := patch || jsonb_build_object('drive_doc_link', 'https://docs.google.com/document/d/' || r.doc || '/edit'); end if;
            update public.lead_activity_log l set event_data = l.event_data || patch
             where l.id = ev.id and l.lead_id = lead and l.event_type = 'sentinela_interacao_monitorada' and l.dedupe_hash = hash and l.entity_id = own::text;
            get diagnostics cnt = row_count;
            if cnt = 1 then done := true; n := n + 1; else why := 'evento_nao_atualizado'; end if;
          end if;
        end if;
      end if;
    end if;
    update public.sentinela_media_archive set timeline_dirty = not done, timeline_note = why, timeline_checked_at = now() where id = r.id;
  end loop;
  return n;
end $$;

-- Itens de um Doc. O telefone do lead só entra quando o evento da ficha existe e pertence a esta mensagem (ou a outra captura dela).
create or replace function public.sentinela_audio_doc_rows(p_key text) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'stable_key', a.stable_key, 'message_id', a.message_id, 'message_at', a.message_at, 'group_name', a.group_name, 'group_jid', a.group_jid,
      'instance_name', a.instance_name, 'sender_name', a.sender_name, 'sender_e164', a.sender_e164, 'sender_is_team', a.sender_is_team, 'status', a.status,
      'transcript', a.transcript, 'transcript_status', a.transcript_status, 'duration_seconds', a.duration_seconds, 'size_bytes', a.size_bytes, 'sha256', a.sha256_original,
      'backup_file_id', a.backup_file_id, 'drive_file_id', a.drive_file_id, 'phone_doc_file_id', a.phone_doc_file_id,
      'lead_e164', (select l.telefone_normalized from public.sentinela_group_messages m
                      join public.lia_attendances l on l.id = public.sentinela_canonical_lead(m.lead_id) and l.merged_into is null
                     where m.id = a.message_row_id and exists (
                       select 1 from public.lead_activity_log e join public.sentinela_timeline_log t on t.message_row_id::text = e.entity_id and t.status = 'logged' and t.lead_id = l.id
                        where e.lead_id = l.id and e.event_type = 'sentinela_interacao_monitorada'
                          and e.dedupe_hash = 'sentinela:' || coalesce(m.group_jid, 'direto') || ':' || m.message_id || ':' || l.id))
    ) order by a.message_at), '[]'::jsonb)
    from public.sentinela_media_archive a
   where a.media_type = 'audio' and a.phone_doc_key = p_key and a.status in ('stored','backup_verified') and a.transcript_status in ('done','low_confidence','no_speech')
$$;

-- Próximo arquivo de cópia: entrega até 25 áudios do MESMO arquivo, para ler cada cópia uma única vez.
create or replace function public.sentinela_audio_next(p_max_bytes bigint, p_limit integer) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare cut timestamptz := sentinela_archive.media_cutoff(); ctl jsonb; fid text; f public.sentinela_backup_proof; targets jsonb;
begin
  select value into ctl from public.sentinela_archive_control where key = 'audio_transcribe';
  if coalesce(ctl->>'enabled', 'false') <> 'true' or ctl->>'paused_reason' is not null then return null; end if;
  select p.drive_file_ids[1] into fid
    from public.sentinela_media_archive a
    join public.sentinela_media_restore_proof p on p.message_row_id = a.message_row_id and p.ok and p.source_kind = 'jsonl' and cardinality(p.drive_file_ids) = 1
    join public.sentinela_backup_proof b on b.drive_file_id = p.drive_file_ids[1] and b.ok and b.kind = 'jsonl' and coalesce(b.bytes, 0) <= p_max_bytes
   where a.media_type = 'audio' and a.status in ('pending','backup_verified','backup_unavailable') and a.next_attempt_at is null and a.message_at < cut
     and a.transcript_status in ('pending','failed') and a.transcript_attempts < 5 and (a.transcript_next_at is null or a.transcript_next_at <= now())
   order by a.transcript_attempts, a.message_at desc limit 1;
  if fid is null then return null; end if;
  select * into f from public.sentinela_backup_proof where drive_file_id = fid;
  with pick as (
    select a.id from public.sentinela_media_archive a
      join public.sentinela_media_restore_proof p on p.message_row_id = a.message_row_id and p.ok and p.source_kind = 'jsonl' and p.drive_file_ids = array[fid]
     where a.media_type = 'audio' and a.status in ('pending','backup_verified','backup_unavailable') and a.next_attempt_at is null and a.message_at < cut
       and a.transcript_status in ('pending','failed') and a.transcript_attempts < 5 and (a.transcript_next_at is null or a.transcript_next_at <= now())
     order by a.transcript_attempts, a.message_at desc limit least(greatest(p_limit, 1), 25) for update of a skip locked),
  u as (update public.sentinela_media_archive a
           set transcript_attempts = a.transcript_attempts + 1,
               transcript_next_at = now() + (array['10 minutes','1 hour','6 hours','24 hours','24 hours']::interval[])[least(a.transcript_attempts + 1, 5)], updated_at = now()
          from pick where a.id = pick.id returning a.id, a.message_row_id, a.message_id, a.transcript_attempts)
  select jsonb_agg(jsonb_build_object('id', u.id, 'message_row_id', u.message_row_id, 'message_id', u.message_id, 'attempts', u.transcript_attempts,
           'expected_sha256', p.media_sha256, 'seconds', m.raw_payload->'message'->'audioMessage'->>'seconds', 'mimetype', m.raw_payload->'message'->'audioMessage'->>'mimetype'))
    into targets
    from u join public.sentinela_media_restore_proof p on p.message_row_id = u.message_row_id join public.sentinela_group_messages m on m.id = u.message_row_id;
  if targets is null then return null; end if;
  return jsonb_build_object('targets', targets, 'file', jsonb_build_object('drive_file_id', f.drive_file_id, 'expected_sha256', f.expected_sha256, 'bytes', f.bytes, 'row_ids', to_jsonb(f.row_ids)));
end $$;

-- Rodada extra só de áudios, pela mesma função e com a mesma trava: nunca há dois executores ao mesmo tempo.
-- Só chama quando está ligada (audio_transcribe.extra_runs), sem pausa, sem rodada em andamento e com trabalho pronto.
create or replace function sentinela_archive.dispatch_audio() returns jsonb
language plpgsql set search_path to '' as $$
declare ctl jsonb; k text; rid bigint;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(30044) then return null; end if;
  select value into ctl from public.sentinela_archive_control where key = 'media_archive';
  if coalesce(ctl->>'enabled', 'false') <> 'true' then return pg_catalog.jsonb_build_object('skipped', 'disabled'); end if;
  select value into ctl from public.sentinela_archive_control where key = 'audio_transcribe';
  if coalesce(ctl->>'enabled', 'false') <> 'true' or coalesce(ctl->>'extra_runs', 'false') <> 'true' or ctl->>'paused_reason' is not null then
    return pg_catalog.jsonb_build_object('skipped', 'off');
  end if;
  if exists (select 1 from public.sentinela_archive_control where key = 'worker_lock' and coalesce((value->>'until')::timestamptz, 'epoch'::timestamptz) > now()) then
    return pg_catalog.jsonb_build_object('skipped', 'em_andamento');
  end if;
  if not exists (select 1 from public.sentinela_media_archive a
                  where a.media_type = 'audio' and a.transcript_status in ('pending','failed') and a.transcript_attempts < 5
                    and a.status in ('pending','backup_verified') and a.next_attempt_at is null and (a.transcript_next_at is null or a.transcript_next_at <= now()))
     and not exists (select 1 from public.sentinela_media_archive a
                  where a.media_type = 'audio' and a.phone_doc_dirty and a.status in ('stored','backup_verified') and a.transcript_status in ('done','low_confidence','no_speech')) then
    return pg_catalog.jsonb_build_object('skipped', 'sem_trabalho');
  end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'sentinela_drive_archive_worker_key';
  if k is null then return pg_catalog.jsonb_build_object('skipped', 'no_key'); end if;
  select net.http_post(
    url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/sentinela-media-archive',
    headers := pg_catalog.jsonb_build_object('Content-Type', 'application/json', 'x-sentinela-archive-key', k),
    body := '{"only":"audio"}'::jsonb, timeout_milliseconds := 140000) into rid;
  return pg_catalog.jsonb_build_object('request', rid);
end $$;

create or replace function public.sentinela_audio_report() returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'audios_captados', (select count(*) from public.sentinela_group_messages where media_type = 'audio'),
    'na_fila', count(*),
    'copia_validada', count(*) filter (where a.status = 'backup_verified'),
    'guardado_em_pasta_nova', count(*) filter (where a.status = 'stored'),
    'copia_indisponivel', count(*) filter (where a.status = 'backup_unavailable'),
    'aguardando', count(*) filter (where a.status in ('pending','processing','failed')),
    'transcricao_completa', count(*) filter (where a.transcript_status = 'done'),
    'transcricao_baixa_confianca', count(*) filter (where a.transcript_status = 'low_confidence'),
    'sem_fala', count(*) filter (where a.transcript_status = 'no_speech'),
    'transcricao_falha', count(*) filter (where a.transcript_status = 'failed'),
    'transcricao_falha_definitiva', count(*) filter (where a.transcript_status = 'failed' and (a.transcript_attempts >= 5 or a.status = 'backup_unavailable')),
    'transcricao_pendente', count(*) filter (where a.transcript_status = 'pending'),
    'transcricao_reaproveitada', count(*) filter (where a.transcript_reused_from is not null),
    'segundos_enviados_ao_servico', coalesce(sum(a.duration_seconds) filter (where a.transcript_model is not null), 0),
    'telefone_confirmado', count(*) filter (where a.phone_status = 'confirmado'),
    'sem_telefone', count(*) filter (where a.phone_status = 'sem_telefone'),
    'telefones_distintos', count(distinct a.sender_e164),
    'remetente_da_equipe', count(*) filter (where a.sender_is_team),
    'em_doc_sincronizado', count(*) filter (where a.phone_doc_file_id is not null and not a.phone_doc_dirty),
    'docs', count(distinct a.phone_doc_file_id),
    'ficha_vinculada', count(*) filter (where exists (select 1 from public.sentinela_timeline_log t where t.message_row_id = a.message_row_id and t.status = 'logged')),
    'ficha_atualizada', count(*) filter (where not a.timeline_dirty and a.timeline_checked_at is not null and a.timeline_note is null),
    'ficha_sem_registro', count(*) filter (where not a.timeline_dirty and a.timeline_note is not null),
    'ficha_aguardando_atualizacao', count(*) filter (where a.timeline_dirty),
    'ficha_recusada', count(*) filter (where a.timeline_dirty and a.timeline_note is not null and a.timeline_note <> 'aguardando_registro'),
    'recuperacao_tentada', count(*) filter (where a.recovery_attempts > 0),
    'controle', (select value from public.sentinela_archive_control where key = 'audio_transcribe'))
    from public.sentinela_media_archive a where a.media_type = 'audio'
$$;

revoke all on function sentinela_archive.timeline_identity(uuid, uuid), sentinela_archive.dispatch_audio() from public, anon, authenticated;
revoke all on function public.sentinela_audio_next(bigint, integer), public.sentinela_audio_doc_rows(text), public.sentinela_timeline_refresh(integer), public.sentinela_audio_report() from public, anon, authenticated;
grant execute on function public.sentinela_audio_next(bigint, integer), public.sentinela_audio_doc_rows(text), public.sentinela_timeline_refresh(integer), public.sentinela_audio_report() to service_role;