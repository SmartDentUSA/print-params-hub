-- Áudios do Sentinela: transcrição a partir das cópias históricas comprovadas no Drive, telefone confirmado do remetente,
-- Docs pesquisáveis por telefone e atualização do MESMO evento da ficha quando a transcrição chega depois.
alter table public.sentinela_media_archive drop constraint if exists sentinela_media_archive_status_check;
alter table public.sentinela_media_archive add constraint sentinela_media_archive_status_check
  check (status = any (array['pending','processing','stored','failed','unrecoverable','too_large','backup_verified','backup_unavailable']));
alter table public.sentinela_media_archive
  add column if not exists backup_file_id text,
  add column if not exists transcript_next_at timestamptz,
  add column if not exists sender_e164 text,
  add column if not exists phone_status text,
  add column if not exists sender_is_team boolean,
  add column if not exists phone_doc_key text,
  add column if not exists phone_doc_file_id text,
  add column if not exists phone_doc_synced_at timestamptz,
  add column if not exists phone_doc_dirty boolean not null default false,
  add column if not exists timeline_dirty boolean not null default false;
create index if not exists sentinela_media_archive_phone_doc_idx on public.sentinela_media_archive (phone_doc_key) where media_type = 'audio';
create index if not exists sentinela_media_archive_audio_idx on public.sentinela_media_archive (transcript_status, transcript_next_at) where media_type = 'audio';

-- Telefone do remetente só quando comprovado: o próprio identificador do WhatsApp ou o mapa de identificadores (um único número),
-- e sem divergir do telefone gravado na mensagem. Nunca o grupo, nunca o nome.
create or replace function sentinela_archive.audio_phone(p_sender_phone text, p_sender_jid text) returns text
language sql stable set search_path to '' as $$
  with s as (select nullif(regexp_replace(coalesce(p_sender_phone, ''), '\D', '', 'g'), '') as d,
                    regexp_replace(split_part(split_part(coalesce(p_sender_jid, ''), '@', 1), ':', 1), '\D', '', 'g') as j),
  c as (select s.d, case
      when p_sender_jid ilike '%@s.whatsapp.net' then s.j
      when p_sender_jid ilike '%@lid' then (select case when count(distinct x.phone_digits) = 1 then min(x.phone_digits) end
                                              from public.wa_lid_phone_map x where x.lid_id = s.j and x.phone_digits is not null)
    end as ph from s)
  select case when c.ph ~ '^[1-9]\d{9,14}$' and (c.d is null or c.d = c.ph) then '+' || c.ph end from c
$$;

create or replace function sentinela_archive.phone_is_team(p_phone text) returns boolean
language sql stable set search_path to '' as $$
  select p_phone is not null and exists (
    select 1 from public.team_members tm
     cross join lateral unnest(array[tm.whatsapp_number, tm.evolution_phone, tm.notification_phone]) as p(raw)
     cross join lateral (select regexp_replace(regexp_replace(coalesce(p.raw, ''), '\D', '', 'g'), '^(?:55)+(?=\d{10})', '') as d) k
     cross join lateral (select regexp_replace(regexp_replace(p_phone, '\D', '', 'g'), '^(?:55)+(?=\d{10})', '') as d) x
     where tm.ativo is true and length(k.d) >= 8 and length(x.d) >= 8 and right(k.d, 8) = right(x.d, 8)
       and (length(k.d) < 10 or length(x.d) < 10 or left(k.d, 2) = left(x.d, 2)))
$$;

-- Prepara a fila: inclui áudios antigos que ficaram fora, identifica o telefone, reidentifica os "sem telefone" e sinaliza os sem cópia.
create or replace function public.sentinela_audio_prepare(p_limit integer default 300) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare cut timestamptz := sentinela_archive.media_cutoff(); lim integer := least(greatest(p_limit, 1), 1000);
  n_enq integer; n_id integer; n_re integer; n_un integer; stale jsonb;
