-- Limpeza do Sentinela: reduz com a elegibilidade reconferida e só depois registra (antes o registro vinha primeiro e esvaziava todo lote).
create or replace function sentinela_archive.cleanup_batch(p_execute boolean default false, p_limit integer default 50)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  lim integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  ctl jsonb;
  ids uuid[];
  est_bytes bigint;
  n_sel integer;
  l_ids uuid[];
  l_before bigint[];
  n_lock integer;
  u_ids uuid[];
  u_before bigint[];
  u_after bigint[];
  n_upd integer;
  n_log integer;
begin
  if p_execute then
    select value into ctl from public.sentinela_archive_control where key = 'cleanup';
    if coalesce(ctl->>'enabled', 'false') <> 'true' or ctl->>'paused_reason' is not null then
      return pg_catalog.jsonb_build_object('blocked', true, 'reason', coalesce(ctl->>'paused_reason', 'limpeza desligada'), 'cleaned', 0);
    end if;
    -- uma limpeza por vez; a segunda sai sem tocar em nada e sem pausar
    if not pg_catalog.pg_try_advisory_xact_lock(30044) then
      return pg_catalog.jsonb_build_object('busy', true, 'cleaned', 0);
    end if;
  end if;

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
  select pg_catalog.array_agg(id), coalesce(sum(b), 0), count(*) into ids, est_bytes, n_sel
    from capped where running <= 150000000 or running = b;

  if not p_execute or n_sel = 0 then
    return pg_catalog.jsonb_build_object('dry_run', not p_execute, 'eligible_in_batch', n_sel, 'bytes', est_bytes, 'cleaned', 0);
  end if;

  begin
    perform pg_catalog.set_config('lock_timeout', '2s', true);
    perform pg_catalog.set_config('statement_timeout', '40s', true);

    -- 1. trava as linhas e guarda o tamanho original só em dados desta transação
    select pg_catalog.array_agg(s.id), pg_catalog.array_agg(s.b), count(*) into l_ids, l_before, n_lock
      from (select m.id, pg_catalog.pg_column_size(m.raw_payload)::bigint as b
              from public.sentinela_group_messages m
             where m.id = any(ids)
             order by m.id
               for update) s;
    if n_lock <> n_sel then
      raise exception 'divergência: % selecionados, % travados', n_sel, n_lock;
    end if;

    -- 2. reduz reconferindo a elegibilidade (o registro da limpeza ainda não existe)
    with src as (
      select t.id, t.b from unnest(l_ids, l_before) as t(id, b)
    ), upd as (
      update public.sentinela_group_messages m
         set raw_payload = pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
               '_sentinela_slim', pg_catalog.jsonb_build_object('em', now(), 'bytes_originais', src.b,
                  'restaurar', 'Arquivo do Sentinela no Drive: manifesto de restauração do período'),
               'key', m.raw_payload->'key', 'messageType', m.raw_payload->'messageType', 'messageTimestamp', m.raw_payload->'messageTimestamp',
               'pushName', m.raw_payload->'pushName', 'source', m.raw_payload->'source', 'instanceId', m.raw_payload->'instanceId', 'status', m.raw_payload->'status'))
        from src
       where m.id = src.id and sentinela_archive.is_cleanup_eligible(m.id)
      returning m.id, src.b as before, pg_catalog.pg_column_size(m.raw_payload)::bigint as after
    )
    select pg_catalog.array_agg(upd.id), pg_catalog.array_agg(upd.before), pg_catalog.array_agg(upd.after), count(*)
      into u_ids, u_before, u_after, n_upd from upd;

    -- 3. valida antes de registrar
    if n_upd <> n_sel then
      raise exception 'divergência: % selecionados, % válidos na reconferência', n_sel, n_upd;
    end if;
    if exists (select 1 from unnest(u_before, u_after) as t(b, a) where t.a is null or t.a >= t.b) then
      raise exception 'divergência: redução não confirmada em ao menos uma linha';
    end if;

    -- 4. registra somente as linhas realmente reduzidas, com bytes antes e depois
    insert into public.sentinela_cleanup_log (message_row_id, bytes_before, bytes_after)
    select t.id, t.b, t.a from unnest(u_ids, u_before, u_after) as t(id, b, a);
    get diagnostics n_log = row_count;
    if n_log <> n_upd then
      raise exception 'divergência: % reduzidas, % registradas', n_upd, n_log;
    end if;
  exception when others then
    -- tudo o que o bloco fez (redução e registro) já foi desfeito; fica só a pausa
    update public.sentinela_archive_control
       set value = value || pg_catalog.jsonb_build_object('paused_reason', sqlerrm, 'paused_at', now()), updated_at = now()
     where key = 'cleanup';
    return pg_catalog.jsonb_build_object('paused', true, 'reason', sqlerrm, 'cleaned', 0);
  end;

  return pg_catalog.jsonb_build_object('cleaned', n_upd,
    'bytes_before', (select coalesce(sum(x), 0) from unnest(u_before) as x),
    'bytes_after', (select coalesce(sum(x), 0) from unnest(u_after) as x));
end $function$;

-- Timeline: marca remetente da equipe (mesma regra de celular do login da equipe) para a rotina não tratar como interação do lead.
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
    'media', (select pg_catalog.jsonb_build_object('status', a.status, 'drive_file_id', a.drive_file_id, 'transcript', a.transcript,
                'transcript_status', a.transcript_status, 'doc_file_id', a.doc_file_id, 'sha256', a.sha256_original)
                from public.sentinela_media_archive a
               where a.stable_key = coalesce(c.group_jid, 'direto') || '|' || c.message_id || '|' || c.media_type || '|0')
  )), '[]'::jsonb) from c
$function$;