-- ESTÁGIO (não aplicado em produção): fila durável dos avisos do Sentinela, independente de
-- public.sentinela_group_messages. Um bloqueio exclusivo naquela tabela não bloqueia nada daqui.
-- Só o serviço acessa. Nenhum segredo é guardado: o chamador remove a chave da instância antes de gravar.
create table public.sentinela_ingest_buffer (
  id            bigint generated always as identity primary key,
  instance_name text        not null,
  event_key     text        not null,
  message_ids   text[]      not null default '{}',
  payload       jsonb,                              -- apagado quando a entrega é confirmada
  payload_bytes integer     not null default 0,
  proof         text        not null default 'none',
  status        text        not null default 'pending' check (status in ('pending','delivered','dead')),
  attempts      integer     not null default 0,
  lease_token   uuid,
  lease_until   timestamptz,
  next_at       timestamptz not null default now(),
  last_error    text,
  saved_ids     text[],
  skipped       integer     not null default 0,
  received_at   timestamptz not null default now(),
  delivered_at  timestamptz,
  constraint sentinela_ingest_buffer_event unique (instance_name, event_key),
  constraint sentinela_ingest_buffer_payload check (status = 'delivered' or payload is not null)
);
create index sentinela_ingest_buffer_due on public.sentinela_ingest_buffer (next_at, id) where status = 'pending';
create index sentinela_ingest_buffer_old on public.sentinela_ingest_buffer (delivered_at) where status = 'delivered';

revoke all on public.sentinela_ingest_buffer from public, anon, authenticated;
grant select, insert, update, delete on public.sentinela_ingest_buffer to service_role;
alter table public.sentinela_ingest_buffer enable row level security;

-- Guarda o aviso antes de confirmar o recebimento. Repetição do mesmo aviso não cria outra linha.
-- A linha nova já sai reservada (lease) para a entrega imediata; a rotina de reenvio só a pega se a reserva vencer.
create function public.sentinela_buffer_enqueue(
  p_instance text, p_event_key text, p_message_ids text[], p_payload jsonb, p_proof text default 'none',
  p_lease_seconds integer default 60, p_max_pending integer default 20000, p_max_bytes bigint default 1073741824
) returns jsonb language plpgsql set search_path = public as $$
declare v_id bigint; v_tok uuid := gen_random_uuid(); v_n bigint; v_b bigint; r record;
begin
  if coalesce(p_instance,'') = '' or coalesce(p_event_key,'') = '' or p_payload is null then
    raise exception 'sentinela_buffer: aviso incompleto' using errcode = '22023';
  end if;
  if p_payload ?| array['apikey','apiKey','token'] then
    raise exception 'sentinela_buffer: aviso com chave de acesso' using errcode = '22023';
  end if;
  select count(*), coalesce(sum(payload_bytes),0) into v_n, v_b from public.sentinela_ingest_buffer where status <> 'delivered';
  if v_n >= p_max_pending or v_b >= p_max_bytes then
    raise exception 'sentinela_buffer: fila cheia (% avisos, % bytes)', v_n, v_b using errcode = '53400';
  end if;
  insert into public.sentinela_ingest_buffer (instance_name, event_key, message_ids, payload, payload_bytes, proof, attempts, lease_token, lease_until)
  values (p_instance, p_event_key, coalesce(p_message_ids,'{}'), p_payload, octet_length(p_payload::text), coalesce(p_proof,'none'),
          1, v_tok, now() + make_interval(secs => greatest(p_lease_seconds, 1)))
  on conflict (instance_name, event_key) do nothing returning id into v_id;
  if v_id is not null then return jsonb_build_object('id', v_id, 'state', 'new', 'lease_token', v_tok); end if;
  select id, status into r from public.sentinela_ingest_buffer where instance_name = p_instance and event_key = p_event_key;
  return jsonb_build_object('id', r.id, 'state', case r.status when 'delivered' then 'already_delivered' else 'duplicate' end);
end $$;

-- Reserva avisos pendentes para reenvio. Duas rotinas ao mesmo tempo nunca recebem o mesmo aviso.
create function public.sentinela_buffer_claim(p_limit integer default 10, p_lease_seconds integer default 120)
returns table (id bigint, instance_name text, event_key text, payload jsonb, attempts integer, lease_token uuid)
language plpgsql set search_path = public as $$
begin
  return query
  with c as (
    select b.id from public.sentinela_ingest_buffer b
    where b.status = 'pending' and b.next_at <= now() and (b.lease_until is null or b.lease_until < now())
    order by b.next_at, b.id limit least(greatest(p_limit, 1), 50) for update skip locked
  )
  update public.sentinela_ingest_buffer b
     set attempts = b.attempts + 1, lease_token = gen_random_uuid(),
         lease_until = now() + make_interval(secs => greatest(p_lease_seconds, 1))
    from c where b.id = c.id
  returning b.id, b.instance_name, b.event_key, b.payload, b.attempts, b.lease_token;