begin
  insert into public.sentinela_media_archive (message_row_id, stable_key, instance_name, group_jid, group_name, message_id, media_type, message_at, local_day, sender_name, status, next_attempt_at, transcript_status)
  select m.id, coalesce(m.group_jid, 'direto') || '|' || m.message_id || '|audio|0', m.instance_name, m.group_jid, m.group_name, m.message_id, 'audio',
         coalesce(m.message_ts, m.created_at), (coalesce(m.message_ts, m.created_at) at time zone 'America/Sao_Paulo')::date, m.sender_name, 'pending', null, 'pending'
    from public.sentinela_group_messages m
   where m.media_type = 'audio' and m.message_id is not null and m.created_at < cut and coalesce(m.message_ts, m.created_at) < cut
     and not exists (select 1 from public.sentinela_media_archive a where a.stable_key = coalesce(m.group_jid, 'direto') || '|' || m.message_id || '|audio|0')
   order by m.created_at limit lim
  on conflict (stable_key) do nothing;
  get diagnostics n_enq = row_count;

  with t as (select a.id, sentinela_archive.audio_phone(m.sender_phone, m.sender_jid) as ph
               from public.sentinela_media_archive a join public.sentinela_group_messages m on m.id = a.message_row_id
              where a.media_type = 'audio' and a.phone_status is null limit lim)
  update public.sentinela_media_archive a
     set sender_e164 = t.ph, phone_status = case when t.ph is null then 'sem_telefone' else 'confirmado' end,
         sender_is_team = sentinela_archive.phone_is_team(t.ph),
         phone_doc_key = coalesce(t.ph, 'sem-telefone:' || to_char(a.local_day, 'YYYY-MM')), phone_doc_dirty = true, updated_at = now()
    from t where a.id = t.id;
  get diagnostics n_id = row_count;

  with t as (select a.id, a.phone_doc_key as old_key, a.phone_doc_file_id as old_doc, sentinela_archive.audio_phone(m.sender_phone, m.sender_jid) as ph
               from public.sentinela_media_archive a join public.sentinela_group_messages m on m.id = a.message_row_id
              where a.media_type = 'audio' and a.phone_status = 'sem_telefone'),
  u as (update public.sentinela_media_archive a
           set sender_e164 = t.ph, phone_status = 'confirmado', sender_is_team = sentinela_archive.phone_is_team(t.ph), phone_doc_key = t.ph,
               phone_doc_file_id = null, phone_doc_synced_at = null, phone_doc_dirty = true, timeline_dirty = true, updated_at = now()
          from t where a.id = t.id and t.ph is not null returning t.old_key, t.old_doc)
  select jsonb_object_agg(u.old_key, u.old_doc) filter (where u.old_doc is not null), count(*) into stale, n_re from u;
  if stale is not null then
    -- o Doc "sem telefone" de onde o áudio saiu precisa ser reescrito sem ele
    insert into public.sentinela_archive_control (key, value) values ('audio_docs_stale', stale)
    on conflict (key) do update set value = public.sentinela_archive_control.value || excluded.value, updated_at = now();
    update public.sentinela_media_archive set phone_doc_dirty = true where media_type = 'audio' and phone_doc_key in (select jsonb_object_keys(stale));
  end if;

  update public.sentinela_media_archive a
     set status = 'backup_unavailable', transcript_status = 'failed', transcript_error = coalesce(p.reason, 'áudio sem bytes em nenhuma cópia conferida'),
         last_error = coalesce(p.reason, 'áudio sem bytes em nenhuma cópia conferida'), timeline_dirty = true, updated_at = now()
    from public.sentinela_group_messages m left join public.sentinela_media_restore_proof p on p.message_row_id = m.id
   where m.id = a.message_row_id and a.media_type = 'audio' and a.status = 'pending' and a.next_attempt_at is null and a.message_at < cut
     and (p.ok is false or (p.message_row_id is null and pg_column_size(m.raw_payload) <= 1500));
  get diagnostics n_un = row_count;
  return jsonb_build_object('incluidos', n_enq, 'identificados', n_id, 'reidentificados', n_re, 'sem_copia', n_un);
