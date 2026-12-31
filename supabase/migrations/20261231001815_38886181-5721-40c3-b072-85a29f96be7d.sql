alter table public.sentinela_media_restore_proof
  add column if not exists prechecked_at timestamptz,
  add column if not exists precheck_ok boolean;

create or replace function sentinela_archive.is_media_cleanup_candidate(p_id uuid)
 returns boolean
 language sql
 stable
 set search_path to ''
as $function$
  select exists (
    select 1 from public.sentinela_group_messages m
      join public.sentinela_media_restore_proof r on r.message_row_id = m.id
     where m.id = p_id
       -- só antes do corte fixo, pela data da mensagem e pela data de captura
       and m.created_at < sentinela_archive.media_cutoff() and coalesce(m.message_ts, m.created_at) < sentinela_archive.media_cutoff()
       -- só tipos de mídia reconhecidos; "unknown" nunca
       and m.media_type in ('image','video','audio','document','sticker')
       -- prova por mensagem: bytes extraídos da cópia relida do Drive iguais aos do registro e arquivo completo
       and r.ok and r.media_sha256 is not null and r.skip_reason is null and r.recheck_ok is distinct from false
       and coalesce(r.media_bytes, 0) >= 8192
       and not exists (select 1 from public.sentinela_media_cleanup_log c where c.message_row_id = m.id)
       -- a cópia do registro inteiro segue conferida, arquivo por arquivo
       and sentinela_archive.raw_proven(m.id)
       -- lead identificado: timeline resolvida antes
       and (m.lead_id is null or exists (select 1 from public.sentinela_timeline_log t where t.message_row_id = m.id and t.status in ('logged','skipped')))
       -- ficha do lead em reavaliação: preservada até resolver
       and not exists (select 1 from public.sentinela_media_archive a where a.message_row_id = m.id and a.timeline_dirty)
       -- áudio de lead identificado sem texto correspondente fica preservado, salvo repetição comprovada de captura já transcrita
       and (m.media_type <> 'audio' or m.lead_id is null or nullif(pg_catalog.btrim(m.message_text), '') is not null
            or exists (select 1 from public.sentinela_media_archive a where a.message_row_id = m.id and a.transcript_status in ('done','no_speech','low_confidence'))
            or sentinela_archive.audio_duplicate_proven(m.id)))
$function$;

revoke all on function sentinela_archive.is_media_cleanup_candidate(uuid) from public, anon, authenticated;
grant execute on function sentinela_archive.is_media_cleanup_candidate(uuid) to service_role, pg_read_all_data;

create or replace function sentinela_archive.is_media_cleanup_eligible(p_id uuid)
 returns boolean
 language sql
 stable
 set search_path to ''
as $function$
  select sentinela_archive.is_media_cleanup_candidate(p_id)
     and exists (select 1 from public.sentinela_media_restore_proof r
                  where r.message_row_id = p_id and r.precheck_ok is true and r.prechecked_at > now() - interval '24 hours')
$function$;

create or replace function public.sentinela_precheck_next(p_max_bytes bigint)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  fid text; f public.sentinela_backup_proof; targets jsonb; i integer := 0;
begin
  loop
    i := i + 1;
    exit when i > 50;
    select r.drive_file_ids[1] into fid
      from public.sentinela_media_restore_proof r
     where r.ok and r.skip_reason is null and r.prechecked_at is null and r.media_sha256 is not null
       and not exists (select 1 from public.sentinela_media_cleanup_log c where c.message_row_id = r.message_row_id)
       and sentinela_archive.is_media_cleanup_candidate(r.message_row_id)
     order by r.verified_at, r.message_row_id limit 1;
    if fid is null then return null; end if;
    select p.* into f from public.sentinela_backup_proof p where p.drive_file_id = fid and p.kind = 'jsonl' and p.ok;
    if not found or coalesce(f.bytes, 0) > p_max_bytes then
      -- cópia fora do formato relível de uma vez: fica reprovada na reconferência prévia e a mídia é preservada
      update public.sentinela_media_restore_proof r set prechecked_at = now(), precheck_ok = false
       where r.prechecked_at is null and r.drive_file_ids[1] = fid
         and not exists (select 1 from public.sentinela_media_cleanup_log c where c.message_row_id = r.message_row_id);
      continue;
    end if;
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', r.message_row_id, 'media_type', r.media_type, 'expected_sha256', r.media_sha256,
             'message_id', (select m.message_id from public.sentinela_group_messages m where m.id = r.message_row_id))) into targets
      from public.sentinela_media_restore_proof r
     where r.ok and r.skip_reason is null and r.prechecked_at is null and r.media_sha256 is not null
       and r.source_kind = 'jsonl' and pg_catalog.cardinality(r.drive_file_ids) = 1 and r.drive_file_ids[1] = fid
       and r.message_row_id = any(f.row_ids)
       and not exists (select 1 from public.sentinela_media_cleanup_log c where c.message_row_id = r.message_row_id)
       and sentinela_archive.is_media_cleanup_candidate(r.message_row_id);
    if targets is null then
      update public.sentinela_media_restore_proof r set prechecked_at = now(), precheck_ok = false
       where r.prechecked_at is null and r.drive_file_ids[1] = fid
         and not exists (select 1 from public.sentinela_media_cleanup_log c where c.message_row_id = r.message_row_id);
      continue;
    end if;
    return pg_catalog.jsonb_build_object('recheck', true, 'pre', true, 'kind', 'jsonl', 'targets', targets,
      'files', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('drive_file_id', f.drive_file_id, 'expected_sha256', f.expected_sha256, 'bytes', f.bytes, 'row_ids', pg_catalog.to_jsonb(f.row_ids))));
  end loop;
  return null;
