-- Sentinela (áudios): vínculo com a ficha por número COMPLETO igual a um único cadastro (telefone informado, normalizado ou do WhatsApp),
-- nunca por variação do nono dígito, nome ou últimos dígitos; mensagens sem lead e antes não registradas são reavaliadas só com essa prova.
-- Também: índice privado das transcrições por mês e telefone, e relatório agregado de identidade.

-- Chave só para BLOQUEAR (nunca para atribuir): DDD + 8 últimos dígitos de números brasileiros, com ou sem 55 e nono dígito.
create or replace function sentinela_archive.phone_key(p text) returns text
language sql immutable set search_path to '' as $$
  select case when n.v ~ '^\d{10,11}$' then left(n.v, 2) || right(n.v, 8) else d.v end
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as v) d
   cross join lateral (select regexp_replace(d.v, '^55(?=\d{10,11}$)', '') as v) n
$$;

-- Prova de que o áudio pertence a UM cadastro: remetente confirmado (identificador do WhatsApp), mensagem recebida, fora da equipe,
-- exatamente um cadastro canônico e não teste com o número completo igual, nenhum outro cadastro com o mesmo número em outra grafia,
-- identificador do WhatsApp sem dono diferente e, se a mensagem já aponta um lead, o mesmo. Qualquer dúvida devolve o motivo, sem lead.
create or replace function sentinela_archive.audio_lead_evidence(p_row uuid) returns table(lead_id uuid, verdict text)
language plpgsql stable security definer set search_path to '' as $$
declare m record; s text; kk text; n_exact integer; n_all integer; l1 uuid; tst boolean; team boolean; lid text;
begin
  select g.id, g.media_type, g.from_me, g.sender_phone, g.sender_jid, g.lead_id into m from public.sentinela_group_messages g where g.id = p_row;
  if not found then return query select null::uuid, 'mensagem_ausente'::text; return; end if;
  if m.media_type is distinct from 'audio' then return query select null::uuid, 'nao_e_audio'::text; return; end if;
  if m.from_me is distinct from false then return query select null::uuid, 'direcao_nao_comprovada'::text; return; end if;
  s := regexp_replace(coalesce(sentinela_archive.audio_phone(m.sender_phone, m.sender_jid), ''), '\D', '', 'g');
  if s = '' then return query select null::uuid, 'sem_telefone'::text; return; end if;
  if sentinela_archive.phone_is_team(s) then return query select null::uuid, 'remetente_interno'::text; return; end if;
  kk := sentinela_archive.phone_key(s);
  select count(*) filter (where s = any(c.cols)), count(*), (array_agg(c.id) filter (where s = any(c.cols)))[1],
         coalesce(bool_or(c.is_test) filter (where s = any(c.cols)), false),
         coalesce(bool_or(exists (select 1 from unnest(c.cols) d where d <> '' and sentinela_archive.phone_is_team(d))) filter (where s = any(c.cols)), false)
    into n_exact, n_all, l1, tst, team
    from (select l.id, coalesce(l.is_test, false) as is_test, x.cols
            from public.lia_attendances l
           cross join lateral (select array[regexp_replace(coalesce(l.telefone_normalized, ''), '\D', '', 'g'),
                                            regexp_replace(coalesce(l.telefone_raw, ''), '\D', '', 'g'),
                                            regexp_replace(coalesce(l.wa_phone, ''), '\D', '', 'g')] as cols) x
           where l.merged_into is null
             and (right(regexp_replace(coalesce(l.telefone_normalized, ''), '\D', '', 'g'), 8) = right(s, 8)
               or right(regexp_replace(coalesce(l.telefone_raw, ''), '\D', '', 'g'), 8) = right(s, 8)
               or right(regexp_replace(coalesce(l.wa_phone, ''), '\D', '', 'g'), 8) = right(s, 8))
             and exists (select 1 from unnest(x.cols) d where d <> '' and (d = s or sentinela_archive.phone_key(d) = kk))) c;
  if n_all = 0 then return query select null::uuid, 'sem_cadastro'::text; return; end if;
  if n_exact = 0 then return query select null::uuid, 'so_variante'::text; return; end if;
  if n_exact > 1 or n_all > n_exact then return query select null::uuid, 'telefone_compartilhado'::text; return; end if;
  if tst then return query select null::uuid, 'lead_teste'::text; return; end if;
  if team then return query select null::uuid, 'remetente_interno'::text; return; end if;
  if m.sender_jid ilike '%@lid' then
    lid := regexp_replace(split_part(split_part(m.sender_jid, '@', 1), ':', 1), '\D', '', 'g');
    if lid <> '' and exists (select 1 from public.lia_attendances x where x.merged_into is null and x.whatsapp_lid = lid and x.id <> l1) then
      return query select null::uuid, 'identificador_de_outro_cadastro'::text; return;
    end if;
  end if;
  if m.lead_id is not null and public.sentinela_canonical_lead(m.lead_id) is distinct from l1 then
    return query select null::uuid, 'lead_da_mensagem_diverge'::text; return;
  end if;
  return query select l1, 'comprovado'::text;
