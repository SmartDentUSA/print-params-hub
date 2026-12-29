-- Sentinela: redução das mídias antigas (antes do corte fixo) somente com prova de restauração por mensagem,
-- extraída das cópias históricas que já estão no Drive. Mensagens, textos, legendas, classificação e timeline não mudam.

create or replace function sentinela_archive.media_cutoff() returns timestamptz
language sql immutable set search_path to '' as $function$ select '2026-12-29 23:28:30+00'::timestamptz $function$;

create table public.sentinela_media_restore_proof (
  message_row_id uuid primary key,
  media_type text not null,
  ok boolean not null,
  reason text,
  skip_reason text,
  source_kind text not null check (source_kind in ('jsonl','fragment')),
  drive_file_ids text[] not null,
  file_sha256s text[] not null,
  media_sha256 text,
  media_bytes bigint,
  declared_match boolean not null default false,
  opened_as text,
  verified_at timestamptz not null default now(),
  rechecked_at timestamptz,
  recheck_ok boolean
);
grant select on public.sentinela_media_restore_proof to authenticated;
grant all on public.sentinela_media_restore_proof to service_role;
alter table public.sentinela_media_restore_proof enable row level security;
create policy sentinela_media_restore_proof_staff_read on public.sentinela_media_restore_proof for select to authenticated using (public.fn_is_internal_staff());

create table public.sentinela_media_cleanup_log (
  message_row_id uuid primary key,
  cleaned_at timestamptz not null default now(),
  bytes_before bigint not null,
  bytes_after bigint not null,
  media_sha256 text not null,
  media_bytes bigint not null
);
grant select on public.sentinela_media_cleanup_log to authenticated;
grant all on public.sentinela_media_cleanup_log to service_role;
alter table public.sentinela_media_cleanup_log enable row level security;
create policy sentinela_media_cleanup_log_staff_read on public.sentinela_media_cleanup_log for select to authenticated using (public.fn_is_internal_staff());

alter table public.sentinela_backup_proof add column media_checked_at timestamptz, add column media_attempts integer not null default 0;

insert into public.sentinela_archive_control(key, value) values ('media_cleanup', '{"enabled": false}'), ('media_folder', '{}')
on conflict (key) do nothing;

-- Mídias antigas não são reenviadas a pasta nenhuma: a fila antiga fica parada e só entram mídias a partir do corte.
update public.sentinela_media_archive
   set next_attempt_at = null, locked_at = null, last_error = 'mídia anterior ao corte: sem reenvio; restauração pela cópia histórica do Drive', updated_at = now()
 where message_at < sentinela_archive.media_cutoff() and status in ('pending','failed','processing');

