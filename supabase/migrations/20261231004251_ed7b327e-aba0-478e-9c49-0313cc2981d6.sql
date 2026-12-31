-- Reconferência pós-redução em lote POR ARQUIVO: só mídias que já receberam a reconferência prévia desta rodada e foram reduzidas,
-- sem reconferência pós-redução ainda. Nenhuma mensagem, prova ou mídia é alterada aqui; só entrega o próximo arquivo à rotina.
create or replace function public.sentinela_postcheck_next(p_max_bytes bigint)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
 fid text; f public.sentinela_backup_proof; targets jsonb;
begin
 select r.drive_file_ids[1] into fid
   from public.sentinela_media_restore_proof r
   join public.sentinela_media_cleanup_log c on c.message_row_id=r.message_row_id
  where r.precheck_ok is true and r.prechecked_at is not null and r.rechecked_at is null
    and r.ok and r.source_kind='jsonl' and cardinality(r.drive_file_ids)=1
  order by c.cleaned_at,r.message_row_id limit 1;
 if fid is null then return null; end if;
 select p.* into f from public.sentinela_backup_proof p where p.drive_file_id=fid and p.kind='jsonl' and p.ok;
 if not found or coalesce(f.bytes,0)>p_max_bytes then raise exception 'cópia pós-redução não relível'; end if;
 select jsonb_agg(jsonb_build_object('id',r.message_row_id,'media_type',r.media_type,'expected_sha256',r.media_sha256,
          'message_id',(select m.message_id from public.sentinela_group_messages m where m.id=r.message_row_id))) into targets
   from public.sentinela_media_restore_proof r
   join public.sentinela_media_cleanup_log c on c.message_row_id=r.message_row_id
  where r.drive_file_ids[1]=fid and r.source_kind='jsonl' and cardinality(r.drive_file_ids)=1
    and r.precheck_ok is true and r.rechecked_at is null;
 return jsonb_build_object('recheck',true,'kind','jsonl','targets',targets,'files',jsonb_build_array(jsonb_build_object(
   'drive_file_id',f.drive_file_id,'expected_sha256',f.expected_sha256,'bytes',f.bytes,'row_ids',to_jsonb(f.row_ids))));
end $function$;
revoke all on function public.sentinela_postcheck_next(bigint) from public,anon,authenticated;
grant execute on function public.sentinela_postcheck_next(bigint) to service_role;