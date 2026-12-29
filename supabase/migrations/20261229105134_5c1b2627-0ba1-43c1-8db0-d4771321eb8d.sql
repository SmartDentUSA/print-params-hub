-- ===== Tabelas =====
create table public.sentinela_media_archive (
  id uuid primary key default gen_random_uuid(),
  message_row_id uuid not null,
  stable_key text not null unique,
  instance_name text not null,
  group_jid text,
  group_name text,
  message_id text not null,
  media_type text not null,
  message_at timestamptz not null,
  local_day date not null,
  sender_name text,
  status text not null default 'pending' check (status in ('pending','processing','stored','failed','unrecoverable','too_large')),
  attempts integer not null default 0,
  next_attempt_at timestamptz default now(),
  locked_at timestamptz,
  last_error text,
  bytes_source text,
  mime_type text,
  extension text,
  size_bytes bigint,
  sha256_declared text,
  sha256_original text,
  sha256_restored text,
  restored_verified_at timestamptz,
  drive_file_id text,
  drive_folder_id text,
  file_name text,
  dedup_of uuid references public.sentinela_media_archive(id),
  duration_seconds integer,
  caption text,
  transcript_status text not null default 'not_applicable' check (transcript_status in ('not_applicable','pending','done','no_speech','low_confidence','failed')),
  transcript text,
  transcript_language text,
  transcript_model text,
  transcript_attempts integer not null default 0,
  transcript_error text,
  transcript_reused_from uuid,
  doc_file_id text,
  doc_synced_at timestamptz,
  doc_dirty boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sentinela_media_archive_queue_idx on public.sentinela_media_archive (status, next_attempt_at);
create index sentinela_media_archive_hash_idx on public.sentinela_media_archive (sha256_original) where status = 'stored';
create index sentinela_media_archive_day_idx on public.sentinela_media_archive (local_day, group_jid);
create index sentinela_media_archive_row_idx on public.sentinela_media_archive (message_row_id);
grant select on public.sentinela_media_archive to authenticated;
grant all on public.sentinela_media_archive to service_role;
alter table public.sentinela_media_archive enable row level security;
create policy sentinela_media_archive_staff_read on public.sentinela_media_archive for select to authenticated using (public.fn_is_internal_staff());

create table public.sentinela_timeline_log (
  message_row_id uuid primary key,
  lead_id uuid,
  status text not null check (status in ('logged','skipped','error')),
  reason text,
  dedupe_hash text,
  attempts integer not null default 1,
  logged_at timestamptz not null default now()
);
grant select on public.sentinela_timeline_log to authenticated;
grant all on public.sentinela_timeline_log to service_role;
alter table public.sentinela_timeline_log enable row level security;
create policy sentinela_timeline_log_staff_read on public.sentinela_timeline_log for select to authenticated using (public.fn_is_internal_staff());

create table public.sentinela_backup_proof (
  drive_file_id text primary key,
  manifest_file_id text not null,
  scope text not null,
  kind text not null check (kind in ('jsonl','fragment')),
  expected_sha256 text not null,
  actual_sha256 text,
  bytes bigint,
  row_ids uuid[] not null,
  fragment_offset bigint,
  fragment_next bigint,
  is_last boolean,
  ok boolean,
  attempts integer not null default 0,
  error text,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);
create index sentinela_backup_proof_rows_idx on public.sentinela_backup_proof using gin (row_ids);
create index sentinela_backup_proof_pending_idx on public.sentinela_backup_proof (attempts) where ok is null;
grant select on public.sentinela_backup_proof to authenticated;
grant all on public.sentinela_backup_proof to service_role;
alter table public.sentinela_backup_proof enable row level security;
create policy sentinela_backup_proof_staff_read on public.sentinela_backup_proof for select to authenticated using (public.fn_is_internal_staff());

create table public.sentinela_cleanup_log (
  message_row_id uuid primary key,
  cleaned_at timestamptz not null default now(),
  bytes_before bigint not null,
  bytes_after bigint
);
grant select on public.sentinela_cleanup_log to authenticated;
grant all on public.sentinela_cleanup_log to service_role;
alter table public.sentinela_cleanup_log enable row level security;
create policy sentinela_cleanup_log_staff_read on public.sentinela_cleanup_log for select to authenticated using (public.fn_is_internal_staff());

create table public.sentinela_archive_control (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
grant all on public.sentinela_archive_control to service_role;
alter table public.sentinela_archive_control enable row level security;
create policy sentinela_archive_control_staff_read on public.sentinela_archive_control for select to authenticated using (public.fn_is_internal_staff());
grant select on public.sentinela_archive_control to authenticated;
insert into public.sentinela_archive_control (key, value) values
  ('media_archive', '{"enabled": true}'),
  ('cleanup', '{"enabled": false}'),
  ('worker_lock', '{}'),
  ('folder_guard', '{}'),
  ('manifests', '{"indexed": []}');

-- ===== Funções usadas pelo servidor =====
create or replace function public.sentinela_archive_check_key(p_key text)
returns boolean language sql stable security definer set search_path to '' as $$
  select pg_catalog.length(coalesce(p_key, '')) >= 16
    and coalesce(p_key = (select decrypted_secret from vault.decrypted_secrets where name = 'sentinela_drive_archive_worker_key'), false)
$$;

create or replace function public.sentinela_worker_lock(p_seconds integer)
returns boolean language plpgsql set search_path to '' as $$
begin
  update public.sentinela_archive_control
     set value = pg_catalog.jsonb_build_object('until', now() + pg_catalog.make_interval(secs => least(greatest(p_seconds, 0), 600))), updated_at = now()
   where key = 'worker_lock' and coalesce((value->>'until')::timestamptz, 'epoch'::timestamptz) < now();
  return found;
end $$;

create or replace function public.sentinela_media_claim(p_limit integer)
returns setof public.sentinela_media_archive language sql volatile set search_path to '' as $$
  update public.sentinela_media_archive a
     set status = 'processing', locked_at = now(), attempts = a.attempts + 1, updated_at = now()
   where a.id in (
     select q.id from public.sentinela_media_archive q
      where (q.status in ('pending','failed') and q.next_attempt_at is not null and q.next_attempt_at <= now())
         or (q.status = 'processing' and q.locked_at < now() - interval '15 minutes')
      order by (q.attempts > 0), q.message_at desc
      limit least(greatest(p_limit, 1), 20) for update skip locked)
  returning a.*
$$;

create or replace function public.sentinela_transcript_claim(p_limit integer)
returns setof public.sentinela_media_archive language sql volatile set search_path to '' as $$
  update public.sentinela_media_archive a
     set transcript_attempts = a.transcript_attempts + 1, updated_at = now()
   where a.id in (
     select q.id from public.sentinela_media_archive q
      where q.status = 'stored' and q.media_type = 'audio' and q.transcript_status in ('pending','failed')
        and q.transcript_attempts < 4 and q.updated_at < now() - interval '20 minutes'
      order by q.message_at desc limit least(greatest(p_limit, 1), 10) for update skip locked)
  returning a.*
$$;

create or replace function public.sentinela_media_source(p_row uuid, p_max_chars integer)
returns jsonb language sql stable set search_path to '' as $$
  with r as (
    select m.raw_payload->'key' as k,
      coalesce(m.raw_payload->'message'->(m.media_type || 'Message'),
               m.raw_payload->'message'->'documentWithCaptionMessage'->'message'->'documentMessage') as node,
      coalesce(m.raw_payload->'message'->>'base64', m.raw_payload->>'base64') as b64
    from public.sentinela_group_messages m where m.id = p_row
  )
  select pg_catalog.jsonb_build_object(
    'key', k, 'declared_sha256', node->'fileSha256', 'file_length', node->>'fileLength', 'mimetype', node->>'mimetype',
    'seconds', node->>'seconds', 'caption', node->>'caption', 'file_name', node->>'fileName',
    'b64_chars', pg_catalog.length(b64),
    'base64', case when pg_catalog.length(b64) <= p_max_chars then b64 end)
  from r
$$;

create or replace function public.sentinela_media_doc_groups(p_limit integer)
returns table(local_day date, group_jid text) language sql stable set search_path to '' as $$
  select a.local_day, a.group_jid from public.sentinela_media_archive a
   where a.status = 'stored' and a.doc_dirty and a.transcript_status <> 'pending'
   group by 1, 2 order by 1 desc limit least(greatest(p_limit, 1), 10)
$$;

create or replace function public.sentinela_canonical_lead(p_lead uuid)
returns uuid language sql stable set search_path to '' as $$
  with recursive chain as (
    select l.id, l.merged_into, 1 as depth from public.lia_attendances l where l.id = p_lead
    union all
    select l.id, l.merged_into, c.depth + 1 from public.lia_attendances l join chain c on l.id = c.merged_into where c.depth < 6
  )
  select id from chain where merged_into is null limit 1
$$;

create or replace function public.sentinela_timeline_candidates(p_limit integer)
returns jsonb language sql stable set search_path to '' as $$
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
                and (a.status in ('stored','unrecoverable','too_large') or (a.status = 'failed' and a.next_attempt_at is null))
                and a.transcript_status <> 'pending'))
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
    'media', (select pg_catalog.jsonb_build_object('status', a.status, 'drive_file_id', a.drive_file_id, 'transcript', a.transcript,
                'transcript_status', a.transcript_status, 'doc_file_id', a.doc_file_id, 'sha256', a.sha256_original)
                from public.sentinela_media_archive a
               where a.stable_key = coalesce(c.group_jid, 'direto') || '|' || c.message_id || '|' || c.media_type || '|0')
  )), '[]'::jsonb) from c
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.sentinela_archive_check_key(text)', 'public.sentinela_worker_lock(integer)', 'public.sentinela_media_claim(integer)',
    'public.sentinela_transcript_claim(integer)', 'public.sentinela_media_source(uuid, integer)', 'public.sentinela_media_doc_groups(integer)',
    'public.sentinela_canonical_lead(uuid)', 'public.sentinela_timeline_candidates(integer)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- ===== Rotina no banco (esquema do arquivo do Sentinela) =====
