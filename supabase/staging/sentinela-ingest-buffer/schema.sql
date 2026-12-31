-- ESTÁGIO (não aplicado em produção): fila durável da captura do Sentinela, uma linha por mensagem.
-- Independente de public.sentinela_group_messages: guardar um aviso nunca espera um bloqueio daquela tabela.
-- Uma linha só é fechada depois de o BANCO conferir que a mensagem existe (instância exata + ID + conteúdo);
-- resposta 200 do receptor e contagens nunca fecham nada. Só o serviço acessa. Nenhuma chave de acesso é guardada.
create table public.sentinela_ingest_buffer (
  id                 bigint generated always as identity primary key,
  status             text        not null default 'pending' check (status in ('pending','delivered','excluded','quarantine','dead')),
  reason             text,
  instance_received  text        not null,
  canonical_instance text,                              -- nome exato em sentinela_instances; nulo quando não confirmado
  message_id         text,
  remote_jid         text,
  content_sha        text        not null,              -- sha256 do conteúdo da mensagem: variantes do mesmo ID não se confundem
  envelope           jsonb,                             -- aviso sem chaves de acesso; sai só após conferência ou exclusão comprovada
  item_is_envelope   boolean     not null default false,
  payload_bytes      integer     not null default 0,
  proof              text        not null default 'none',
  attempts           integer     not null default 0,
  sends              integer     not null default 0,
  lease_token        uuid,
  lease_until        timestamptz,
  next_at            timestamptz not null default now(),
  last_note          text,
  verified_how       text,
  legacy_state       text        not null default 'pending' check (legacy_state in ('pending','done')),
  received_at        timestamptz not null default now(),
  settled_at         timestamptz,
  constraint sentinela_ingest_buffer_keeps_content check (status in ('delivered','excluded') or envelope is not null)
);
create unique index sentinela_ingest_buffer_key on public.sentinela_ingest_buffer
  (coalesce(canonical_instance, '?' || instance_received), coalesce(message_id, ''), content_sha);
create index sentinela_ingest_buffer_due on public.sentinela_ingest_buffer (next_at, id) where status = 'pending';
create index sentinela_ingest_buffer_open on public.sentinela_ingest_buffer (status) where status in ('pending','quarantine','dead');
create index sentinela_ingest_buffer_old on public.sentinela_ingest_buffer (settled_at) where status in ('delivered','excluded');

revoke all on public.sentinela_ingest_buffer from public, anon, authenticated;
grant select, insert, update, delete on public.sentinela_ingest_buffer to service_role;
alter table public.sentinela_ingest_buffer enable row level security;

create function public.sentinela_buffer_norm(p text) returns text language sql immutable as
$$ select regexp_replace(lower(coalesce(p,'')), '[\s_-]', '', 'g') $$;

create function public.sentinela_buffer_note(p text) returns text language sql immutable as
$$ select case when p is null then null when p ~ '^[a-z0-9_:. -]{1,80}$' then p else 'nota_invalida' end $$;

-- Conferência de uma linha contra a tabela do Sentinela. Não confia em nada que o receptor respondeu.
--  exact: mesma instância, mesmo ID, mesma conversa e conteúdo idêntico
--  covered: registro já existente com tudo o que este aviso traz
--  variant: o ID existe, mas com conteúdo diferente (ex.: mídia que chegou depois)
--  monitoring_off: exclusão comprovada na configuração do grupo
--  missing: não está na tabela
create function public.sentinela_buffer_verify(b public.sentinela_ingest_buffer) returns text
language plpgsql stable set search_path = public as $$
declare v jsonb := case when b.item_is_envelope then b.envelope else b.envelope -> 'data' end;
begin
  if b.canonical_instance is null or b.envelope is null or v is null then return 'unknown'; end if;
  if b.message_id is null then
    if exists (select 1 from public.sentinela_group_messages m where m.instance_name = b.canonical_instance and m.message_id is null
                and m.group_jid = b.remote_jid and m.raw_payload = v) then return 'exact'; end if;
    return 'missing';
  end if;
  if exists (select 1 from public.sentinela_group_messages m where m.instance_name = b.canonical_instance and m.message_id = b.message_id
              and m.group_jid = b.remote_jid and m.raw_payload = v) then return 'exact'; end if;
  if exists (select 1 from public.sentinela_group_messages m where m.instance_name = b.canonical_instance and m.message_id = b.message_id
              and m.group_jid = b.remote_jid and m.raw_payload @> v) then return 'covered'; end if;
  if exists (select 1 from public.sentinela_group_messages m where m.instance_name = b.canonical_instance and m.message_id = b.message_id) then return 'variant'; end if;
  if exists (select 1 from public.wa_groups g join public.sentinela_config c on c.group_id = g.id
              where g.group_jid = b.remote_jid and c.monitoring_active is false) then return 'monitoring_off'; end if;
  return 'missing';