end $$;

-- Próximo arquivo de cópia com áudios a transcrever. A tentativa é contada aqui, antes da leitura, com espera crescente.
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
     order by a.transcript_attempts, a.message_at desc limit least(greatest(p_limit, 1), 10) for update of a skip locked),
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

-- Devolve a tentativa quando a interrupção não foi culpa do áudio (limite do Drive ou do serviço, tempo esgotado); com motivo, pausa a rotina.
create or replace function public.sentinela_audio_release(p_ids uuid[], p_pause text default null) returns void
language plpgsql security definer set search_path to '' as $$
begin
  update public.sentinela_media_archive set transcript_attempts = greatest(transcript_attempts - 1, 0), transcript_next_at = now() + interval '10 minutes', updated_at = now()
   where id = any(p_ids) and media_type = 'audio';
  if p_pause is not null then
    update public.sentinela_archive_control set value = value || jsonb_build_object('paused_reason', left(p_pause, 200), 'paused_at', now()), updated_at = now() where key = 'audio_transcribe';
  end if;
end $$;

create or replace function public.sentinela_audio_doc_keys(p_limit integer) returns setof text
language sql stable security definer set search_path to '' as $$
  select a.phone_doc_key from public.sentinela_media_archive a
   where a.media_type = 'audio' and a.phone_doc_dirty and a.phone_doc_key is not null and a.status in ('stored','backup_verified')
     and a.transcript_status in ('done','low_confidence','no_speech')
   group by 1 order by min(a.updated_at) limit least(greatest(p_limit, 1), 20)
$$;

-- Itens de um Doc. O telefone do lead só entra quando a interação foi registrada na ficha (vínculo comprovado).
create or replace function public.sentinela_audio_doc_rows(p_key text) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'stable_key', a.stable_key, 'message_id', a.message_id, 'message_at', a.message_at, 'group_name', a.group_name, 'group_jid', a.group_jid,
      'instance_name', a.instance_name, 'sender_name', a.sender_name, 'sender_e164', a.sender_e164, 'sender_is_team', a.sender_is_team, 'status', a.status,
      'transcript', a.transcript, 'transcript_status', a.transcript_status, 'duration_seconds', a.duration_seconds, 'size_bytes', a.size_bytes, 'sha256', a.sha256_original,
      'backup_file_id', a.backup_file_id, 'drive_file_id', a.drive_file_id, 'phone_doc_file_id', a.phone_doc_file_id,
      'lead_e164', (select l.telefone_normalized from public.sentinela_timeline_log t join public.lia_attendances l on l.id = t.lead_id and l.merged_into is null
                     where t.message_row_id = a.message_row_id and t.status = 'logged')
    ) order by a.message_at), '[]'::jsonb)
    from public.sentinela_media_archive a
   where a.media_type = 'audio' and a.phone_doc_key = p_key and a.status in ('stored','backup_verified') and a.transcript_status in ('done','low_confidence','no_speech')
$$;

