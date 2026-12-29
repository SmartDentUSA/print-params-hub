-- lovable-cron-fallback-reviewed: reutiliza o agendamento existente do Sentinela (job 195, a cada 5 min); o trabalho é em lotes pequenos e não há evento que o substitua
select cron.alter_job(
  (select jobid from cron.job where jobname = 'sentinela-drive-dispatch'),
  command := 'select sentinela_archive.dispatch_next(); select sentinela_archive.dispatch_media();'
);