end $$;

-- Identidade reconferida com os dados de AGORA. Devolve o motivo da recusa ou null.
create or replace function sentinela_archive.timeline_identity(p_row uuid, p_lead uuid) returns text
language sql stable set search_path to '' as $$
  select case
    when m.id is null then 'mensagem_ausente'
    when l.id is null then 'lead_nao_canonico'
    when exists (select 1 from sentinela_archive.audio_lead_evidence(m.id) e where e.verdict = 'comprovado' and e.lead_id = p_lead) then null
    when public.sentinela_canonical_lead(m.lead_id) is distinct from p_lead then 'lead_canonico_mudou'
    when sentinela_archive.phone_is_team(m.sender_phone) or sentinela_archive.phone_is_team(l.telefone_normalized) then 'remetente_interno'
    when m.sender_phone is not null then
      case when (select count(*) from (select 1 from public.lia_attendances x where x.merged_into is null
                   and x.telefone_normalized = '+' || case when m.sender_phone like '55%' then m.sender_phone else '55' || m.sender_phone end limit 3) q) > 1 then 'telefone_compartilhado'
           when not exists (select 1 from public.lia_attendances x where x.merged_into is null and x.id = p_lead
                   and x.telefone_normalized = '+' || case when m.sender_phone like '55%' then m.sender_phone else '55' || m.sender_phone end) then 'vinculo_nao_confirmado' end
    when m.sender_jid ilike '%@lid' and (select count(*) = 1 and bool_and(x.id = p_lead) from public.lia_attendances x
                   where x.merged_into is null and x.whatsapp_lid = regexp_replace(split_part(m.sender_jid, '@', 1), '\D', '', 'g')) then null
    else 'identidade_nao_comprovada' end
  from (select p_row as id) k
  left join public.sentinela_group_messages m on m.id = k.id
  left join public.lia_attendances l on l.id = p_lead and l.merged_into is null
$$;

