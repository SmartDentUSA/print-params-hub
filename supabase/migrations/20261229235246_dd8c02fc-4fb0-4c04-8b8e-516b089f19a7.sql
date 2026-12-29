create or replace function public.sentinela_timeline_candidates(p_limit integer)
returns jsonb language sql stable set search_path to '' as $function$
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
                'transcript_status', a.transcript_status, 'doc_file_id', a.doc_file_id, 'sha256', a.sha256_original)
         from public.sentinela_media_archive a
        where a.stable_key = coalesce(c.group_jid, 'direto') || '|' || c.message_id || '|' || c.media_type || '|0' and a.status = 'stored'),
      (select pg_catalog.jsonb_build_object('status', case when r.ok then 'copia_historica_conferida' else 'copia_historica_sem_bytes' end, 'drive_file_id', null, 'transcript', null,
                'transcript_status', 'not_applicable', 'doc_file_id', null, 'sha256', r.media_sha256)
         from public.sentinela_media_restore_proof r where r.message_row_id = c.id),
      (select pg_catalog.jsonb_build_object('status', a.status, 'drive_file_id', a.drive_file_id, 'transcript', a.transcript,
                'transcript_status', a.transcript_status, 'doc_file_id', a.doc_file_id, 'sha256', a.sha256_original)
         from public.sentinela_media_archive a
        where a.stable_key = coalesce(c.group_jid, 'direto') || '|' || c.message_id || '|' || c.media_type || '|0'))
  )), '[]'::jsonb) from c
$function$;