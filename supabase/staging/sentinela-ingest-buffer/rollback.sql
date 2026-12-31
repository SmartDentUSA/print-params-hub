-- Desfaz o estágio. Rodar só com a fila vazia de pendentes (sentinela_buffer_report → pending = 0 e dead = 0).
drop function if exists public.sentinela_buffer_report();
drop function if exists public.sentinela_buffer_prune(integer,integer);
drop function if exists public.sentinela_buffer_fail(bigint,uuid,text,integer);
drop function if exists public.sentinela_buffer_done(bigint,uuid,text[],integer);
drop function if exists public.sentinela_buffer_claim(integer,integer);
drop function if exists public.sentinela_buffer_enqueue(text,text,text[],jsonb,text,integer,integer,bigint);
drop table if exists public.sentinela_ingest_buffer;
