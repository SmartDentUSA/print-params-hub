-- Sentinela: redução de mídias antigas — duas regras a mais, ambas só restringem ou reconhecem prova já existente.
-- 1. Outra captura do MESMO áudio (mesma conversa, mesma mensagem, mesmos bytes, mesmo remetente, mesmo lead) cuja captura original
--    já está transcrita, com Doc sincronizado e ficha resolvida, passa a contar como comprovada. Nada é inferido.
-- 2. Áudio cuja ficha do lead ainda está em reavaliação (timeline_dirty) fica preservado.
create or replace function sentinela_archive.audio_duplicate_proven(p_id uuid)
 returns boolean
 language sql
 stable
 set search_path to ''
as $function$
  select exists (
    select 1
      from public.sentinela_group_messages m
      join public.sentinela_media_restore_proof r on r.message_row_id = m.id
      join public.sentinela_timeline_log t on t.message_row_id = m.id
      join public.sentinela_group_messages o on o.group_jid = m.group_jid and o.message_id = m.message_id and o.media_type = 'audio' and o.id <> m.id
      join public.sentinela_media_archive a on a.message_row_id = o.id
      join public.sentinela_media_restore_proof ro on ro.message_row_id = o.id
      join public.sentinela_timeline_log ot on ot.message_row_id = o.id
     where m.id = p_id and m.media_type = 'audio' and m.message_id is not null and m.lead_id is not null
       -- esta captura não tem fila própria e tem a própria prova de bytes
       and not exists (select 1 from public.sentinela_media_archive x where x.message_row_id = m.id)
       and r.ok and r.media_sha256 is not null
       -- uma única outra captura da mesma mensagem
       and (select count(*) from public.sentinela_group_messages x
             where x.group_jid = m.group_jid and x.message_id = m.message_id and x.id <> m.id) = 1
       -- mesma identidade, por igualdade exata
       and o.lead_id = m.lead_id
       and o.sender_jid is not distinct from m.sender_jid
       and o.sender_phone is not distinct from m.sender_phone
       and o.message_ts is not distinct from m.message_ts
       and o.from_me is not distinct from m.from_me
       -- mesmos bytes: prova desta captura = prova da original = original e restaurado da fila
       and ro.ok and ro.recheck_ok is distinct from false and ro.media_sha256 = r.media_sha256
       and a.media_type = 'audio' and a.stable_key = coalesce(o.group_jid, 'direto') || '|' || o.message_id || '|audio|0'
       and a.status = 'backup_verified' and a.sha256_original = r.media_sha256 and a.sha256_restored = r.media_sha256
       -- original transcrita, com Doc sincronizado e ficha sem reavaliação pendente
       and a.transcript_status in ('done','no_speech')
       and a.phone_doc_file_id is not null and a.phone_doc_synced_at is not null and a.phone_doc_dirty is not true
       and a.timeline_dirty is not true
       -- ficha resolvida nas duas: esta captura dispensada por ser repetição da original, ou pelas mesmas razões da original
       and t.status = 'skipped' and ot.status in ('logged','skipped')
       and ((t.reason = 'captura_duplicada' and ot.status = 'logged')
            or (ot.status = 'skipped' and t.reason is not null and t.reason = ot.reason)))
$function$;
revoke all on function sentinela_archive.audio_duplicate_proven(uuid) from public, anon, authenticated;

create or replace function sentinela_archive.is_media_cleanup_eligible(p_id uuid)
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