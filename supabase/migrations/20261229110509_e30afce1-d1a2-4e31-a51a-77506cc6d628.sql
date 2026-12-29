create index if not exists sentinela_media_archive_dedup_idx on public.sentinela_media_archive (dedup_of) where dedup_of is not null;
create index if not exists sentinela_media_archive_declared_idx on public.sentinela_media_archive (sha256_declared) where status = 'unrecoverable';

create or replace function sentinela_archive.requeue_recoverable()
returns integer language plpgsql set search_path to '' as $$
declare n integer;
begin
  update public.sentinela_media_archive u
     set status = 'pending', attempts = 0, next_attempt_at = now(), last_error = 'cópia idêntica disponível', updated_at = now()
   where u.status = 'unrecoverable' and u.sha256_declared is not null
     and exists (select 1 from public.sentinela_media_archive o
                  where o.sha256_original = u.sha256_declared and o.status = 'stored' and o.dedup_of is null and o.sha256_restored = o.sha256_original);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function sentinela_archive.dispatch_media()
returns jsonb language plpgsql set search_path to '' as $$
declare
  ctl jsonb;
  dispatch_key text;
  enq integer;
  requeued integer;
  clean jsonb;
  request_id bigint;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(30043) then return null; end if;
  begin
    select value into ctl from public.sentinela_archive_control where key = 'media_archive';
    if coalesce(ctl->>'enabled', 'false') <> 'true' then return pg_catalog.jsonb_build_object('skipped', 'disabled'); end if;
    enq := sentinela_archive.enqueue_media(300);
    requeued := sentinela_archive.requeue_recoverable();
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
    return pg_catalog.jsonb_build_object('enqueued', enq, 'requeued', requeued, 'request', request_id, 'cleanup', clean);
  exception when others then
    update public.sentinela_archive_control
       set value = value || pg_catalog.jsonb_build_object('last_error', sqlerrm, 'last_error_at', now()), updated_at = now()
     where key = 'media_archive';
    return pg_catalog.jsonb_build_object('error', sqlerrm);
  end;
end $$;