end $$;

-- A conferência não pode ficar presa quando a tabela do Sentinela está bloqueada: devolve "blocked" e a linha continua pendente.
create function public.sentinela_buffer_check(b public.sentinela_ingest_buffer) returns text
language plpgsql set search_path = public as $$
begin
  perform set_config('lock_timeout', '1500ms', true);
  return public.sentinela_buffer_verify(b);
exception when lock_not_available or query_canceled then return 'blocked';
end $$;

-- Aplica o resultado da conferência. Só "exact", "covered" e exclusão comprovada retiram o conteúdo da fila.
create function public.sentinela_buffer_close(p_id bigint, p_how text, p_note text, p_max_attempts integer) returns text
language plpgsql set search_path = public as $$
declare v text;
begin
  update public.sentinela_ingest_buffer b set
    status = case when p_how in ('exact','covered') then 'delivered'
                  when p_how = 'monitoring_off' then 'excluded'
                  when p_how = 'variant' then 'quarantine'
                  when p_how <> 'blocked' and b.attempts >= p_max_attempts then 'dead'
                  else 'pending' end,
    reason = case when p_how = 'monitoring_off' then 'monitoring_off' when p_how = 'variant' then 'variante_de_conteudo'
                  when p_how <> 'blocked' and p_how not in ('exact','covered') and b.attempts >= p_max_attempts then 'limite_de_tentativas' else b.reason end,
    envelope = case when p_how in ('exact','covered','monitoring_off') then null else b.envelope end,
    verified_how = case when p_how in ('exact','covered','monitoring_off') then p_how else b.verified_how end,
    settled_at = case when p_how in ('exact','covered','monitoring_off') then now() else b.settled_at end,
    next_at = case when p_how = 'blocked' then now() + interval '15 seconds'
                   else now() + make_interval(secs => least(30 * power(2, least(b.attempts, 10) - 1), 900)::integer) end,
    last_note = case when p_how = 'blocked' then 'tabela_bloqueada' else coalesce(public.sentinela_buffer_note(p_note), p_how) end,
    lease_token = null, lease_until = null
  where b.id = p_id and b.status = 'pending'
  returning b.status into v;
  return coalesce(v, 'ignored');
end $$;