end $function$;
revoke all on function public.sentinela_precheck_next(bigint) from public, anon, authenticated;
grant execute on function public.sentinela_precheck_next(bigint) to service_role;

create or replace function sentinela_archive.media_cleanup_report()
 returns jsonb
 language sql
 stable
 set search_path to ''
as $function$
  with j as (
    select m.media_type, pg_catalog.pg_column_size(m.raw_payload)::bigint as b, c.bytes_before, c.bytes_after,
      case
        when c.message_row_id is not null then 'reduzida'
        when pg_catalog.pg_column_size(m.raw_payload) <= 1500 then 'registro_sem_bytes_de_midia'
        when r.message_row_id is null and not sentinela_archive.raw_proven(m.id) then 'copia_do_registro_nao_conferida'
        when r.message_row_id is null then 'aguardando_prova_de_restauracao'
        when not r.ok then 'prova_reprovada'
        when r.skip_reason is not null or coalesce(r.media_bytes, 0) < 8192 then 'pequena_ou_sem_ganho'
        when r.recheck_ok is false then 'reconferencia_reprovada'
        when m.media_type = 'audio' and m.lead_id is not null and nullif(pg_catalog.btrim(m.message_text), '') is null
             and not exists (select 1 from public.sentinela_media_archive a where a.message_row_id = m.id and a.transcript_status in ('done','no_speech','low_confidence'))
             and not sentinela_archive.audio_duplicate_proven(m.id) then 'audio_de_lead_sem_transcricao'
        when m.lead_id is not null and not exists (select 1 from public.sentinela_timeline_log t where t.message_row_id = m.id and t.status in ('logged','skipped')) then 'timeline_do_lead_pendente'
        when exists (select 1 from public.sentinela_media_archive a where a.message_row_id = m.id and a.timeline_dirty) then 'ficha_em_reavaliacao'
        when sentinela_archive.is_media_cleanup_eligible(m.id) then 'elegivel'
        when sentinela_archive.is_media_cleanup_candidate(m.id) and r.precheck_ok is false then 'copia_reprovada_na_reconferencia_previa'
        when sentinela_archive.is_media_cleanup_candidate(m.id) then 'aguardando_reconferencia_previa'
        else 'preservada_outra_condicao'
      end as situacao
    from public.sentinela_group_messages m
    left join public.sentinela_media_restore_proof r on r.message_row_id = m.id
    left join public.sentinela_media_cleanup_log c on c.message_row_id = m.id
   where m.media_type in ('image','video','audio','document','sticker')
     and m.created_at < sentinela_archive.media_cutoff() and coalesce(m.message_ts, m.created_at) < sentinela_archive.media_cutoff())
  select pg_catalog.jsonb_build_object(
    'por_tipo', (select pg_catalog.jsonb_object_agg(t.media_type, t.x) from (
        select s.media_type, pg_catalog.jsonb_object_agg(s.situacao, pg_catalog.jsonb_build_object('n', s.n, 'bytes', s.bytes)) as x
          from (select media_type, situacao, count(*) as n, sum(b) as bytes from j group by 1, 2) s group by 1) t),
    'total', (select pg_catalog.jsonb_object_agg(s.situacao, pg_catalog.jsonb_build_object('n', s.n, 'bytes', s.bytes))
                from (select situacao, count(*) as n, sum(b) as bytes from j group by 1) s),
    'reduzidas', (select pg_catalog.jsonb_build_object('n', count(*), 'bytes_antes', coalesce(sum(bytes_before), 0), 'bytes_depois', coalesce(sum(bytes_after), 0)) from public.sentinela_media_cleanup_log),
    'reprovacoes', (select pg_catalog.jsonb_object_agg(s.reason, s.n) from (select coalesce(reason, '?') as reason, count(*) as n from public.sentinela_media_restore_proof where not ok group by 1) s),
    'reconferidas_apos_reduzir', (select pg_catalog.jsonb_build_object('ok', count(*) filter (where recheck_ok), 'reprovadas', count(*) filter (where recheck_ok is false)) from public.sentinela_media_restore_proof where rechecked_at is not null),
    'arquivos_a_reler', (select count(*) from public.sentinela_backup_proof where ok and media_checked_at is null and media_attempts < 3),
    'arquivos_com_falha_de_leitura', (select count(*) from public.sentinela_backup_proof where media_checked_at is null and media_attempts >= 3),
    'arquivos_ainda_nao_conferidos', (select count(*) from public.sentinela_backup_proof where ok is not true))
$function$;