-- Transcrição ou Doc que chegam depois: atualiza o MESMO evento da ficha (mesma chave), nunca cria outro.
create or replace function public.sentinela_timeline_refresh(p_limit integer default 100) returns integer
language plpgsql security definer set search_path to '' as $$
declare n integer;
begin
  with d as (
    select a.id, a.transcript, a.transcript_status, a.status, coalesce(a.phone_doc_file_id, a.doc_file_id) as doc, t.dedupe_hash, t.lead_id
      from public.sentinela_media_archive a
      join public.sentinela_timeline_log t on t.message_row_id = a.message_row_id and t.status = 'logged' and t.dedupe_hash is not null and t.lead_id is not null
     where a.timeline_dirty order by a.updated_at limit least(greatest(p_limit, 1), 500) for update of a skip locked),
  u as (update public.lead_activity_log l
           set event_data = l.event_data || jsonb_build_object('transcricao', d.transcript, 'transcricao_situacao', d.transcript_status, 'midia_situacao', d.status)
                 || case when d.doc is not null then jsonb_build_object('drive_doc_link', 'https://docs.google.com/document/d/' || d.doc || '/edit') else '{}'::jsonb end
          from d where l.lead_id = d.lead_id and l.event_type = 'sentinela_interacao_monitorada' and l.dedupe_hash = d.dedupe_hash
        returning d.id),
  c as (update public.sentinela_media_archive a set timeline_dirty = false from d where a.id = d.id returning a.id)
  select count(distinct u.id) into n from u, (select count(*) from c) x;
  -- sem ficha a atualizar: mensagem sem lead ou interação que não é registrada (remetente interno, vínculo não comprovado)
  update public.sentinela_media_archive a set timeline_dirty = false
   where a.timeline_dirty and (exists (select 1 from public.sentinela_timeline_log t where t.message_row_id = a.message_row_id and t.status = 'skipped')
      or not exists (select 1 from public.sentinela_group_messages m where m.id = a.message_row_id and m.lead_id is not null));
  return coalesce(n, 0);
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
    'ficha_aguardando_atualizacao', count(*) filter (where a.timeline_dirty),
    'controle', (select value from public.sentinela_archive_control where key = 'audio_transcribe'))
    from public.sentinela_media_archive a where a.media_type = 'audio'
$$;

revoke all on function sentinela_archive.audio_phone(text, text), sentinela_archive.phone_is_team(text) from public, anon, authenticated;
revoke all on function public.sentinela_audio_prepare(integer), public.sentinela_audio_next(bigint, integer), public.sentinela_audio_release(uuid[], text),
  public.sentinela_audio_doc_keys(integer), public.sentinela_audio_doc_rows(text), public.sentinela_timeline_refresh(integer), public.sentinela_audio_report() from public, anon, authenticated;
grant execute on function public.sentinela_audio_prepare(integer), public.sentinela_audio_next(bigint, integer), public.sentinela_audio_release(uuid[], text),
  public.sentinela_audio_doc_keys(integer), public.sentinela_audio_doc_rows(text), public.sentinela_timeline_refresh(integer), public.sentinela_audio_report() to service_role;