-- Guarda as mensagens de um aviso antes de confirmar o recebimento. Tudo ou nada: se não couber, nada é gravado e o chamador responde 503.
-- Repetição idêntica não cria linha; variante de conteúdo do mesmo ID cria linha própria.
create function public.sentinela_buffer_enqueue(
  p_items jsonb, p_proof text default 'none', p_lease_seconds integer default 60,
  p_max_rows integer default 20000, p_max_bytes bigint default 1073741824
) returns jsonb language plpgsql set search_path = public as $$
declare it jsonb; env jsonb; item jsonb; self boolean; canon text; held text; recv text; sha text; sz integer;
        n bigint; bytes bigint; r record; v_id bigint; tok uuid; res jsonb := '[]'::jsonb; ids bigint[] := '{}'; legacy boolean := false;
        cred text[] := array['apikey','apiKey','api_key','token','authorization','Authorization'];
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'sentinela_buffer: aviso vazio' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('public.sentinela_ingest_buffer')); -- limite e chave única valem também para avisos simultâneos
  select count(*), coalesce(sum(payload_bytes), 0) into n, bytes from public.sentinela_ingest_buffer where status in ('pending','quarantine','dead');
  for it in select * from jsonb_array_elements(p_items) loop
    env := it -> 'envelope'; recv := it ->> 'instance_received'; canon := it ->> 'canonical_instance'; held := it ->> 'held_reason';
    self := coalesce((it ->> 'item_is_envelope')::boolean, false);
    if env is null or jsonb_typeof(env) <> 'object' or coalesce(recv, '') = '' then
      raise exception 'sentinela_buffer: aviso incompleto' using errcode = '22023';
    end if;
    if env ?| cred or (jsonb_typeof(env -> 'instance') = 'object' and (env -> 'instance') ?| cred) then
      raise exception 'sentinela_buffer: aviso com chave de acesso' using errcode = '22023';
    end if;
    item := case when self then env else env -> 'data' end;
    if item is null then raise exception 'sentinela_buffer: aviso sem mensagem' using errcode = '22023'; end if;
    if held is null then
      if canon is null or not exists (select 1 from public.sentinela_instances s where s.instance_name = canon and s.active) then
        held := 'instancia_nao_confirmada'; canon := null;
      elsif (select count(*) from public.sentinela_instances s where s.active and public.sentinela_buffer_norm(s.instance_name) = public.sentinela_buffer_norm(canon)) > 1 then
        held := 'instancia_ambigua'; canon := null;
      end if;
    else canon := null;
    end if;
    sha := encode(sha256(convert_to(item::text, 'UTF8')), 'hex');
    select b.id, b.status, b.legacy_state into r from public.sentinela_ingest_buffer b
     where coalesce(b.canonical_instance, '?' || b.instance_received) = coalesce(canon, '?' || recv)
       and coalesce(b.message_id, '') = coalesce(it ->> 'message_id', '') and b.content_sha = sha;
    if found then
      res := res || jsonb_build_object('id', r.id, 'state', 'duplicate', 'status', r.status);
      ids := ids || r.id; legacy := legacy or r.legacy_state = 'pending';
      continue;
    end if;
    sz := octet_length(env::text);
    if n + 1 > p_max_rows or bytes + sz > p_max_bytes then
      raise exception 'sentinela_buffer: fila cheia' using errcode = '53400';
    end if;
    tok := case when held is null then gen_random_uuid() end;
    insert into public.sentinela_ingest_buffer (status, reason, instance_received, canonical_instance, message_id, remote_jid, content_sha,
        envelope, item_is_envelope, payload_bytes, proof, attempts, sends, lease_token, lease_until)
    values (case when held is null then 'pending' else 'quarantine' end, held, recv, canon, it ->> 'message_id', it ->> 'remote_jid', sha,
        env, self, sz, coalesce(public.sentinela_buffer_note(p_proof), 'none'), case when held is null then 1 else 0 end, case when held is null then 1 else 0 end,
        tok, case when held is null then now() + make_interval(secs => greatest(p_lease_seconds, 1)) end)
    returning id into v_id;
    n := n + 1; bytes := bytes + sz; ids := ids || v_id; legacy := true;
    res := res || jsonb_build_object('id', v_id, 'state', case when held is null then 'new' else 'held' end, 'lease_token', tok, 'reason', held);
  end loop;
  return jsonb_build_object('items', res, 'ids', to_jsonb(ids), 'legacy_needed', legacy);
end $$;

-- Depois de uma tentativa de entrega (com sucesso ou não): o banco confere e decide. Só a reserva atual age.
create function public.sentinela_buffer_settle(p_id bigint, p_token uuid, p_note text default null, p_max_attempts integer default 60)
returns text language plpgsql set search_path = public as $$
declare b public.sentinela_ingest_buffer;
begin
  select * into b from public.sentinela_ingest_buffer where id = p_id and status = 'pending' and lease_token = p_token for update;
  if not found then return 'ignored'; end if;
  return public.sentinela_buffer_close(b.id, public.sentinela_buffer_check(b), p_note, p_max_attempts);
end $$;

-- Reserva pendentes para reenvio. Antes de reenviar, confere se a mensagem já está salva (gravação que terminou depois do tempo limite).
-- Mensagem sem ID nunca é reenviada (poderia duplicar): só é conferida; sem confirmação, vai para quarentena com o conteúdo.
create function public.sentinela_buffer_claim(p_limit integer default 10, p_lease_seconds integer default 120, p_max_attempts integer default 60)
returns table (id bigint, envelope jsonb, lease_token uuid) language plpgsql set search_path = public as $$
declare b public.sentinela_ingest_buffer; how text; tok uuid;
begin
  for b in select * from public.sentinela_ingest_buffer x
            where x.status = 'pending' and x.next_at <= now() and (x.lease_until is null or x.lease_until < now())
            order by x.next_at, x.id limit least(greatest(p_limit, 1), 50) for update skip locked loop
    how := public.sentinela_buffer_check(b);
    if how in ('exact','covered','variant','monitoring_off','blocked') then
      perform public.sentinela_buffer_close(b.id, how, case when how = 'blocked' then null else 'conferido_antes_do_reenvio' end, p_max_attempts);
      continue;
    end if;
    if b.message_id is null and b.sends >= 1 then
      update public.sentinela_ingest_buffer x set attempts = x.attempts + 1, lease_token = null, lease_until = null,
             status = case when x.attempts + 1 >= 5 then 'quarantine' else 'pending' end,
             reason = case when x.attempts + 1 >= 5 then 'sem_id_nao_confirmada' else x.reason end,
             next_at = now() + interval '60 seconds', last_note = 'sem_id_aguardando_conferencia'
       where x.id = b.id;
      continue;
    end if;
    tok := gen_random_uuid();
    update public.sentinela_ingest_buffer x set attempts = x.attempts + 1, sends = x.sends + 1, lease_token = tok,
           lease_until = now() + make_interval(secs => greatest(p_lease_seconds, 1)) where x.id = b.id;
    id := b.id; envelope := b.envelope; lease_token := tok; return next;
  end loop;
