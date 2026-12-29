alter function public.sentinela_restore_next(bigint, boolean) security definer;
revoke all on function public.sentinela_restore_next(bigint, boolean) from public, anon, authenticated;
grant execute on function public.sentinela_restore_next(bigint, boolean) to service_role;