CREATE OR REPLACE FUNCTION public.sentinela_timeline_candidates(p_limit integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
  with c0 as (
    select m.id, m.instance_name, m.message_id, m.group_jid, m.group_name, m.is_group, m.sender_phone, m.sender_jid, m.sender_name,
           m.lead_id, m.message_text, m.media_type, coalesce(m.message_ts, m.created_at) as at,
           m.sentiment, m.intent, m.urgency, m.topics, m.product_mentions, m.competitor_mentions, m.pain_points, m.buy_signals,
           coalesce(t.attempts, 0) as attempts, null::uuid as strong_lead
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
  ),
  -- Áudio com telefone confirmado e UM único cadastro com o número completo igual (telefone informado, normalizado ou do WhatsApp):
  -- mensagem sem lead ou antes não registrada por falta de vínculo. Só entra com a prova completa de sentinela_archive.audio_lead_evidence.
  s as (
    select m.id, m.instance_name, m.message_id, m.group_jid, m.group_name, m.is_group, m.sender_phone, m.sender_jid, m.sender_name,
           m.lead_id, m.message_text, m.media_type, coalesce(m.message_ts, m.created_at) as at,
           m.sentiment, m.intent, m.urgency, m.topics, m.product_mentions, m.competitor_mentions, m.pain_points, m.buy_signals,
           coalesce(t.attempts, 0) as attempts, e.lead_id as strong_lead
      from public.sentinela_media_archive a
      join public.sentinela_group_messages m on m.id = a.message_row_id
      left join public.sentinela_timeline_log t on t.message_row_id = m.id
     cross join lateral sentinela_archive.audio_lead_evidence(m.id) e
     where a.media_type = 'audio' and m.media_type = 'audio' and m.message_id is not null
       and a.sender_e164 is not null and a.sender_is_team is not true
       and a.status in ('stored','backup_verified','backup_unavailable') and a.transcript_status <> 'pending'
       and ((t.message_row_id is null and m.lead_id is null)
            or (t.status = 'error' and t.attempts < 3 and m.lead_id is null)
            or (t.status = 'skipped' and t.reason in ('vinculo_nao_confirmado','identidade_nao_comprovada','lead_inexistente')))
       and e.verdict = 'comprovado'
     order by m.created_at desc
     limit 40
  ),
  c as (select * from c0 union all select * from s where s.id not in (select c0.id from c0))
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) || pg_catalog.jsonb_build_object(
    'canonical_lead_id', coalesce(public.sentinela_canonical_lead(c.lead_id), c.strong_lead),
    'strong_lead', coalesce(c.strong_lead, case when c.media_type = 'audio' then
        (select e.lead_id from sentinela_archive.audio_lead_evidence(c.id) e where e.verdict = 'comprovado') end),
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
$$;

create or replace function public.sentinela_timeline_refresh(p_limit integer default 100) returns integer
language plpgsql security definer set search_path to '' as $$
declare n integer := 0; r record; ev record; tl record; lead uuid; hash text; why text; done boolean; patch jsonb; cnt integer; own uuid;
  good constant text[] := array['done','low_confidence','no_speech'];
begin
  for r in
    select a.id, a.message_row_id, a.media_type, a.transcript, a.transcript_status, a.status, coalesce(a.phone_doc_file_id, a.doc_file_id) as doc,
           m.id as msg_id, m.group_jid, m.message_id, m.lead_id as msg_lead
      from public.sentinela_media_archive a left join public.sentinela_group_messages m on m.id = a.message_row_id
     where a.timeline_dirty order by a.timeline_checked_at nulls first, a.updated_at limit least(greatest(p_limit, 1), 500) for update of a skip locked
  loop
    why := null; done := false;
    select t.status, t.reason, t.lead_id into tl from public.sentinela_timeline_log t where t.message_row_id = r.message_row_id;
    -- mensagem sem lead só tem ficha quando o áudio comprova um único cadastro pelo número completo do remetente
    lead := case when r.msg_lead is not null then public.sentinela_canonical_lead(r.msg_lead)
                 when r.msg_id is not null and r.media_type = 'audio' then
                   (select e.lead_id from sentinela_archive.audio_lead_evidence(r.msg_id) e where e.verdict = 'comprovado') end;
    if r.msg_id is null or (r.msg_lead is null and lead is null) then
      why := 'sem_lead'; done := true;                                   -- mensagem sem lead: não existe ficha a atualizar
    else
      if lead is null then why := 'lead_inexistente';
      else
        hash := 'sentinela:' || coalesce(r.group_jid, 'direto') || ':' || r.message_id || ':' || lead;
        select l.id, l.entity_id, l.event_data into ev from public.lead_activity_log l
         where l.lead_id = lead and l.event_type = 'sentinela_interacao_monitorada' and l.dedupe_hash = hash for update;
        if not found then
          if tl.status = 'skipped' and coalesce(tl.reason, '') <> 'captura_duplicada' then
            why := 'nao_registrado:' || coalesce(tl.reason, 'sem_motivo'); done := true;   -- interação que não entra na ficha (motivo verificado no registro)
          elsif tl.status = 'logged' and tl.lead_id = lead then
            -- marcado como registrado, mas o evento não existe: volta para a fila de registro; nada é dado como feito
            update public.sentinela_timeline_log set status = 'error', attempts = 0, reason = 'evento ausente na ficha' where message_row_id = r.message_row_id;
            why := 'evento_ausente';
          elsif tl.status is not null and tl.lead_id is distinct from lead then why := 'lead_canonico_mudou';
          else why := 'aguardando_registro';
          end if;
        else
          own := case when ev.entity_id ~ '^[0-9a-fA-F-]{36}$' then ev.entity_id::uuid end;
          if own is null then why := 'evento_sem_mensagem';
          elsif own <> r.message_row_id and not exists (select 1 from public.sentinela_group_messages g
                  where g.id = own and g.message_id = r.message_id and g.group_jid is not distinct from r.group_jid and g.media_type = r.media_type) then
            why := 'evento_de_outra_mensagem';
          elsif not exists (select 1 from public.sentinela_timeline_log t where t.message_row_id = own and t.status = 'logged' and t.lead_id = lead) then
            why := 'registro_divergente';
          else
            why := sentinela_archive.timeline_identity(own, lead);
          end if;
          if why is null then
            patch := '{}'::jsonb;
            if r.media_type = 'audio' then
              if r.transcript_status = any(good) then
                patch := patch || jsonb_build_object('transcricao_situacao', r.transcript_status);
                if nullif(btrim(coalesce(r.transcript, '')), '') is not null then patch := patch || jsonb_build_object('transcricao', r.transcript); end if;
              elsif not (coalesce(ev.event_data->>'transcricao_situacao', '') = any(good)) then
                patch := patch || jsonb_build_object('transcricao_situacao', r.transcript_status);
              end if;
            end if;
            if r.status in ('stored','backup_verified') or coalesce(ev.event_data->>'midia_situacao', '') not in ('stored','backup_verified') then
              patch := patch || jsonb_build_object('midia_situacao', r.status);
            end if;
            if r.doc is not null then patch := patch || jsonb_build_object('drive_doc_link', 'https://docs.google.com/document/d/' || r.doc || '/edit'); end if;
            update public.lead_activity_log l set event_data = l.event_data || patch
             where l.id = ev.id and l.lead_id = lead and l.event_type = 'sentinela_interacao_monitorada' and l.dedupe_hash = hash and l.entity_id = own::text;
            get diagnostics cnt = row_count;
            if cnt = 1 then done := true; n := n + 1; else why := 'evento_nao_atualizado'; end if;
          end if;
        end if;
      end if;
    end if;
    update public.sentinela_media_archive set timeline_dirty = not done, timeline_note = why, timeline_checked_at = now() where id = r.id;
  end loop;
  return n;
end $$;

-- Itens de um Doc. O telefone do lead só entra quando o evento da ficha existe e pertence a esta mensagem.
create or replace function public.sentinela_audio_doc_rows(p_key text) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'stable_key', a.stable_key, 'message_id', a.message_id, 'message_at', a.message_at, 'group_name', a.group_name, 'group_jid', a.group_jid,
      'instance_name', a.instance_name, 'sender_name', a.sender_name, 'sender_e164', a.sender_e164, 'sender_is_team', a.sender_is_team, 'status', a.status,
      'transcript', a.transcript, 'transcript_status', a.transcript_status, 'duration_seconds', a.duration_seconds, 'size_bytes', a.size_bytes, 'sha256', a.sha256_original,
      'backup_file_id', a.backup_file_id, 'drive_file_id', a.drive_file_id, 'phone_doc_file_id', a.phone_doc_file_id,
      -- a mensagem dona do evento é esta ou outra captura da MESMA mensagem (o registro desta guarda o mesmo lead e a mesma chave)
      'lead_e164', (select l.telefone_normalized from public.sentinela_timeline_log t
                      join public.lia_attendances l on l.id = t.lead_id and l.merged_into is null
                     where t.message_row_id = a.message_row_id and t.dedupe_hash is not null
                       and (t.status = 'logged' or (t.status = 'skipped' and t.reason = 'captura_duplicada'))
                       and exists (
                       select 1 from public.lead_activity_log e
                         join public.sentinela_timeline_log o on o.message_row_id::text = e.entity_id and o.status = 'logged' and o.lead_id = l.id
                        where e.lead_id = l.id and e.event_type = 'sentinela_interacao_monitorada' and e.dedupe_hash = t.dedupe_hash))
    ) order by a.message_at), '[]'::jsonb)
    from public.sentinela_media_archive a
   where a.media_type = 'audio' and a.phone_doc_key = p_key and a.status in ('stored','backup_verified') and a.transcript_status in ('done','low_confidence','no_speech')