create or replace function sentinela_archive.enqueue_media(p_limit integer default 300)
returns integer language plpgsql set search_path to '' as $function$
declare n integer;
begin
  insert into public.sentinela_media_archive (message_row_id, stable_key, instance_name, group_jid, group_name, message_id, media_type, message_at, local_day, sender_name, transcript_status)
  select m.id, coalesce(m.group_jid, 'direto') || '|' || m.message_id || '|' || m.media_type || '|0', m.instance_name, m.group_jid, m.group_name,
         m.message_id, m.media_type, coalesce(m.message_ts, m.created_at),
         (coalesce(m.message_ts, m.created_at) at time zone 'America/Sao_Paulo')::date, m.sender_name,
         case when m.media_type = 'audio' then 'pending' else 'not_applicable' end
    from public.sentinela_group_messages m
   where m.media_type in ('image','video','audio','document','sticker') and m.message_id is not null
     and (coalesce(m.message_ts, m.created_at) >= sentinela_archive.media_cutoff() or m.created_at >= sentinela_archive.media_cutoff())
     and not exists (select 1 from public.sentinela_media_archive a
                      where a.stable_key = coalesce(m.group_jid, 'direto') || '|' || m.message_id || '|' || m.media_type || '|0')
   order by m.created_at desc
   limit least(greatest(p_limit, 1), 1000)
  on conflict (stable_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $function$;

-- Próximo arquivo (ou grupo de fragmentos) do Drive a reler para provar as mídias que ele contém.
create or replace function public.sentinela_restore_next(p_max_bytes bigint, p_recheck boolean default false)
returns jsonb language plpgsql set search_path to '' as $function$
declare
  cut timestamptz := sentinela_archive.media_cutoff();
  f public.sentinela_backup_proof;
  r public.sentinela_media_restore_proof;
  rid uuid; targets jsonb; i integer := 0;
begin
  if p_recheck then
    select p.* into r from public.sentinela_media_restore_proof p
      join public.sentinela_media_cleanup_log c on c.message_row_id = p.message_row_id
     where p.rechecked_at is null order by c.cleaned_at limit 1;
    if not found then return null; end if;
    return pg_catalog.jsonb_build_object('recheck', true, 'kind', r.source_kind,
      'files', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('drive_file_id', p.drive_file_id, 'expected_sha256', p.expected_sha256, 'bytes', p.bytes,
                  'fragment_offset', p.fragment_offset, 'fragment_next', p.fragment_next, 'is_last', p.is_last,
                  'row_ids', case when p.kind = 'jsonl' then pg_catalog.to_jsonb(p.row_ids) end) order by p.fragment_offset nulls first)
                  from public.sentinela_backup_proof p where p.drive_file_id = any(r.drive_file_ids)),
      'targets', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id', r.message_row_id, 'media_type', r.media_type, 'expected_sha256', r.media_sha256,
                  'message_id', (select m.message_id from public.sentinela_group_messages m where m.id = r.message_row_id))));
  end if;

  loop
    i := i + 1;
    exit when i > 300;
    select p.* into f from public.sentinela_backup_proof p
     where p.kind = 'jsonl' and p.ok and p.media_checked_at is null and p.media_attempts < 3 and coalesce(p.bytes, 0) <= p_max_bytes
     order by p.media_attempts, p.bytes desc nulls last limit 1;
    exit when not found;
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', m.id, 'media_type', m.media_type, 'message_id', m.message_id)) into targets
      from public.sentinela_group_messages m
     where m.id = any(f.row_ids) and m.media_type in ('image','video','audio','document','sticker')
       and m.created_at < cut and coalesce(m.message_ts, m.created_at) < cut
       and pg_catalog.pg_column_size(m.raw_payload) > 1500
       and not exists (select 1 from public.sentinela_media_restore_proof x where x.message_row_id = m.id);
    if targets is null then
      update public.sentinela_backup_proof set media_checked_at = now() where drive_file_id = f.drive_file_id;
      continue;
    end if;
    return pg_catalog.jsonb_build_object('recheck', false, 'kind', 'jsonl', 'targets', targets,
      'files', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('drive_file_id', f.drive_file_id, 'expected_sha256', f.expected_sha256, 'bytes', f.bytes, 'row_ids', pg_catalog.to_jsonb(f.row_ids))));
  end loop;

  for rid in
    select p.row_ids[1] from public.sentinela_backup_proof p where p.kind = 'fragment'
     group by 1
    having pg_catalog.bool_and(p.ok is true) and pg_catalog.bool_and(p.media_checked_at is null) and max(p.media_attempts) < 3 and sum(coalesce(p.bytes, 0)) <= p_max_bytes
     order by max(p.media_attempts), sum(coalesce(p.bytes, 0)) desc limit 300
  loop
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', m.id, 'media_type', m.media_type, 'message_id', m.message_id)) into targets
      from public.sentinela_group_messages m
     where m.id = rid and m.media_type in ('image','video','audio','document','sticker')
       and m.created_at < cut and coalesce(m.message_ts, m.created_at) < cut
       and pg_catalog.pg_column_size(m.raw_payload) > 1500
       and sentinela_archive.raw_proven(m.id)
       and not exists (select 1 from public.sentinela_media_restore_proof x where x.message_row_id = m.id);
    if targets is null then
      update public.sentinela_backup_proof set media_checked_at = now() where kind = 'fragment' and row_ids[1] = rid;
      continue;
    end if;
    return pg_catalog.jsonb_build_object('recheck', false, 'kind', 'fragment', 'targets', targets,
      'files', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('drive_file_id', p.drive_file_id, 'expected_sha256', p.expected_sha256, 'bytes', p.bytes,
                  'fragment_offset', p.fragment_offset, 'fragment_next', p.fragment_next, 'is_last', p.is_last) order by p.fragment_offset)
                  from public.sentinela_backup_proof p where p.kind = 'fragment' and p.row_ids[1] = rid));
  end loop;
  return null;
