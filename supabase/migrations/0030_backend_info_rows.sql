-- Customer outcomes are recorded and then acknowledged, so check-backend-errors
-- does not page them. 0013 still owns record_backend_error and the table.
-- 0027 is #45's requeue migration. 0028 and 0029 are already used.
-- This info-row writer is 0030. Nothing before this file calls it.

create or replace function public.record_backend_info(
  p_source text,
  p_message text,
  p_context jsonb default '{}'::jsonb
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'backend errors are service-role only' using errcode = '42501';
  end if;
  v_id := public.record_backend_error(
    p_source,
    p_message,
    null,
    coalesce(p_context, '{}'::jsonb)
  );
  update private.backend_errors
    set acknowledged_at = coalesce(acknowledged_at, pg_catalog.now())
    where id = v_id;
  return v_id;
end;
$$;

revoke all on function public.record_backend_info(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_backend_info(text, text, jsonb) to service_role;
