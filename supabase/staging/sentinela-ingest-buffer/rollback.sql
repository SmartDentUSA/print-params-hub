-- Desfaz o estágio. Não toca na tabela de mensagens. Recusa-se a rodar enquanto houver conteúdo guardado e não resolvido
-- (pendente, quarentena, "dead") ou aviso sem confirmação do caminho de leads: remover a fila nunca pode ser um descarte.
do $$ begin
  if exists (select 1 from public.sentinela_ingest_buffer where status in ('pending','quarantine','dead'))
     or exists (select 1 from public.sentinela_ingest_event where legacy_state <> 'done') then
    raise exception 'sentinela_buffer: ha conteudo nao resolvido na fila; rollback recusado';
  end if;
end $$;
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'sentinela\_buffer\_%' loop
    execute format('drop function if exists %s cascade', f);
  end loop;
end $$;
drop table if exists public.sentinela_ingest_buffer;
drop table if exists public.sentinela_ingest_event;
