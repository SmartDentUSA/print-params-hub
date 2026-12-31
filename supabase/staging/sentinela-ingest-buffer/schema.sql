-- ESTÁGIO (não aplicado em produção): fila durável da captura do Sentinela.
-- Duas tabelas, independentes de public.sentinela_group_messages (guardar um aviso nunca espera um bloqueio daquela tabela):
--   sentinela_ingest_event  : um registro por aviso (corpo sem chaves de acesso) e a reserva do caminho de leads (handler legado)
--   sentinela_ingest_buffer : uma linha por mensagem do aviso, com a decisão tomada NO INGRESSO e a evidência dela
-- Regras: quem decide é o banco, numa única transação, lendo a configuração naquele instante. Uma linha só é fechada depois de
-- o banco conferir que a mensagem existe (instância exata + ID + conversa + conteúdo). Exclusão só com evidência no ingresso;
-- o que muda depois (monitoramento ou captura desligados) vai para quarentena com o conteúdo. Não existe função de descarte.
-- Só o serviço acessa, e só com origem comprovada. Nenhuma chave de acesso é guardada.
create table public.sentinela_ingest_event (
  id            bigint generated always as identity primary key,
  event_sha     text        not null unique,           -- sha256 do corpo sem chaves: repetição idêntica do provedor cai no mesmo registro
  body          jsonb,                                 -- sai só depois de o caminho de leads confirmar
  body_bytes    integer     not null default 0,
  proof         text        not null,
  legacy_state  text        not null default 'reserved' check (legacy_state in ('reserved','sending','done','ambiguous','released')),
  legacy_token  uuid,
  legacy_until  timestamptz,
  legacy_calls  integer     not null default 0,
  legacy_note   text,
  replays       integer     not null default 0,
  received_at   timestamptz not null default now(),
  legacy_at     timestamptz,
  constraint sentinela_ingest_event_keeps_body check (legacy_state = 'done' or body is not null)
);
create index sentinela_ingest_event_open on public.sentinela_ingest_event (legacy_state, legacy_until) where legacy_state <> 'done';

create table public.sentinela_ingest_buffer (
  id                 bigint generated always as identity primary key,
  event_id           bigint,
  status             text        not null default 'pending' check (status in ('pending','delivered','excluded','quarantine','dead')),
  reason             text,
  instance_received  text,                              -- como veio no aviso; nulo quando o aviso não trouxe nome
  canonical_instance text,                              -- nome exato em sentinela_instances; nulo quando não confirmado
  message_id         text,
  remote_jid         text,
  content_sha        text        not null,              -- sha256 do conteúdo da mensagem: variantes do mesmo ID não se confundem
  envelope           jsonb,                             -- aviso sem chaves de acesso; sai só após conferência exata
  item_is_envelope   boolean     not null default false,
  payload_bytes      integer     not null default 0,
  snapshot           jsonb,                             -- configuração lida no ingresso que sustentou a decisão
  proof              text        not null,
  attempts           integer     not null default 0,
  sends              integer     not null default 0,
  lease_token        uuid,
  lease_until        timestamptz,
  next_at            timestamptz not null default now(),
  last_note          text,
  verified_how       text,
  received_at        timestamptz not null default now(),
  settled_at         timestamptz,
  constraint sentinela_ingest_buffer_keeps_content check (status in ('delivered','excluded') or envelope is not null),
  constraint sentinela_ingest_buffer_exclusion_proof check (status <> 'excluded' or snapshot is not null)
);
create unique index sentinela_ingest_buffer_key on public.sentinela_ingest_buffer
  (coalesce(canonical_instance, '?' || coalesce(instance_received, '')), coalesce(message_id, ''), content_sha);
create index sentinela_ingest_buffer_due on public.sentinela_ingest_buffer (next_at, id) where status = 'pending';
create index sentinela_ingest_buffer_open on public.sentinela_ingest_buffer (status) where status in ('pending','quarantine','dead');
create index sentinela_ingest_buffer_old on public.sentinela_ingest_buffer (settled_at) where status in ('delivered','excluded');