end $function$;
revoke all on function public.sentinela_restore_next(bigint, boolean) from public, anon, authenticated;
grant execute on function public.sentinela_restore_next(bigint, boolean) to service_role;

-- Hash e tamanho dos bytes de mídia que estão HOJE no registro, calculados no banco (o conteúdo não sai daqui).
create or replace function public.sentinela_restore_current(p_ids uuid[])
returns table(id uuid, message_id text, db_sha256 text, db_bytes bigint)
language plpgsql set search_path to '' as $function$
declare m record; raw bytea;
begin
  for m in select g.id, g.message_id, coalesce(g.raw_payload->'message'->>'base64', g.raw_payload->>'base64') as b64
             from public.sentinela_group_messages g where g.id = any(p_ids)
  loop
    id := m.id; message_id := m.message_id; db_sha256 := null; db_bytes := null;
    if m.b64 is not null and m.b64 <> '' then
      begin
        raw := pg_catalog.decode(m.b64, 'base64');
        db_sha256 := pg_catalog.encode(pg_catalog.sha256(raw), 'hex');
        db_bytes := pg_catalog.octet_length(raw);
      exception when others then db_sha256 := null;
      end;
    end if;
    return next;
  end loop;
end $function$;
revoke all on function public.sentinela_restore_current(uuid[]) from public, anon, authenticated;
grant execute on function public.sentinela_restore_current(uuid[]) to service_role;

-- Uma mídia antiga só pode ser reduzida com TODAS estas condições.
create or replace function sentinela_archive.is_media_cleanup_eligible(p_id uuid)
returns boolean language sql stable set search_path to '' as $function$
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
       -- áudio de lead identificado sem texto correspondente fica preservado
       and (m.media_type <> 'audio' or m.lead_id is null or nullif(pg_catalog.btrim(m.message_text), '') is not null
            or exists (select 1 from public.sentinela_media_archive a where a.message_row_id = m.id and a.transcript_status in ('done','no_speech','low_confidence'))))
$function$;

-- Reduz SOMENTE o campo volumoso da mídia (base64) do conteúdo bruto; todo o resto do JSON e da linha fica como está.
create or replace function sentinela_archive.media_cleanup_batch(p_execute boolean default false, p_limit integer default 20, p_max_bytes bigint default 157286400)
returns jsonb language plpgsql set search_path to '' as $function$
declare
  lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  cut timestamptz := sentinela_archive.media_cutoff();
  ctl jsonb;
  ids uuid[]; est bigint; n_sel integer;
  l_ids uuid[]; l_before bigint[]; n_lock integer; n_skip integer := 0;
  u_ids uuid[]; u_before bigint[]; u_after bigint[]; u_sha text[]; u_bytes bigint[]; n_upd integer; n_log integer;
