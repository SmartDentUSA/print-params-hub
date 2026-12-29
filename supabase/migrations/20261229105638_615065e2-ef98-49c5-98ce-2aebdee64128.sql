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
  begin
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
  exception when others then
    -- Nunca derruba a rotina diária que roda na mesma chamada.
    update public.sentinela_archive_control
       set value = value || pg_catalog.jsonb_build_object('last_error', sqlerrm, 'last_error_at', now()), updated_at = now()
     where key = 'media_archive';
    return pg_catalog.jsonb_build_object('error', sqlerrm);
  end;
end $$;