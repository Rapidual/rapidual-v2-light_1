-- Someone can delete their account while an order is still on its way. The order finishes, with no one to tell.
-- Each step used to fail to send and leave an error in Ops. Now it's skipped.

CREATE OR REPLACE FUNCTION public.dispatch_push(p_user uuid, p_dedupe text, p_event text, p_facts jsonb, p_icon text, p_url text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_count int;
  v_state text;
  v_msg text;
  v_source text;
  v_id bigint;
begin
  if p_user is null then
    return;
  end if;
  insert into public.push_dispatches (dedupe_key, user_id, event, facts, icon, url)
  values (p_dedupe, p_user, p_event, p_facts, p_icon, p_url)
  on conflict (dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    return;
  end if;

  begin
    v_id := public.post_push_http(jsonb_build_object(
      'userId', p_user,
      'dedupeKey', p_dedupe,
      'event', p_event,
      'facts', coalesce(p_facts, '{}'::jsonb),
      'icon', p_icon,
      'url', p_url
    ));
    if v_id is null then
      update public.push_dispatches
        set attempt_count = 1,
            next_attempt_at = now() + interval '1 minute',
            last_error = 'push target is not configured'
        where dedupe_key = p_dedupe;
    else
      update public.push_dispatches
        set request_id = v_id
        where dedupe_key = p_dedupe;
    end if;
  exception
    when others then
      v_state := sqlstate;
      v_msg := left(sqlerrm, 500);
      v_source := coalesce(nullif(current_setting('push.source', true), ''), 'dispatch_push');
      update public.push_dispatches
        set attempt_count = 1,
            next_attempt_at = now() + interval '1 minute',
            last_error = v_msg
        where dedupe_key = p_dedupe;
      begin
        perform private.record_http_dispatch_error(v_source, v_state, v_msg);
      exception
        when others then
          raise warning 'push failure was only stored on the dispatch row: %', sqlerrm;
      end;
  end;
end;
$function$;

revoke all on function public.dispatch_push(uuid, text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.dispatch_push(uuid, text, text, jsonb, text, text) to service_role;
