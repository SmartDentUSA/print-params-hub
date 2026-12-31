-- Desfaz o estágio. Rodar só com sentinela_buffer_report → unresolved = 0. Não toca na tabela de mensagens.
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'sentinela\_buffer\_%' loop
    execute format('drop function if exists %s cascade', f);
  end loop;
end $$;
drop table if exists public.sentinela_ingest_buffer;
drop table if exists public.sentinela_ingest_event;
