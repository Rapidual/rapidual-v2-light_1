-- 0032 is #36. 0033 is retired and unused. #45 owns 0027 and 0028.
-- 0034 is the redaction follow-up.
-- One open paging row per source and message. A repeat refreshes last_seen.

create or replace function public.record_open_backend_error(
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
  v_source text;
  v_message text;
  v_count integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'backend errors are service-role only' using errcode = '42501';
  end if;
  if p_source is null or pg_catalog.btrim(p_source) = '' or p_message is null or pg_catalog.btrim(p_message) = '' then
    raise exception 'source and message are required' using errcode = '22023';
  end if;
  v_source := pg_catalog.left(pg_catalog.btrim(p_source), 200);
  v_message := pg_catalog.left(private.redact_sensitive(p_message), 500);
  select id into v_id
  from private.backend_errors
  where source = v_source
    and message = v_message
    and acknowledged_at is null
  order by id desc
  limit 1;
  if v_id is not null then
    select coalesce((context->>'count')::integer, 1) + 1 into v_count
    from private.backend_errors
    where id = v_id;
    update private.backend_errors
      set context = coalesce(context, '{}'::jsonb) || pg_catalog.jsonb_build_object(
        'last_seen', pg_catalog.now(),
        'count', v_count
      )
    where id = v_id;
    return v_id;
  end if;
  return public.record_backend_error(p_source, p_message, null, coalesce(p_context, '{}'::jsonb));
end;
$$;

revoke all on function public.record_open_backend_error(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_open_backend_error(text, text, jsonb) to service_role;