end $$;

-- Confirma a entrega: só quem tem a reserva atual confirma. O conteúdo sai da fila; a chave e os IDs ficam para conferência.
create function public.sentinela_buffer_done(p_id bigint, p_token uuid, p_saved_ids text[] default '{}', p_skipped integer default 0)
returns boolean language plpgsql set search_path = public as $$
declare n integer;
begin
  update public.sentinela_ingest_buffer
     set status = 'delivered', delivered_at = now(), payload = null, lease_token = null, lease_until = null,
         last_error = null, saved_ids = coalesce(p_saved_ids,'{}'), skipped = coalesce(p_skipped,0)
   where id = p_id and status = 'pending' and lease_token = p_token;
  get diagnostics n = row_count; return n = 1;
end $$;

-- Entrega falhou: devolve à fila com espera crescente (30 s dobrando até 15 min). Depois do limite fica "dead", com o conteúdo guardado.
create function public.sentinela_buffer_fail(p_id bigint, p_token uuid, p_error text, p_max_attempts integer default 60)
returns text language plpgsql set search_path = public as $$
declare v text;
begin
  update public.sentinela_ingest_buffer b
     set status = case when b.attempts >= p_max_attempts then 'dead' else 'pending' end,
         next_at = now() + make_interval(secs => least(30 * power(2, least(b.attempts, 10) - 1), 900)::integer),
         lease_token = null, lease_until = null, last_error = left(coalesce(p_error,''), 500)
   where b.id = p_id and b.status = 'pending' and b.lease_token = p_token
  returning b.status into v;
  return coalesce(v, 'ignored');
end $$;

-- Remove só comprovantes de entregas confirmadas e antigas. Pendentes e "dead" nunca são removidos.
create function public.sentinela_buffer_prune(p_keep_days integer default 7, p_limit integer default 500)
returns integer language plpgsql set search_path = public as $$
declare n integer;
begin
  with d as (select id from public.sentinela_ingest_buffer
              where status = 'delivered' and delivered_at < now() - make_interval(days => greatest(p_keep_days, 1))
              order by delivered_at limit least(greatest(p_limit, 1), 5000) for update skip locked)
  delete from public.sentinela_ingest_buffer b using d where b.id = d.id;
  get diagnostics n = row_count; return n;
end $$;

-- Conferência por instância + ID da mensagem: toda mensagem que a fila diz ter entregue precisa existir na tabela do Sentinela.
create function public.sentinela_buffer_report() returns jsonb language sql stable set search_path = public as $$
  with b as (select * from public.sentinela_ingest_buffer),
  s as (select b.instance_name, u.mid from b cross join lateral unnest(b.saved_ids) u(mid) where b.status = 'delivered'),
  miss as (select count(*) n from s where not exists (
      select 1 from public.sentinela_group_messages m
       where m.message_id = s.mid
         and regexp_replace(lower(m.instance_name), '[\s_-]', '', 'g') = regexp_replace(lower(s.instance_name), '[\s_-]', '', 'g')))
  select jsonb_build_object(
    'pending',   (select count(*) from b where status = 'pending'),
    'dead',      (select count(*) from b where status = 'dead'),
    'delivered', (select count(*) from b where status = 'delivered'),
    'pending_bytes', (select coalesce(sum(payload_bytes),0) from b where status <> 'delivered'),
    'oldest_pending_seconds', (select coalesce(extract(epoch from now() - min(received_at))::integer, 0) from b where status <> 'delivered'),
    'max_attempts', (select coalesce(max(attempts),0) from b where status <> 'delivered'),
    'saved_ids', (select count(*) from s),
    'saved_ids_missing', (select n from miss));
$$;

do $$ declare f text; begin
  foreach f in array array[
    'sentinela_buffer_enqueue(text,text,text[],jsonb,text,integer,integer,bigint)','sentinela_buffer_claim(integer,integer)',
    'sentinela_buffer_done(bigint,uuid,text[],integer)','sentinela_buffer_fail(bigint,uuid,text,integer)',
    'sentinela_buffer_prune(integer,integer)','sentinela_buffer_report()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
