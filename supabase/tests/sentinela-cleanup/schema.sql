-- Cópia das definições de produção (29/12/2026) usadas pela limpeza do Sentinela, só para o banco descartável do teste.
-- Em um banco que já tenha estas tabelas o carregamento falha de propósito: o teste nunca roda em produção.
create schema sentinela_archive;
create table public.sentinela_archive_control (key text not null, value jsonb not null default '{}'::jsonb, updated_at timestamp with time zone not null default now());
create table public.sentinela_backup_proof (drive_file_id text not null, manifest_file_id text not null, scope text not null, kind text not null, expected_sha256 text not null, actual_sha256 text, bytes bigint, row_ids uuid[] not null, fragment_offset bigint, fragment_next bigint, is_last boolean, ok boolean, attempts integer not null default 0, error text, verified_at timestamp with time zone, created_at timestamp with time zone not null default now());
create table public.sentinela_cleanup_log (message_row_id uuid not null, cleaned_at timestamp with time zone not null default now(), bytes_before bigint not null, bytes_after bigint);
create table public.sentinela_group_messages (id uuid not null default gen_random_uuid(), created_at timestamp with time zone not null default now(), instance_name text not null default 'Danilo Henrique'::text, group_id uuid, group_jid text not null, group_name text, message_id text, sender_jid text, sender_phone text, sender_name text, lead_id uuid, message_text text, media_type text, media_url text, from_me boolean default false, message_ts timestamp with time zone, raw_payload jsonb, processed boolean not null default false, processed_at timestamp with time zone, ai_batch_id uuid, sentiment text, intent text, urgency text, topics text[], product_mentions text[], competitor_mentions text[], pain_points text[], buy_signals boolean not null default false, relevance_score integer, is_group boolean not null default true);
create table public.sentinela_media_archive (id uuid not null default gen_random_uuid(), message_row_id uuid not null, stable_key text not null, instance_name text not null, group_jid text, group_name text, message_id text not null, media_type text not null, message_at timestamp with time zone not null, local_day date not null, sender_name text, status text not null default 'pending'::text, attempts integer not null default 0, next_attempt_at timestamp with time zone default now(), locked_at timestamp with time zone, last_error text, bytes_source text, mime_type text, extension text, size_bytes bigint, sha256_declared text, sha256_original text, sha256_restored text, restored_verified_at timestamp with time zone, drive_file_id text, drive_folder_id text, file_name text, dedup_of uuid, duration_seconds integer, caption text, transcript_status text not null default 'not_applicable'::text, transcript text, transcript_language text, transcript_model text, transcript_attempts integer not null default 0, transcript_error text, transcript_reused_from uuid, doc_file_id text, doc_synced_at timestamp with time zone, doc_dirty boolean not null default false, created_at timestamp with time zone not null default now(), updated_at timestamp with time zone not null default now());
create table public.sentinela_timeline_log (message_row_id uuid not null, lead_id uuid, status text not null, reason text, dedupe_hash text, attempts integer not null default 1, logged_at timestamp with time zone not null default now());
alter table public.sentinela_archive_control add constraint sentinela_archive_control_pkey PRIMARY KEY (key);
alter table public.sentinela_backup_proof add constraint sentinela_backup_proof_kind_check CHECK ((kind = ANY (ARRAY['jsonl'::text, 'fragment'::text])));
alter table public.sentinela_backup_proof add constraint sentinela_backup_proof_pkey PRIMARY KEY (drive_file_id);
alter table public.sentinela_cleanup_log add constraint sentinela_cleanup_log_pkey PRIMARY KEY (message_row_id);
alter table public.sentinela_group_messages add constraint sentinela_group_messages_pkey PRIMARY KEY (id);
alter table public.sentinela_group_messages add constraint sentinela_messages_unique UNIQUE (instance_name, message_id);
alter table public.sentinela_media_archive add constraint sentinela_media_archive_pkey PRIMARY KEY (id);
alter table public.sentinela_media_archive add constraint sentinela_media_archive_stable_key_key UNIQUE (stable_key);
alter table public.sentinela_media_archive add constraint sentinela_media_archive_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'stored'::text, 'failed'::text, 'unrecoverable'::text, 'too_large'::text])));
alter table public.sentinela_media_archive add constraint sentinela_media_archive_transcript_status_check CHECK ((transcript_status = ANY (ARRAY['not_applicable'::text, 'pending'::text, 'done'::text, 'no_speech'::text, 'low_confidence'::text, 'failed'::text])));
alter table public.sentinela_timeline_log add constraint sentinela_timeline_log_pkey PRIMARY KEY (message_row_id);
alter table public.sentinela_timeline_log add constraint sentinela_timeline_log_status_check CHECK ((status = ANY (ARRAY['logged'::text, 'skipped'::text, 'error'::text])));
CREATE OR REPLACE FUNCTION sentinela_archive.raw_proven(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION sentinela_archive.is_cleanup_eligible(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$;