create or replace function sentinela_archive.enqueue_media(p_limit integer default 300)
returns integer language plpgsql set search_path to '' as $$
declare n integer;
begin
  insert into public.sentinela_media_archive (message_row_id, stable_key, instance_name, group_jid, group_name, message_id, media_type, message_at, local_day, sender_name, transcript_status)
  select m.id, coalesce(m.group_jid, 'direto') || '|' || m.message_id || '|' || m.media_type || '|0', m.instance_name, m.group_jid, m.group_name,
         m.message_id, m.media_type, coalesce(m.message_ts, m.created_at),
         (coalesce(m.message_ts, m.created_at) at time zone 'America/Sao_Paulo')::date, m.sender_name,
         case when m.media_type = 'audio' then 'pending' else 'not_applicable' end
    from public.sentinela_group_messages m
   where m.media_type in ('image','video','audio','document','sticker') and m.message_id is not null
     and not exists (select 1 from public.sentinela_media_archive a
                      where a.stable_key = coalesce(m.group_jid, 'direto') || '|' || m.message_id || '|' || m.media_type || '|0')
   order by m.created_at desc
   limit least(greatest(p_limit, 1), 1000)
  on conflict (stable_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function sentinela_archive.raw_proven(p_id uuid)
returns boolean language sql stable set search_path to '' as $$
  select exists (select 1 from public.sentinela_backup_proof p where p.kind = 'jsonl' and p.ok and p.row_ids @> array[p_id])
      or coalesce((
        select pg_catalog.bool_and(p.ok is true) and pg_catalog.bool_or(p.is_last is true) and min(p.fragment_offset) = 0
               and count(*) = count(distinct p.fragment_offset)
               and not exists (select 1 from public.sentinela_backup_proof f
                                where f.kind = 'fragment' and f.row_ids @> array[p_id] and f.fragment_offset > 0
                                  and not exists (select 1 from public.sentinela_backup_proof g
                                                   where g.kind = 'fragment' and g.row_ids @> array[p_id] and g.fragment_next = f.fragment_offset))
          from public.sentinela_backup_proof p where p.kind = 'fragment' and p.row_ids @> array[p_id]
        having count(*) > 0), false)
$$;

create or replace function sentinela_archive.is_cleanup_eligible(p_id uuid)
returns boolean language sql stable set search_path to '' as $$
  select exists (
    select 1 from public.sentinela_group_messages m
     where m.id = p_id
       -- nunca o dia corrente (horário de Brasília)
       and m.created_at < (pg_catalog.date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')
       and m.raw_payload is not null and pg_catalog.pg_column_size(m.raw_payload) > 1500
       and not exists (select 1 from public.sentinela_cleanup_log c where c.message_row_id = m.id)
       -- cópia original conferida no Drive, arquivo por arquivo
       and sentinela_archive.raw_proven(m.id)
       -- mídia: bytes guardados e restaurados com o mesmo hash; áudio com transcrição concluída
       and (m.media_type not in ('image','video','audio','document','sticker') or exists (
             select 1 from public.sentinela_media_archive a
               left join public.sentinela_media_archive o on o.id = a.dedup_of
              where a.stable_key = coalesce(m.group_jid, 'direto') || '|' || m.message_id || '|' || m.media_type || '|0'
                and a.status = 'stored' and a.sha256_original is not null
                and coalesce(o.sha256_restored, a.sha256_restored) = a.sha256_original
                and (a.dedup_of is null or o.status = 'stored')
                and (a.media_type <> 'audio' or a.transcript_status in ('done','no_speech','low_confidence'))))
       -- tipo não reconhecido com conteúdo volumoso fica preservado
       and (m.media_type in ('text','image','video','audio','document','sticker') or pg_catalog.pg_column_size(m.raw_payload) < 32768)
       -- timeline do lead resolvida antes
       and (m.lead_id is null or exists (select 1 from public.sentinela_timeline_log t where t.message_row_id = m.id and t.status in ('logged','skipped'))))
$$;

create or replace function sentinela_archive.cleanup_batch(p_execute boolean default false, p_limit integer default 50)
returns jsonb language plpgsql set search_path to '' as $$
declare
  lim integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  ctl jsonb;
  ids uuid[];
  bytes_before bigint;
  bytes_after bigint;
  n_sel integer;
  n_upd integer;
begin
  with cand as (
    select m.id, pg_catalog.pg_column_size(m.raw_payload)::bigint as b, m.created_at
      from public.sentinela_group_messages m
     where m.created_at < (pg_catalog.date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')
       and not exists (select 1 from public.sentinela_cleanup_log c where c.message_row_id = m.id)
       and sentinela_archive.is_cleanup_eligible(m.id)
     order by m.created_at limit lim
  ), capped as (
    select id, b, sum(b) over (order by created_at, id) as running from cand
  )
  select pg_catalog.array_agg(id), coalesce(sum(b), 0), count(*) into ids, bytes_before, n_sel
    from capped where running <= 150000000 or running = b;

  if not p_execute or n_sel = 0 then
    return pg_catalog.jsonb_build_object('dry_run', not p_execute, 'eligible_in_batch', n_sel, 'bytes', bytes_before, 'cleaned', 0);
  end if;
  select value into ctl from public.sentinela_archive_control where key = 'cleanup';
  if coalesce(ctl->>'enabled', 'false') <> 'true' or ctl->>'paused_reason' is not null then
    return pg_catalog.jsonb_build_object('blocked', true, 'reason', coalesce(ctl->>'paused_reason', 'limpeza desligada'), 'cleaned', 0);
  end if;

  begin
    perform pg_catalog.set_config('lock_timeout', '2s', true);
    perform pg_catalog.set_config('statement_timeout', '40s', true);
    insert into public.sentinela_cleanup_log (message_row_id, bytes_before)
    select m.id, pg_catalog.pg_column_size(m.raw_payload) from public.sentinela_group_messages m where m.id = any(ids);
    update public.sentinela_group_messages m
       set raw_payload = pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
             '_sentinela_slim', pg_catalog.jsonb_build_object('em', now(), 'bytes_originais', pg_catalog.pg_column_size(m.raw_payload),
                'restaurar', 'Arquivo do Sentinela no Drive: manifesto de restauração do período'),
             'key', m.raw_payload->'key', 'messageType', m.raw_payload->'messageType', 'messageTimestamp', m.raw_payload->'messageTimestamp',
             'pushName', m.raw_payload->'pushName', 'source', m.raw_payload->'source', 'instanceId', m.raw_payload->'instanceId', 'status', m.raw_payload->'status'))
     where m.id = any(ids) and sentinela_archive.is_cleanup_eligible(m.id);
    get diagnostics n_upd = row_count;
    if n_upd <> n_sel then
      raise exception 'divergência: % selecionados, % válidos na reconferência', n_sel, n_upd;
    end if;
    update public.sentinela_cleanup_log c set bytes_after = pg_catalog.pg_column_size(m.raw_payload)
      from public.sentinela_group_messages m where m.id = c.message_row_id and c.message_row_id = any(ids);
    select coalesce(sum(c.bytes_after), 0) into bytes_after from public.sentinela_cleanup_log c where c.message_row_id = any(ids);
  exception when others then
    update public.sentinela_archive_control
       set value = value || pg_catalog.jsonb_build_object('paused_reason', sqlerrm, 'paused_at', now()), updated_at = now()
     where key = 'cleanup';
    return pg_catalog.jsonb_build_object('paused', true, 'reason', sqlerrm, 'cleaned', 0);
  end;
  return pg_catalog.jsonb_build_object('cleaned', n_upd, 'bytes_before', bytes_before, 'bytes_after', bytes_after);
end $$;

create or replace function sentinela_archive.cleanup_report()
returns jsonb language sql stable set search_path to '' as $$
  with m as (
    select s.id, s.media_type, s.lead_id, s.group_jid, s.message_id,
           s.created_at < timestamptz '2026-12-16 03:00+00' as historico,
           s.created_at >= (pg_catalog.date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') as hoje,
           coalesce(pg_catalog.pg_column_size(s.raw_payload), 0)::bigint as b
      from public.sentinela_group_messages s
  ), j as (
    select m.*, sentinela_archive.raw_proven(m.id) as raw_ok, sentinela_archive.is_cleanup_eligible(m.id) as elegivel,
           a.status as media_status, a.transcript_status,
           exists (select 1 from public.sentinela_timeline_log t where t.message_row_id = m.id and t.status in ('logged','skipped')) as timeline_ok,
           exists (select 1 from public.sentinela_cleanup_log c where c.message_row_id = m.id) as limpo
      from m left join public.sentinela_media_archive a
        on a.stable_key = coalesce(m.group_jid, 'direto') || '|' || m.message_id || '|' || m.media_type || '|0'
  )
  select pg_catalog.jsonb_object_agg(case when historico then 'historico' else 'apos_corte' end, r) from (
    select historico, pg_catalog.jsonb_build_object(
      'mensagens', count(*), 'bytes_brutos', sum(b), 'candidatas_volumosas', count(*) filter (where b > 1500 and not limpo),
      'do_dia_corrente', count(*) filter (where hoje),
      'copia_original_conferida', count(*) filter (where raw_ok),
      'midias', count(*) filter (where media_type in ('image','video','audio','document','sticker')),
      'midias_guardadas_e_restauradas', count(*) filter (where media_status = 'stored'),
      'midias_na_fila', count(*) filter (where media_status in ('pending','processing') or (media_type in ('image','video','audio','document','sticker') and media_status is null)),
      'midias_com_falha', count(*) filter (where media_status = 'failed'),
      'midias_sem_bytes', count(*) filter (where media_status = 'unrecoverable'),
      'midias_grandes_demais', count(*) filter (where media_status = 'too_large'),
      'audios_sem_transcricao_concluida', count(*) filter (where media_type = 'audio' and coalesce(transcript_status, 'pending') in ('pending','failed')),
      'com_lead', count(*) filter (where lead_id is not null),
      'timeline_pendente', count(*) filter (where lead_id is not null and not timeline_ok),
      'elegiveis_agora', count(*) filter (where elegivel), 'bytes_elegiveis', coalesce(sum(b) filter (where elegivel), 0),
      'ja_limpas', count(*) filter (where limpo)) as r
    from j group by historico) x
$$;

create or replace function sentinela_archive.dispatch_media()
returns jsonb language plpgsql set search_path to '' as $$
declare
  ctl jsonb;
  dispatch_key text;
  enq integer;
  clean jsonb;
  request_id bigint;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(30043) then return null; end if;
  select value into ctl from public.sentinela_archive_control where key = 'media_archive';
  if coalesce(ctl->>'enabled', 'false') <> 'true' then return pg_catalog.jsonb_build_object('skipped', 'disabled'); end if;
  enq := sentinela_archive.enqueue_media(300);
  select value into ctl from public.sentinela_archive_control where key = 'cleanup';
  if ctl->>'enabled' = 'true' and ctl->>'paused_reason' is null then
    clean := sentinela_archive.cleanup_batch(true, 50);
  end if;
  select decrypted_secret into dispatch_key from vault.decrypted_secrets where name = 'sentinela_drive_archive_worker_key';
  if dispatch_key is null then return pg_catalog.jsonb_build_object('skipped', 'no_key', 'enqueued', enq); end if;
  select net.http_post(
    url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/sentinela-media-archive',
    headers := pg_catalog.jsonb_build_object('Content-Type', 'application/json', 'x-sentinela-archive-key', dispatch_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 140000
  ) into request_id;
  return pg_catalog.jsonb_build_object('enqueued', enq, 'request', request_id, 'cleanup', clean);
end $$;