$$;

-- Índice privado: um item por mês, telefone e documento (só documentos já gravados).
create or replace function public.sentinela_audio_index_rows() returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(to_jsonb(z) order by z.month desc, z.key), '[]'::jsonb) from (
    select to_char(a.local_day, 'YYYY-MM') as month, a.phone_doc_key as key, a.phone_doc_file_id as doc, count(*) as n,
           min(a.message_at) as first_at, max(a.message_at) as last_at, max(a.phone_doc_synced_at) as synced_at
      from public.sentinela_media_archive a
     where a.media_type = 'audio' and a.phone_doc_file_id is not null and a.phone_doc_key is not null and not a.phone_doc_dirty
       and a.transcript_status in ('done','low_confidence','no_speech')
     group by 1, 2, 3) z
$$;

-- Relatório agregado (só contagens): situação da ficha e da prova de identidade de cada áudio com transcrição.
create or replace function public.sentinela_audio_identity_report() returns jsonb
language sql stable security definer set search_path to '' as $$
  with a as (
    select a.id, a.message_row_id, a.sender_e164, a.sender_is_team, m.lead_id as msg_lead, m.group_jid, m.message_id, t.status as tl, t.reason, t.lead_id as tl_lead,
           case when a.sender_e164 is null then 'sem_telefone' when a.sender_is_team then 'remetente_interno'
                else (select e.verdict from sentinela_archive.audio_lead_evidence(a.message_row_id) e) end as verdict
      from public.sentinela_media_archive a
      join public.sentinela_group_messages m on m.id = a.message_row_id
      left join public.sentinela_timeline_log t on t.message_row_id = m.id
     where a.media_type = 'audio' and a.transcript_status in ('done','low_confidence','no_speech')),
  ev as (
    select a.id, (select count(*) from public.lead_activity_log e where a.tl_lead is not null and e.lead_id = a.tl_lead and e.event_type = 'sentinela_interacao_monitorada' and e.entity_id = a.message_row_id::text) as proprios,
           (select count(*) from public.lead_activity_log e where a.tl_lead is not null and e.lead_id = a.tl_lead and e.event_type = 'sentinela_interacao_monitorada'
               and e.dedupe_hash = 'sentinela:' || coalesce(a.group_jid, 'direto') || ':' || a.message_id || ':' || a.tl_lead) as na_chave
      from a)
  select jsonb_build_object(
    'transcritos', (select count(*) from a),
    'por_situacao', (select jsonb_object_agg(k, n) from (select coalesce(a.tl, 'sem_registro') || coalesce('/' || a.reason, '') || ' · ' || a.verdict as k, count(*) as n from a group by 1) z),
    'registrados', (select count(*) from a where a.tl = 'logged'),
    'registrados_com_evento_exato', (select count(*) from a join ev on ev.id = a.id where a.tl = 'logged' and ev.proprios = 1 and ev.na_chave = 1),
    'registrados_sem_evento', (select count(*) from a join ev on ev.id = a.id where a.tl = 'logged' and ev.proprios = 0),
    'eventos_duplicados', (select count(*) from ev where ev.proprios > 1 or ev.na_chave > 1),
    'comprovados_sem_registro', (select count(*) from a where a.verdict = 'comprovado' and a.tl is distinct from 'logged' and coalesce(a.reason, '') <> 'captura_duplicada'),
    'equipe_com_evento', (select count(*) from a join ev on ev.id = a.id where a.sender_is_team and ev.proprios > 0))
$$;

insert into public.sentinela_archive_control(key, value) values ('audio_docs_index', '{}'::jsonb), ('audio_docs_pending', '{}'::jsonb), ('audio_docs_audit', '{}'::jsonb)
on conflict (key) do nothing;

revoke all on function sentinela_archive.phone_key(text), sentinela_archive.audio_lead_evidence(uuid), sentinela_archive.timeline_identity(uuid, uuid) from public, anon, authenticated;
revoke all on function public.sentinela_timeline_candidates(integer), public.sentinela_timeline_refresh(integer), public.sentinela_audio_doc_rows(text),
  public.sentinela_audio_index_rows(), public.sentinela_audio_identity_report() from public, anon, authenticated;
grant execute on function public.sentinela_timeline_candidates(integer), public.sentinela_timeline_refresh(integer), public.sentinela_audio_doc_rows(text),
  public.sentinela_audio_index_rows(), public.sentinela_audio_identity_report() to service_role;