-- Timeline: áudio antigo entra com a transcrição feita a partir da cópia validada (ou sinalizado sem cópia).
CREATE OR REPLACE FUNCTION public.sentinela_timeline_candidates(p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with c as (
    select m.id, m.instance_name, m.message_id, m.group_jid, m.group_name, m.is_group, m.sender_phone, m.sender_jid, m.sender_name,
           m.lead_id, m.message_text, m.media_type, coalesce(m.message_ts, m.created_at) as at,
           m.sentiment, m.intent, m.urgency, m.topics, m.product_mentions, m.competitor_mentions, m.pain_points, m.buy_signals,
           coalesce(t.attempts, 0) as attempts
      from public.sentinela_group_messages m
      left join public.sentinela_timeline_log t on t.message_row_id = m.id
     where m.lead_id is not null and m.message_id is not null
       and (t.message_row_id is null or (t.status = 'error' and t.attempts < 3))
       and (m.processed or m.created_at < now() - interval '8 hours')
       and (m.media_type not in ('image','video','audio','document','sticker') or exists (
             select 1 from public.sentinela_media_archive a
              where a.stable_key = coalesce(m.group_jid, 'direto') || '|' || m.message_id || '|' || m.media_type || '|0'
                and (a.status in ('stored','unrecoverable','too_large','backup_verified','backup_unavailable') or (a.status = 'failed' and a.next_attempt_at is null))
                and a.transcript_status <> 'pending')
            -- mídia anterior ao corte (não é reenviada): basta a cópia histórica já ter sido relida; áudio segue aguardando transcrição
            or (m.media_type <> 'audio'
                and m.created_at < '2026-12-29 23:28:30+00'::timestamptz and coalesce(m.message_ts, m.created_at) < '2026-12-29 23:28:30+00'::timestamptz
                and exists (select 1 from public.sentinela_media_restore_proof r where r.message_row_id = m.id)))
     order by m.created_at desc
     limit least(greatest(p_limit, 1), 300)
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) || pg_catalog.jsonb_build_object(
    'canonical_lead_id', public.sentinela_canonical_lead(c.lead_id),
    'phone_matches', case when c.sender_phone is null then '[]'::jsonb else (
        select coalesce(pg_catalog.jsonb_agg(x.id), '[]'::jsonb) from (
          select l.id from public.lia_attendances l
           where l.merged_into is null
             and l.telefone_normalized = '+' || case when c.sender_phone like '55%' then c.sender_phone else '55' || c.sender_phone end
           limit 3) x) end,
    'lid_match', case when c.sender_jid ilike '%@lid' then (
        select l.id from public.lia_attendances l
         where l.merged_into is null and l.whatsapp_lid = pg_catalog.regexp_replace(pg_catalog.split_part(c.sender_jid, '@', 1), '\D', '', 'g') limit 1) end,
    'sender_is_team', exists (
        select 1 from public.team_members tm
         cross join lateral unnest(array[tm.whatsapp_number, tm.evolution_phone, tm.notification_phone]) as p(raw)
         cross join lateral (select pg_catalog.regexp_replace(pg_catalog.regexp_replace(coalesce(p.raw, ''), '\D', '', 'g'), '^(?:55)+(?=\d{10})', '') as d) k
         cross join lateral (
           select pg_catalog.regexp_replace(pg_catalog.regexp_replace(coalesce(s.raw, ''), '\D', '', 'g'), '^(?:55)+(?=\d{10})', '') as d
             from unnest(array[c.sender_phone, (select l.telefone_normalized from public.lia_attendances l
                                                 where l.merged_into is null and l.id = public.sentinela_canonical_lead(c.lead_id))]) as s(raw)) x
         where tm.ativo is true and pg_catalog.length(k.d) >= 8 and pg_catalog.length(x.d) >= 8
           and pg_catalog.right(k.d, 8) = pg_catalog.right(x.d, 8)
           and (pg_catalog.length(k.d) < 10 or pg_catalog.length(x.d) < 10 or pg_catalog.left(k.d, 2) = pg_catalog.left(x.d, 2))),
    'media', coalesce(
      (select pg_catalog.jsonb_build_object('status', a.status, 'drive_file_id', a.drive_file_id, 'transcript', a.transcript,
                'transcript_status', a.transcript_status, 'doc_file_id', coalesce(a.phone_doc_file_id, a.doc_file_id), 'sha256', a.sha256_original)
         from public.sentinela_media_archive a
        where a.stable_key = coalesce(c.group_jid, 'direto') || '|' || c.message_id || '|' || c.media_type || '|0' and a.status in ('stored','backup_verified')),
      (select pg_catalog.jsonb_build_object('status', case when r.ok then 'copia_historica_conferida' else 'copia_historica_sem_bytes' end, 'drive_file_id', null, 'transcript', null,
                'transcript_status', 'not_applicable', 'doc_file_id', null, 'sha256', r.media_sha256)
         from public.sentinela_media_restore_proof r where r.message_row_id = c.id),
      (select pg_catalog.jsonb_build_object('status', a.status, 'drive_file_id', a.drive_file_id, 'transcript', a.transcript,
                'transcript_status', a.transcript_status, 'doc_file_id', a.doc_file_id, 'sha256', a.sha256_original)
         from public.sentinela_media_archive a
        where a.stable_key = coalesce(c.group_jid, 'direto') || '|' || c.message_id || '|' || c.media_type || '|0'))
  )), '[]'::jsonb) from c
$function$;