revoke all on public.sentinela_ingest_buffer, public.sentinela_ingest_event from public, anon, authenticated;
grant select, insert, update, delete on public.sentinela_ingest_buffer, public.sentinela_ingest_event to service_role;
alter table public.sentinela_ingest_buffer enable row level security;
alter table public.sentinela_ingest_event enable row level security;

create function public.sentinela_buffer_norm(p text) returns text language sql immutable as
$$ select regexp_replace(lower(coalesce(p,'')), '[\s_-]', '', 'g') $$;

create function public.sentinela_buffer_note(p text) returns text language sql immutable as
$$ select case when p is null then null when p ~ '^[a-z0-9_:. -]{1,80}$' then p else 'nota_invalida' end $$;

create function public.sentinela_buffer_has_key(p jsonb) returns boolean language sql immutable as
$$ select jsonb_typeof(p) = 'object' and (p ?| array['apikey','apiKey','api_key','token','authorization','Authorization']
     or (jsonb_typeof(p -> 'instance') = 'object' and (p -> 'instance') ?| array['apikey','apiKey','api_key','token','authorization','Authorization'])) $$;

-- Conferência de uma linha contra a tabela do Sentinela. Não confia em nada que o receptor respondeu.
--  exact: mesma instância, mesmo ID, mesma conversa e conteúdo idêntico      covered: registro existente contém tudo o que este aviso traz
--  variant: o ID existe com conteúdo diferente (ex.: mídia que chegou depois) missing: não está na tabela
--  config_changed / monitoring_off: a configuração mudou DEPOIS do ingresso — nunca apaga, vai para quarentena
create function public.sentinela_buffer_verify(b public.sentinela_ingest_buffer) returns text
language plpgsql stable set search_path = public as $$
declare v jsonb := case when b.item_is_envelope then b.envelope else b.envelope -> 'data' end; grp boolean := b.remote_jid like '%@g.us';
begin
  if b.canonical_instance is null or b.envelope is null or v is null or b.remote_jid is null then return 'unknown'; end if;
  if b.message_id is null then
    if exists (select 1 from public.sentinela_group_messages m where m.instance_name = b.canonical_instance and m.message_id is null
                and m.group_jid = b.remote_jid and m.raw_payload = v) then return 'exact'; end if;
  else
    if exists (select 1 from public.sentinela_group_messages m where m.instance_name = b.canonical_instance and m.message_id = b.message_id
                and m.group_jid = b.remote_jid and m.raw_payload = v) then return 'exact'; end if;
    if exists (select 1 from public.sentinela_group_messages m where m.instance_name = b.canonical_instance and m.message_id = b.message_id
                and m.group_jid = b.remote_jid and m.raw_payload @> v) then return 'covered'; end if;
    if exists (select 1 from public.sentinela_group_messages m where m.instance_name = b.canonical_instance and m.message_id = b.message_id) then return 'variant'; end if;
  end if;
  if not exists (select 1 from public.sentinela_instances s where s.instance_name = b.canonical_instance and s.active
                  and case when grp then coalesce(s.capture_groups, false) else coalesce(s.capture_direct, false) end) then return 'config_changed'; end if;
  if grp and exists (select 1 from public.wa_groups g join public.sentinela_config c on c.group_id = g.id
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

-- Aplica o resultado da conferência. Só "exact" e "covered" retiram o conteúdo da fila.
create function public.sentinela_buffer_close(p_id bigint, p_how text, p_note text, p_max_attempts integer) returns text
language plpgsql set search_path = public as $$
declare v text; q text := case p_how when 'variant' then 'variante_de_conteudo' when 'monitoring_off' then 'monitoramento_desligado_apos_receber'
                                      when 'config_changed' then 'configuracao_mudou_apos_receber' end;
begin
  update public.sentinela_ingest_buffer b set
    status = case when p_how in ('exact','covered') then 'delivered' when q is not null then 'quarantine'
                  when p_how <> 'blocked' and b.attempts >= p_max_attempts then 'dead' else 'pending' end,
    reason = case when q is not null then q when p_how not in ('blocked','exact','covered') and b.attempts >= p_max_attempts then 'limite_de_tentativas' else b.reason end,
    envelope = case when p_how in ('exact','covered') then null else b.envelope end,
    verified_how = case when p_how in ('exact','covered') then p_how else b.verified_how end,
    settled_at = case when p_how in ('exact','covered') then now() else b.settled_at end,
    next_at = case when p_how = 'blocked' then now() + interval '15 seconds'
                   else now() + make_interval(secs => least(30 * power(2, greatest(least(b.attempts, 10), 1) - 1), 900)::integer) end,
    last_note = case when p_how = 'blocked' then 'tabela_bloqueada' else coalesce(public.sentinela_buffer_note(p_note), p_how) end,
    lease_token = null, lease_until = null
  where b.id = p_id and b.status = 'pending'
  returning b.status into v;
  return coalesce(v, 'ignored');
end $$;

-- Guarda um aviso antes de confirmar o recebimento. Tudo ou nada: se não couber, nada é gravado e o chamador responde 503.
-- Decide cada mensagem com a configuração lida aqui (fotografia gravada na linha) e reserva o caminho de leads para UM chamador.
create function public.sentinela_buffer_enqueue(
  p_body jsonb, p_items jsonb, p_proof text, p_lease_seconds integer default 90,
  p_max_rows integer default 20000, p_max_bytes bigint default 1073741824
) returns jsonb language plpgsql set search_path = public as $$
declare ctl jsonb; it jsonb; env jsonb; item jsonb; self boolean; recv text; mid text; jid text; fme boolean; held text; sha text; sz integer;
        st text; why text; canon text; snap jsonb; act integer; ina integer; cfg record; grp boolean; gid uuid;
        n bigint; bytes bigint; added_rows bigint := 0; added_bytes bigint := 0; r record; v_id bigint; tok uuid;
        ev record; ev_id bigint; ev_sha text; ltok uuid; replay boolean := false; res jsonb := '[]'::jsonb;
begin
  if p_proof is null or p_proof not in ('service','instance_key','instance_verified') then
    raise exception 'sentinela_buffer: origem nao comprovada' using errcode = '42501';
  end if;
  -- Só "enabled": false, lido com sucesso, desliga. Erro de leitura derruba a chamada (503); linha ausente mantém a proteção.
  select c.value into ctl from public.sentinela_archive_control c where c.key = 'ingest_buffer';
  if found and jsonb_typeof(ctl) = 'object' and ctl -> 'enabled' = 'false'::jsonb then return jsonb_build_object('mode', 'off'); end if;
  if p_body is null or jsonb_typeof(p_body) <> 'object' or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'sentinela_buffer: aviso vazio' using errcode = '22023';
  end if;
  if public.sentinela_buffer_has_key(p_body) then raise exception 'sentinela_buffer: aviso com chave de acesso' using errcode = '22023'; end if;

  perform pg_advisory_xact_lock(hashtext('public.sentinela_ingest_buffer')); -- limite, chave única e reserva valem para avisos simultâneos
  ev_sha := encode(sha256(convert_to(p_body::text, 'UTF8')), 'hex');
  select e.id, e.legacy_state into ev from public.sentinela_ingest_event e where e.event_sha = ev_sha;
  if found then
    update public.sentinela_ingest_event e set replays = e.replays + 1 where e.id = ev.id;
    ev_id := ev.id; replay := true;                     -- o caminho de leads já foi reservado por quem chegou primeiro
  else
    sz := octet_length(p_body::text); ltok := gen_random_uuid();
    insert into public.sentinela_ingest_event (event_sha, body, body_bytes, proof, legacy_token, legacy_until)
    values (ev_sha, p_body, sz, p_proof, ltok, now() + make_interval(secs => greatest(p_lease_seconds, 1))) returning id into ev_id;
    added_bytes := sz;
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    env := it -> 'envelope'; self := coalesce((it ->> 'item_is_envelope')::boolean, false);
    recv := nullif(it ->> 'instance_received', ''); mid := nullif(it ->> 'message_id', ''); jid := nullif(it ->> 'remote_jid', '');
    fme := coalesce((it ->> 'from_me')::boolean, false); held := it ->> 'held_reason';
    if env is null or jsonb_typeof(env) <> 'object' then raise exception 'sentinela_buffer: aviso incompleto' using errcode = '22023'; end if;
    if public.sentinela_buffer_has_key(env) then raise exception 'sentinela_buffer: aviso com chave de acesso' using errcode = '22023'; end if;
    item := case when self then env else env -> 'data' end;
    if item is null then raise exception 'sentinela_buffer: aviso sem mensagem' using errcode = '22023'; end if;

    st := 'pending'; why := null; canon := null; snap := null;
    if held is not null then st := 'quarantine'; why := coalesce(public.sentinela_buffer_note(held), 'retido');
    elsif recv is null then st := 'quarantine'; why := 'instancia_ausente';          -- nunca assume uma instância padrão
    else
      select count(*) filter (where s.active), count(*) filter (where not coalesce(s.active, false)) into act, ina
        from public.sentinela_instances s where public.sentinela_buffer_norm(s.instance_name) = public.sentinela_buffer_norm(recv);
      if act > 1 then st := 'quarantine'; why := 'instancia_ambigua';
      elsif act = 0 and ina > 0 then st := 'excluded'; why := 'instance_inactive'; snap := jsonb_build_object('inactive_matches', ina);
      elsif act = 0 then st := 'quarantine'; why := 'instancia_desconhecida';
      else
        select s.instance_name, coalesce(s.capture_groups, false) cg, coalesce(s.capture_direct, false) cd into cfg
          from public.sentinela_instances s where s.active and public.sentinela_buffer_norm(s.instance_name) = public.sentinela_buffer_norm(recv);
        canon := cfg.instance_name; grp := jid like '%@g.us';
        snap := jsonb_build_object('instance', canon, 'capture_groups', cfg.cg, 'capture_direct', cfg.cd);
        if jid is null then st := 'quarantine'; why := 'sem_jid';
        elsif not coalesce(jid = any (array_remove(array[item #>> '{key,remoteJid}', item #>> '{message,key,remoteJid}', item ->> 'remoteJid', item ->> 'chatId', item ->> 'chat', item ->> 'from'], null)), false) then
          st := 'quarantine'; why := 'jid_nao_confirmado';
        elsif grp and not cfg.cg then st := 'excluded'; why := 'groups_capture_off';
        elsif not grp and not cfg.cd then st := 'excluded'; why := 'direct_capture_off';
        elsif not grp and position('@s.whatsapp.net' in jid) = 0 then st := 'excluded'; why := 'not_supported_jid';
        elsif fme then
          if 'true'::jsonb in (item #> '{key,fromMe}', item #> '{message,key,fromMe}', item -> 'fromMe', item -> 'isFromMe') then st := 'excluded'; why := 'from_me';
          else st := 'quarantine'; why := 'from_me_nao_confirmado'; end if;
        elsif grp then
          select g.id into gid from public.wa_groups g join public.sentinela_config c on c.group_id = g.id
           where g.group_jid = jid and c.monitoring_active is false;
          if found then st := 'excluded'; why := 'monitoring_off_no_ingresso'; snap := snap || jsonb_build_object('group_id', gid, 'monitoring_active', false); end if;
        end if;
      end if;
    end if;
    if st = 'excluded' then snap := coalesce(snap, '{}'::jsonb) || jsonb_build_object('rule', why, 'at', now()); end if;

    sha := encode(sha256(convert_to(item::text, 'UTF8')), 'hex');
    sz := case when st = 'excluded' then 0 else octet_length(env::text) end;
    tok := case when st = 'pending' then gen_random_uuid() end;
    select b.id, b.status into r from public.sentinela_ingest_buffer b
     where coalesce(b.canonical_instance, '?' || coalesce(b.instance_received, '')) = coalesce(canon, '?' || coalesce(recv, ''))
       and coalesce(b.message_id, '') = coalesce(mid, '') and b.content_sha = sha;
    if found and not (r.status = 'excluded' and st <> 'excluded') then
      res := res || jsonb_build_object('id', r.id, 'state', 'duplicate', 'status', r.status);
      continue;
    end if;
    if found then   -- estava excluída no ingresso anterior e agora não está: passa a guardar o conteúdo
      update public.sentinela_ingest_buffer b set status = st, reason = why, envelope = env, item_is_envelope = self, payload_bytes = sz, snapshot = snap,
             event_id = ev_id, attempts = 0, sends = 0, lease_token = tok, lease_until = case when tok is not null then now() + make_interval(secs => greatest(p_lease_seconds, 1)) end,
             next_at = now(), settled_at = null where b.id = r.id;
      v_id := r.id;
    else
      insert into public.sentinela_ingest_buffer (event_id, status, reason, instance_received, canonical_instance, message_id, remote_jid, content_sha,
          envelope, item_is_envelope, payload_bytes, snapshot, proof, lease_token, lease_until, settled_at)
      values (ev_id, st, why, recv, canon, mid, jid, sha, case when st = 'excluded' then null else env end, self, sz, snap, p_proof, tok,
          case when tok is not null then now() + make_interval(secs => greatest(p_lease_seconds, 1)) end, case when st = 'excluded' then now() end)
      returning id into v_id;
    end if;
    if st <> 'excluded' then added_rows := added_rows + 1; added_bytes := added_bytes + sz; end if;
    res := res || jsonb_build_object('id', v_id, 'state', case st when 'pending' then 'new' when 'excluded' then 'excluded' else 'held' end, 'lease_token', tok, 'reason', why);
  end loop;

  -- Limite conferido sob a trava, contando o que acabou de entrar (as linhas acima já estão na contagem).
  select count(*), coalesce(sum(b.payload_bytes), 0) into n, bytes from public.sentinela_ingest_buffer b where b.status in ('pending','quarantine','dead');
  select bytes + coalesce(sum(e.body_bytes), 0) into bytes from public.sentinela_ingest_event e where e.legacy_state <> 'done';
  if (added_rows > 0 or added_bytes > 0) and (n > p_max_rows or bytes > p_max_bytes) then
    raise exception 'sentinela_buffer: fila cheia' using errcode = '53400';
  end if;
  return jsonb_build_object('mode', 'protected', 'event_id', ev_id, 'replay', replay, 'legacy_token', ltok, 'items', res);
end $$;

-- Antes da primeira entrega ao receptor: se a tabela do Sentinela está bloqueada, não entrega (a gravação ficaria presa ocupando
-- conexões) e deixa as linhas para a rotina de reenvio; se está livre, registra que a entrega vai sair.
create function public.sentinela_buffer_table_free() returns boolean language plpgsql set search_path = public as $$
begin
  perform set_config('lock_timeout', '300ms', true);
  perform 1 from public.sentinela_group_messages limit 0;
  return true;
exception when lock_not_available or query_canceled then return false;
end $$;

create function public.sentinela_buffer_begin(p_ids bigint[], p_tokens uuid[]) returns boolean language plpgsql set search_path = public as $$
declare free boolean := public.sentinela_buffer_table_free();
begin
  if free then
    update public.sentinela_ingest_buffer b set sends = b.sends + 1, attempts = b.attempts + 1
      from unnest(p_ids, p_tokens) t(id, tok) where b.id = t.id and b.lease_token = t.tok and b.status = 'pending';
  else
    update public.sentinela_ingest_buffer b set next_at = now() + interval '15 seconds', lease_token = null, lease_until = null, last_note = 'tabela_bloqueada'
      from unnest(p_ids, p_tokens) t(id, tok) where b.id = t.id and b.lease_token = t.tok and b.status = 'pending';
  end if;
  return free;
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
  if not public.sentinela_buffer_table_free() then return; end if; -- tabela bloqueada: não reenvia, não gasta tentativa e não fica esperando linha a linha
  for b in select * from public.sentinela_ingest_buffer x
            where x.status = 'pending' and x.next_at <= now() and (x.lease_until is null or x.lease_until < now())
            order by x.next_at, x.id limit least(greatest(p_limit, 1), 50) for update skip locked loop
    how := public.sentinela_buffer_check(b);
    if how in ('exact','covered','variant','monitoring_off','config_changed','blocked') then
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

-- Caminho de leads (handler legado). Estados: reserved (ainda não saiu) -> sending (saiu, resultado desconhecido) -> done.
-- Qualquer resultado que não seja confirmação clara vira "ambiguous": o corpo fica guardado, aparece no relatório e NÃO é reenviado sozinho.
create function public.sentinela_buffer_legacy_begin(p_event_id bigint, p_token uuid, p_lease_seconds integer default 60) returns boolean
language plpgsql set search_path = public as $$
declare n integer;
begin
  update public.sentinela_ingest_event e set legacy_state = 'sending', legacy_calls = e.legacy_calls + 1,
         legacy_until = now() + make_interval(secs => greatest(p_lease_seconds, 1))
   where e.id = p_event_id and e.legacy_state = 'reserved' and e.legacy_token = p_token;
  get diagnostics n = row_count; return n = 1;
end $$;

create function public.sentinela_buffer_legacy_finish(p_event_id bigint, p_token uuid, p_code text) returns text
language plpgsql set search_path = public as $$
declare v text;
begin
  update public.sentinela_ingest_event e set
         legacy_state = case when p_code = 'ok' then 'done' else 'ambiguous' end,
         body = case when p_code = 'ok' then null else e.body end,
         legacy_at = case when p_code = 'ok' then now() else e.legacy_at end,
         legacy_note = coalesce(public.sentinela_buffer_note(p_code), 'nota_invalida'), legacy_token = null, legacy_until = null
   where e.id = p_event_id and e.legacy_state = 'sending' and e.legacy_token = p_token
  returning e.legacy_state into v;
  return coalesce(v, 'ignored');
end $$;

-- Para a rotina de reenvio: só o que comprovadamente AINDA NÃO SAIU (reserva vencida sem ter começado) ou o que foi liberado por
-- decisão explícita. O que saiu e não confirmou é marcado como ambíguo e fica parado.
create function public.sentinela_buffer_legacy_claim(p_limit integer default 10, p_lease_seconds integer default 90)
returns table (id bigint, body jsonb, legacy_token uuid) language plpgsql set search_path = public as $$
declare e record; tok uuid;
begin
  update public.sentinela_ingest_event x set legacy_state = 'ambiguous', legacy_note = 'sem_confirmacao', legacy_token = null, legacy_until = null
   where x.legacy_state = 'sending' and x.legacy_until < now();
  for e in select x.id, x.body from public.sentinela_ingest_event x
            where (x.legacy_state = 'reserved' and x.legacy_until < now()) or x.legacy_state = 'released'
            order by x.id limit least(greatest(p_limit, 1), 50) for update skip locked loop
    tok := gen_random_uuid();
    update public.sentinela_ingest_event x set legacy_state = 'reserved', legacy_token = tok,
           legacy_until = now() + make_interval(secs => greatest(p_lease_seconds, 1)) where x.id = e.id;
    id := e.id; body := e.body; legacy_token := tok; return next;
  end loop;
end $$;

-- Decisão explícita de quem opera: autoriza UM novo envio ao caminho de leads de um aviso ambíguo.
create function public.sentinela_buffer_legacy_release(p_event_id bigint, p_note text) returns boolean language plpgsql set search_path = public as $$
declare n integer;
begin
  update public.sentinela_ingest_event e set legacy_state = 'released', legacy_note = coalesce(public.sentinela_buffer_note(p_note), 'liberado')
   where e.id = p_event_id and e.legacy_state = 'ambiguous';
  get diagnostics n = row_count; return n = 1;
end $$;

-- Decisão explícita de quem opera: devolve à fila uma linha em quarentena ou "dead" que tem instância confirmada.
create function public.sentinela_buffer_release(p_id bigint, p_note text) returns boolean language plpgsql set search_path = public as $$
declare n integer;
begin
  update public.sentinela_ingest_buffer set status = 'pending', attempts = 0, sends = 0, next_at = now(), lease_token = null, lease_until = null,
         last_note = coalesce(public.sentinela_buffer_note(p_note), 'liberado')
   where id = p_id and status in ('quarantine','dead') and canonical_instance is not null and remote_jid is not null;
  get diagnostics n = row_count; return n = 1;
end $$;

-- Remove só comprovantes antigos já resolvidos. Pendente, quarentena, "dead" e aviso sem confirmação do caminho de leads nunca saem.
create function public.sentinela_buffer_prune(p_keep_days integer default 7, p_limit integer default 500)
returns integer language plpgsql set search_path = public as $$
declare n integer; m integer;
begin
  with d as (select id from public.sentinela_ingest_buffer
              where status in ('delivered','excluded') and settled_at < now() - make_interval(days => greatest(p_keep_days, 1))
              order by settled_at limit least(greatest(p_limit, 1), 5000) for update skip locked)
  delete from public.sentinela_ingest_buffer b using d where b.id = d.id;
  get diagnostics n = row_count;
  with d as (select e.id from public.sentinela_ingest_event e
              where e.legacy_state = 'done' and e.legacy_at < now() - make_interval(days => greatest(p_keep_days, 1))
                and not exists (select 1 from public.sentinela_ingest_buffer b where b.event_id = e.id)
              order by e.id limit least(greatest(p_limit, 1), 5000) for update skip locked)
  delete from public.sentinela_ingest_event e using d where e.id = d.id;
  get diagnostics m = row_count; return n + m;
end $$;

-- Conferência esperado x gravado. Só há "zero faltas" com unresolved = 0, delivered_now_missing = 0 e legacy_unconfirmed = 0.
create function public.sentinela_buffer_report() returns jsonb language sql stable set search_path = public as $$
  with b as (select * from public.sentinela_ingest_buffer), e as (select * from public.sentinela_ingest_event)
  select jsonb_build_object(
    'expected',   (select count(*) from b where status <> 'excluded'),
    'delivered',  (select count(*) from b where status = 'delivered'),
    'delivered_exact',   (select count(*) from b where status = 'delivered' and verified_how = 'exact'),
    'delivered_covered', (select count(*) from b where status = 'delivered' and verified_how = 'covered'),
    'excluded',   (select count(*) from b where status = 'excluded'),
    'excluded_reasons', (select coalesce(jsonb_object_agg(reason, c), '{}'::jsonb) from (select coalesce(reason,'?') reason, count(*) c from b where status = 'excluded' group by 1) q),
    'pending',    (select count(*) from b where status = 'pending'),
    'quarantine', (select count(*) from b where status = 'quarantine'),
    'dead',       (select count(*) from b where status = 'dead'),
    'unresolved', (select count(*) from b where status in ('pending','quarantine','dead')),
    'quarantine_reasons', (select coalesce(jsonb_object_agg(reason, c), '{}'::jsonb) from (select coalesce(reason,'?') reason, count(*) c from b where status = 'quarantine' group by 1) q),
    'open_bytes', (select coalesce(sum(payload_bytes), 0) from b where status in ('pending','quarantine','dead')) + (select coalesce(sum(body_bytes), 0) from e where legacy_state <> 'done'),
    'oldest_open_seconds', (select coalesce(extract(epoch from now() - min(received_at))::integer, 0) from b where status in ('pending','quarantine','dead')),
    'events', (select count(*) from e),
    'event_replays', (select coalesce(sum(replays), 0) from e),
    'legacy_states', (select coalesce(jsonb_object_agg(legacy_state, c), '{}'::jsonb) from (select legacy_state, count(*) c from e group by 1) q),
    'legacy_unconfirmed', (select count(*) from e where legacy_state in ('ambiguous','released') or (legacy_state in ('reserved','sending') and legacy_until < now())),
    'legacy_calls_max', (select coalesce(max(legacy_calls), 0) from e),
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
