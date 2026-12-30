-- Rodada extra só de áudios do Sentinela: mesma função e mesma trava (um executor por vez). Ligada pelo controle audio_transcribe.extra_runs;
-- os minutos 0 e 4 de cada bloco de 5 ficam para a rotina completa. Fila de áudios antigos vazia: a rotina extra remove o próprio agendamento.
create or replace function sentinela_archive.dispatch_audio() returns jsonb
language plpgsql set search_path to '' as $$
declare ctl jsonb; k text; rid bigint; m integer := (extract(minute from now())::integer) % 5;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(30044) then return null; end if;
  if not exists (select 1 from public.sentinela_media_archive a
                  where a.media_type = 'audio' and a.transcript_status in ('pending','failed') and a.transcript_attempts < 5
                    and a.status in ('pending','backup_verified') and a.next_attempt_at is null) then
    -- nada mais a transcrever do histórico (nem aguardando nova tentativa): a rodada extra deixa de existir
    update public.sentinela_archive_control set value = value || pg_catalog.jsonb_build_object('extra_runs', false, 'extra_ended_at', now()), updated_at = now() where key = 'audio_transcribe';
    begin perform cron.unschedule('sentinela-audio-extra'); exception when others then null; end;
    return pg_catalog.jsonb_build_object('skipped', 'fila_vazia', 'agendamento', 'removido');
  end if;
  select value into ctl from public.sentinela_archive_control where key = 'media_archive';
  if coalesce(ctl->>'enabled', 'false') <> 'true' then return pg_catalog.jsonb_build_object('skipped', 'disabled'); end if;
  select value into ctl from public.sentinela_archive_control where key = 'audio_transcribe';
  if coalesce(ctl->>'enabled', 'false') <> 'true' or coalesce(ctl->>'extra_runs', 'false') <> 'true' or ctl->>'paused_reason' is not null then
    return pg_catalog.jsonb_build_object('skipped', 'off');
  end if;
  if m not in (1, 2, 3) then return pg_catalog.jsonb_build_object('skipped', 'fora_da_janela'); end if;
  if exists (select 1 from public.sentinela_archive_control where key = 'worker_lock' and coalesce((value->>'until')::timestamptz, 'epoch'::timestamptz) > now()) then
    return pg_catalog.jsonb_build_object('skipped', 'em_andamento');
  end if;
  if not exists (select 1 from public.sentinela_media_archive a
                  where a.media_type = 'audio' and a.transcript_status in ('pending','failed') and a.transcript_attempts < 5
                    and a.status in ('pending','backup_verified') and a.next_attempt_at is null and (a.transcript_next_at is null or a.transcript_next_at <= now())) then
    return pg_catalog.jsonb_build_object('skipped', 'aguardando_espera');
  end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'sentinela_drive_archive_worker_key';
  if k is null then return pg_catalog.jsonb_build_object('skipped', 'no_key'); end if;
  select net.http_post(
    url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/sentinela-media-archive',
    headers := pg_catalog.jsonb_build_object('Content-Type', 'application/json', 'x-sentinela-archive-key', k),
    body := '{"only":"audio"}'::jsonb, timeout_milliseconds := 140000) into rid;
  return pg_catalog.jsonb_build_object('request', rid);
end $$;
revoke all on function sentinela_archive.dispatch_audio() from public, anon, authenticated;