begin
  if p_execute then
    select value into ctl from public.sentinela_archive_control where key = 'media_cleanup';
    if coalesce(ctl->>'enabled', 'false') <> 'true' or ctl->>'paused_reason' is not null then
      return pg_catalog.jsonb_build_object('blocked', true, 'reason', coalesce(ctl->>'paused_reason', 'limpeza de mídias desligada'), 'cleaned', 0);
    end if;
    if not pg_catalog.pg_try_advisory_xact_lock(30045) then
      return pg_catalog.jsonb_build_object('busy', true, 'cleaned', 0);
    end if;
  end if;

  select pg_catalog.array_agg(s.id), coalesce(sum(s.b), 0) into ids, est
    from (select c.id, c.b, sum(c.b) over (order by c.ord, c.id) as run, row_number() over (order by c.ord, c.id) as rn
            from (select m.id, pg_catalog.pg_column_size(m.raw_payload)::bigint as b, r.verified_at as ord
                    from public.sentinela_media_restore_proof r
                    join public.sentinela_group_messages m on m.id = r.message_row_id
                   where r.ok and r.skip_reason is null
                     and not exists (select 1 from public.sentinela_media_cleanup_log c where c.message_row_id = r.message_row_id)
                     and sentinela_archive.is_media_cleanup_eligible(m.id)) c) s
   where s.rn <= lim and (s.rn = 1 or s.run <= p_max_bytes);
  n_sel := coalesce(pg_catalog.cardinality(ids), 0);
  if not p_execute or n_sel = 0 then
    return pg_catalog.jsonb_build_object('dry_run', not p_execute, 'selected', n_sel, 'bytes_selected', est, 'cleaned', 0);
  end if;

  begin
    perform pg_catalog.set_config('lock_timeout', '2s', true);
    -- 1. trava só o que estiver livre; linha em uso por outra sessão fica para a próxima rodada
    select pg_catalog.array_agg(s.id), pg_catalog.array_agg(s.b) into l_ids, l_before
      from (select m.id, pg_catalog.pg_column_size(m.raw_payload)::bigint as b
              from public.sentinela_group_messages m where m.id = any(ids) order by m.id for update of m skip locked) s;
    n_lock := coalesce(pg_catalog.cardinality(l_ids), 0);

    -- 2. sem ganho real (o restante do conteúdo é quase do tamanho atual): marca e deixa intacta
    with src as (select t.id, t.b from unnest(l_ids, l_before) as t(id, b)),
         small as (select src.id from src join public.sentinela_group_messages m on m.id = src.id
                    where pg_catalog.pg_column_size((m.raw_payload #- '{message,base64}') - 'base64') + 512 >= src.b * 0.9),
         mark as (update public.sentinela_media_restore_proof r set skip_reason = 'redução sem ganho' from small where r.message_row_id = small.id returning r.message_row_id)
    select count(*) into n_skip from mark;
    if n_skip > 0 then
      select pg_catalog.array_agg(t.id), pg_catalog.array_agg(t.b) into l_ids, l_before
        from unnest(l_ids, l_before) as t(id, b)
       where not exists (select 1 from public.sentinela_media_restore_proof r where r.message_row_id = t.id and r.skip_reason is not null);
      n_lock := coalesce(pg_catalog.cardinality(l_ids), 0);
    end if;

    if n_lock > 0 then
      -- 3. reduz com a elegibilidade reconferida e com o hash dos bytes atuais igual ao da prova
      with src as (select t.id, t.b from unnest(l_ids, l_before) as t(id, b)),
      upd as (
        update public.sentinela_group_messages m
           set raw_payload = pg_catalog.jsonb_set((m.raw_payload #- '{message,base64}') - 'base64', '{sentinela_midia_removida}',
                 pg_catalog.jsonb_build_object('sha256', r.media_sha256, 'bytes', r.media_bytes, 'copia', r.source_kind,
                   'arquivos_drive', pg_catalog.to_jsonb(r.drive_file_ids), 'removida_em', now()), true)
          from src join public.sentinela_media_restore_proof r on r.message_row_id = src.id
         where m.id = src.id and m.created_at < cut and coalesce(m.message_ts, m.created_at) < cut
           and sentinela_archive.is_media_cleanup_eligible(m.id)
           and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(coalesce(m.raw_payload->'message'->>'base64', m.raw_payload->>'base64'), 'base64')), 'hex') = r.media_sha256
        returning m.id, src.b as before, pg_catalog.pg_column_size(m.raw_payload)::bigint as after, r.media_sha256, r.media_bytes)
      select pg_catalog.array_agg(upd.id), pg_catalog.array_agg(upd.before), pg_catalog.array_agg(upd.after), pg_catalog.array_agg(upd.media_sha256), pg_catalog.array_agg(upd.media_bytes)
        into u_ids, u_before, u_after, u_sha, u_bytes from upd;
      n_upd := coalesce(pg_catalog.cardinality(u_ids), 0);

      -- 4. valida antes de registrar
      if n_upd <> n_lock then
        raise exception 'divergência: % travadas, % válidas na reconferência', n_lock, n_upd;
      end if;
      if exists (select 1 from unnest(u_before, u_after) as t(b, a) where t.a is null or t.a >= t.b) then
        raise exception 'divergência: redução não confirmada em ao menos uma linha';
      end if;
      if exists (select 1 from public.sentinela_group_messages m where m.id = any(u_ids)
                  and (m.raw_payload->'message' ? 'base64' or m.raw_payload ? 'base64' or m.raw_payload->'sentinela_midia_removida'->>'sha256' is null)) then
        raise exception 'divergência: conteúdo final fora do esperado';
      end if;

      -- 5. registra somente as linhas realmente reduzidas
      insert into public.sentinela_media_cleanup_log (message_row_id, bytes_before, bytes_after, media_sha256, media_bytes)
      select t.id, t.b, t.a, t.s, t.n from unnest(u_ids, u_before, u_after, u_sha, u_bytes) as t(id, b, a, s, n);
      get diagnostics n_log = row_count;
      if n_log <> n_upd then
        raise exception 'divergência: % reduzidas, % registradas', n_upd, n_log;
      end if;
    end if;
  exception when others then
    update public.sentinela_archive_control
       set value = value || pg_catalog.jsonb_build_object('paused_reason', sqlerrm, 'paused_at', now()), updated_at = now()
     where key = 'media_cleanup';
    return pg_catalog.jsonb_build_object('paused', true, 'reason', sqlerrm, 'cleaned', 0);
  end;

  return pg_catalog.jsonb_build_object('cleaned', coalesce(n_upd, 0), 'in_use_skipped', n_sel - n_lock - n_skip, 'no_gain_skipped', n_skip,
    'bytes_before', (select coalesce(sum(x), 0) from unnest(u_before) as x),
    'bytes_after', (select coalesce(sum(x), 0) from unnest(u_after) as x));
end $function$;

-- Situação das mídias antigas por tipo, com a causa de cada preservação (não lê o conteúdo).
create or replace function sentinela_archive.media_cleanup_report()
returns jsonb language sql stable set search_path to '' as $function$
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
             and not exists (select 1 from public.sentinela_media_archive a where a.message_row_id = m.id and a.transcript_status in ('done','no_speech','low_confidence')) then 'audio_de_lead_sem_transcricao'
        when m.lead_id is not null and not exists (select 1 from public.sentinela_timeline_log t where t.message_row_id = m.id and t.status in ('logged','skipped')) then 'timeline_do_lead_pendente'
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

create or replace function sentinela_archive.dispatch_media()
returns jsonb language plpgsql set search_path to '' as $function$
declare
  ctl jsonb;
  dispatch_key text;
  enq integer;
  requeued integer;
  clean jsonb;
  mclean jsonb;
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
    select value into ctl from public.sentinela_archive_control where key = 'media_cleanup';
    if ctl->>'enabled' = 'true' and ctl->>'paused_reason' is null then
      mclean := sentinela_archive.media_cleanup_batch(true, 20);
    end if;
    select decrypted_secret into dispatch_key from vault.decrypted_secrets where name = 'sentinela_drive_archive_worker_key';
    if dispatch_key is null then return pg_catalog.jsonb_build_object('skipped', 'no_key', 'enqueued', enq); end if;
    select net.http_post(
      url := 'https://okeogjgqijbfkudfjadz.supabase.co/functions/v1/sentinela-media-archive',
      headers := pg_catalog.jsonb_build_object('Content-Type', 'application/json', 'x-sentinela-archive-key', dispatch_key),
      body := '{}'::jsonb,
      timeout_milliseconds := 140000
    ) into request_id;
    return pg_catalog.jsonb_build_object('enqueued', enq, 'requeued', requeued, 'request', request_id, 'cleanup', clean, 'media_cleanup', mclean);
  exception when others then
    update public.sentinela_archive_control
       set value = value || pg_catalog.jsonb_build_object('last_error', sqlerrm, 'last_error_at', now()), updated_at = now()
     where key = 'media_archive';
    return pg_catalog.jsonb_build_object('error', sqlerrm);
  end;
end $function$;