end $$;

-- O handler legado recebeu o aviso: uma repetição do provedor não o aciona de novo.
create function public.sentinela_buffer_legacy_done(p_ids bigint[]) returns integer language plpgsql set search_path = public as $$
declare n integer;
begin
  update public.sentinela_ingest_buffer set legacy_state = 'done' where id = any(p_ids) and legacy_state = 'pending';
  get diagnostics n = row_count; return n;
end $$;

-- Decisão explícita de quem opera: devolve uma linha em quarentena ou "dead" à fila. Não existe função de descarte.
create function public.sentinela_buffer_release(p_id bigint, p_note text) returns boolean language plpgsql set search_path = public as $$
declare n integer;
begin
  update public.sentinela_ingest_buffer set status = 'pending', attempts = 0, sends = 0, next_at = now(), lease_token = null, lease_until = null,
         last_note = coalesce(public.sentinela_buffer_note(p_note), 'liberado')
   where id = p_id and status in ('quarantine','dead') and canonical_instance is not null;
  get diagnostics n = row_count; return n = 1;
end $$;

-- Remove só comprovantes já conferidos (entregue ou exclusão comprovada) e antigos. Pendente, quarentena e "dead" nunca saem.
create function public.sentinela_buffer_prune(p_keep_days integer default 7, p_limit integer default 500)
returns integer language plpgsql set search_path = public as $$
declare n integer;
begin
  with d as (select id from public.sentinela_ingest_buffer
              where status in ('delivered','excluded') and settled_at < now() - make_interval(days => greatest(p_keep_days, 1))
              order by settled_at limit least(greatest(p_limit, 1), 5000) for update skip locked)
  delete from public.sentinela_ingest_buffer b using d where b.id = d.id;
  get diagnostics n = row_count; return n;
end $$;

-- Conferência esperado x gravado. "unresolved" > 0 ou "delivered_now_missing" > 0 significa que ainda há algo a resolver.
create function public.sentinela_buffer_report() returns jsonb language sql stable set search_path = public as $$
  with b as (select * from public.sentinela_ingest_buffer)
  select jsonb_build_object(
    'expected',   (select count(*) from b),
    'delivered',  (select count(*) from b where status = 'delivered'),
    'delivered_exact',   (select count(*) from b where status = 'delivered' and verified_how = 'exact'),
    'delivered_covered', (select count(*) from b where status = 'delivered' and verified_how = 'covered'),
    'excluded',   (select count(*) from b where status = 'excluded'),
    'pending',    (select count(*) from b where status = 'pending'),
    'quarantine', (select count(*) from b where status = 'quarantine'),
    'dead',       (select count(*) from b where status = 'dead'),
    'unresolved', (select count(*) from b where status in ('pending','quarantine','dead')),
    'quarantine_reasons', (select coalesce(jsonb_object_agg(reason, c), '{}'::jsonb) from (select coalesce(reason,'?') reason, count(*) c from b where status = 'quarantine' group by 1) q),
    'open_bytes', (select coalesce(sum(payload_bytes), 0) from b where status in ('pending','quarantine','dead')),
    'oldest_open_seconds', (select coalesce(extract(epoch from now() - min(received_at))::integer, 0) from b where status in ('pending','quarantine','dead')),
    'legacy_pending', (select count(*) from b where legacy_state = 'pending'),
    'delivered_without_id', (select count(*) from b where status = 'delivered' and message_id is null),
    'delivered_now_missing', (select count(*) from b where status = 'delivered' and message_id is not null and not exists (
        select 1 from public.sentinela_group_messages m where m.instance_name = b.canonical_instance and m.message_id = b.message_id)));
$$;

do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'sentinela\_buffer\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
