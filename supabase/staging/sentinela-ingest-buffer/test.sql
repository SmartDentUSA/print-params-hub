-- Fixtures sintéticas em Postgres descartável.
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, t text) returns void language plpgsql as $$ begin if c then raise notice 'ok: %', t; else raise exception 'FALHOU: %', t; end if; end $$;
set role service_role;
-- 1. guardar e repetir
select public.sentinela_buffer_enqueue('inst_a','m:1',array['A1'],'{"event":"messages.upsert","data":{"key":{"id":"A1"}}}','instance_key') as q1 \gset
select pg_temp.ok((:'q1'::jsonb->>'state')='new' and (:'q1'::jsonb ? 'lease_token'), 'aviso novo guardado já reservado');
select pg_temp.ok((public.sentinela_buffer_enqueue('inst_a','m:1',array['A1'],'{"x":1}')->>'state')='duplicate', 'repetição não cria outra linha');
select pg_temp.ok((public.sentinela_buffer_enqueue('inst_b','m:1',array['A1'],'{"x":1}')->>'state')='new', 'mesma chave em outra instância é outro aviso');
select pg_temp.ok((select count(*) from public.sentinela_ingest_buffer)=2, 'duas linhas');
-- 2. chave de acesso nunca entra
do $$ begin perform public.sentinela_buffer_enqueue('inst_a','m:k','{}','{"apikey":"x"}'); perform pg_temp.ok(false,'chave recusada');
exception when sqlstate '22023' then perform pg_temp.ok(true,'aviso com chave de acesso é recusado'); end $$;
do $$ begin perform public.sentinela_buffer_enqueue('inst_a','','{}','{"a":1}'); perform pg_temp.ok(false,'incompleto');
exception when sqlstate '22023' then perform pg_temp.ok(true,'aviso incompleto é recusado'); end $$;
-- 3. reserva válida: a rotina de reenvio não pega
select pg_temp.ok((select count(*) from public.sentinela_buffer_claim(10,120))=0, 'reserva da entrega imediata é respeitada');
-- 4. confirmação exige a reserva atual
select pg_temp.ok(not public.sentinela_buffer_done((:'q1'::jsonb->>'id')::bigint, gen_random_uuid(), array['A1']), 'reserva errada não confirma');
select pg_temp.ok(public.sentinela_buffer_done((:'q1'::jsonb->>'id')::bigint, (:'q1'::jsonb->>'lease_token')::uuid, array['A1'], 0), 'reserva certa confirma');
select pg_temp.ok((select status='delivered' and payload is null and saved_ids=array['A1'] and message_ids=array['A1'] from public.sentinela_ingest_buffer where instance_name='inst_a' and event_key='m:1'), 'entregue: conteúdo sai, IDs ficam');
select pg_temp.ok(not public.sentinela_buffer_done((:'q1'::jsonb->>'id')::bigint, (:'q1'::jsonb->>'lease_token')::uuid), 'confirmar duas vezes não muda nada');
select pg_temp.ok((public.sentinela_buffer_enqueue('inst_a','m:1',array['A1'],'{"x":1}')->>'state')='already_delivered', 'repetição após entrega é reconhecida');
-- 5. queda: reserva vence e o aviso volta
reset role; update public.sentinela_ingest_buffer set lease_until = now() - interval '1 second' where instance_name='inst_b'; set role service_role;
select id as cid, lease_token as ctok, attempts as catt from public.sentinela_buffer_claim(10,120) \gset
select pg_temp.ok(:catt = 2, 'reserva vencida é retomada e a tentativa é contada');
-- 6. falha: espera crescente, reserva antiga perde validade
select pg_temp.ok(public.sentinela_buffer_fail(:cid, :'ctok'::uuid, 'http_500')='pending', 'falha devolve à fila');
select pg_temp.ok((select next_at > now() + interval '50 seconds' and next_at < now() + interval '70 seconds' and lease_token is null and last_error='http_500' and payload is not null from public.sentinela_ingest_buffer where id=:cid), 'espera de 60 s na 2ª tentativa, conteúdo intacto');
select pg_temp.ok(public.sentinela_buffer_fail(:cid, :'ctok'::uuid, 'x')='ignored' and not public.sentinela_buffer_done(:cid, :'ctok'::uuid), 'reserva antiga não age mais');
select pg_temp.ok((select count(*) from public.sentinela_buffer_claim(10,120))=0, 'antes da hora não é retomado');
-- 7. limite de tentativas: fica "dead" com conteúdo
reset role; update public.sentinela_ingest_buffer set next_at = now(), attempts = 59 where id=:cid; set role service_role;
select lease_token as dtok from public.sentinela_buffer_claim(10,120) \gset
select pg_temp.ok(public.sentinela_buffer_fail(:cid, :'dtok'::uuid, 'http_500')='dead', 'limite de tentativas marca dead');
select pg_temp.ok((select payload is not null from public.sentinela_ingest_buffer where id=:cid) and (select count(*) from public.sentinela_buffer_claim(10,120))=0, 'dead guarda o conteúdo e sai do reenvio automático');
-- 8. espera máxima de 15 min
select (public.sentinela_buffer_enqueue('inst_a','m:w',array['W1'],'{"a":1}')) as qw \gset
reset role; update public.sentinela_ingest_buffer set attempts = 30 where event_key='m:w'; set role service_role;
select public.sentinela_buffer_fail((:'qw'::jsonb->>'id')::bigint, (:'qw'::jsonb->>'lease_token')::uuid, 'timeout');
select pg_temp.ok((select next_at between now() + interval '14 minutes' and now() + interval '16 minutes' from public.sentinela_ingest_buffer where event_key='m:w'), 'espera máxima de 15 min');
-- 9. limpeza: só entregues antigos
reset role; update public.sentinela_ingest_buffer set delivered_at = now() - interval '8 days' where status='delivered'; set role service_role;
select pg_temp.ok(public.sentinela_buffer_prune(7,500)=1, 'limpeza remove só o comprovante entregue antigo');
select pg_temp.ok((select count(*) filter (where status='dead')=1 and count(*) filter (where status='pending')=1 and count(*)=2 from public.sentinela_ingest_buffer), 'pendente e dead permanecem');
-- 10. fila cheia recusa (o chamador devolve 503 e a Evolution reenvia)
do $$ begin perform public.sentinela_buffer_enqueue('inst_a','m:f','{}','{"a":1}','none',60,2); perform pg_temp.ok(false,'fila cheia');
exception when sqlstate '53400' then perform pg_temp.ok(true,'fila cheia recusa em vez de crescer sem limite'); end $$;
-- 11. conferência por instância + ID
select (public.sentinela_buffer_enqueue('Inst-A','m:r',array['R1','R2'],'{"a":1}')) as qr \gset
select public.sentinela_buffer_done((:'qr'::jsonb->>'id')::bigint, (:'qr'::jsonb->>'lease_token')::uuid, array['R1','R2'], 0);
reset role; insert into public.sentinela_group_messages (instance_name, group_jid, message_id) values ('inst_a','g@g.us','R1'); set role service_role;
select pg_temp.ok((public.sentinela_buffer_report()->>'saved_ids_missing')::int = 1, 'conferência aponta a mensagem que falta');
reset role; insert into public.sentinela_group_messages (instance_name, group_jid, message_id) values ('inst_a','g@g.us','R2'); set role service_role;
select pg_temp.ok((public.sentinela_buffer_report()->>'saved_ids_missing')::int = 0 and (public.sentinela_buffer_report()->>'dead')::int = 1, 'conferência fecha quando todas existem');
-- 12. acesso: visitante e usuário comum não leem nem chamam
reset role;
do $$ declare r text; f text; begin
  foreach r in array array['anon','authenticated'] loop
    perform pg_temp.ok(not has_table_privilege(r,'public.sentinela_ingest_buffer','select,insert,update,delete'), r||' sem acesso à fila');
    for f in select p.oid::regprocedure::text from pg_proc p where p.proname like 'sentinela_buffer_%' loop
      perform pg_temp.ok(not has_function_privilege(r, f, 'execute'), r||' não executa '||split_part(f,'(',1));
    end loop;
  end loop;
end $$;
set role anon;
do $$ begin perform public.sentinela_buffer_enqueue('inst_a','m:z','{}','{"a":1}'); raise exception 'FALHOU: anon enfileirou';
exception when insufficient_privilege then raise notice 'ok: visitante é recusado ao tentar guardar aviso'; end $$;
reset role;
select pg_temp.ok((select relrowsecurity from pg_class where oid='public.sentinela_ingest_buffer'::regclass), 'RLS ligada sem política');
\echo ok: fim do teste em sessão única
