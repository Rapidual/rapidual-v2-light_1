-- Alert sender. The health check still raises. This job only delivers the
-- external alert, then returns, so a failed send can be recorded without
-- rolling the row back. Destination is chosen by the edge function's env.

create table if not exists private.alert_sends (
  id bigint generated always as identity primary key,
  fingerprint text not null,
  destination text not null,
  sent_at timestamptz not null default pg_catalog.now()
);

alter table private.alert_sends enable row level security;
revoke all on table private.alert_sends from public, anon, authenticated;

create index if not exists alert_sends_fingerprint_idx
  on private.alert_sends (fingerprint, sent_at desc);

create table if not exists private.alert_dispatch (
  id int primary key check (id = 1),
  function_url text not null,
  request_id bigint,
  requested_at timestamptz
);

alter table private.alert_dispatch enable row level security;
revoke all on table private.alert_dispatch from public, anon, authenticated;

create or replace function public.alert_fingerprint(p_source text, p_message text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(
    extensions.digest(
      convert_to(coalesce(p_source, '') || E'\n' || pg_catalog.left(coalesce(p_message, ''), 500), 'utf8'),
      'sha256'
    ),
    'hex'
  );
$$;

create or replace function public.alert_last_sent(p_fingerprint text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(sent_at)
  from private.alert_sends
  where fingerprint = p_fingerprint
    and sent_at > pg_catalog.now() - interval '60 minutes';
$$;

create or replace function public.record_alert_sent(p_fingerprint text, p_destination text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'alerts are service-role only' using errcode = '42501';
  end if;
  if p_fingerprint is null or pg_catalog.btrim(p_fingerprint) = '' then
    raise exception 'fingerprint is required' using errcode = '22023';
  end if;
  insert into private.alert_sends (fingerprint, destination)
  values (pg_catalog.left(p_fingerprint, 80), pg_catalog.left(coalesce(p_destination, 'none'), 20));
end;
$$;

create or replace function public.note_backend_alert_failure(p_message text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from private.backend_errors
    where source = 'alert-sender'
      and acknowledged_at is null
  ) then
    return;
  end if;
  perform public.record_backend_error(
    'alert-sender',
    pg_catalog.left(coalesce(p_message, 'alert send failed'), 500),
    null,
    '{}'::jsonb
  );
end;
$$;

-- Queues one signed request. A non-2xx from the previous request is recorded
-- and the function still returns, so cron commits the log.
create or replace function public.dispatch_backend_error_alerts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_prev bigint;
  v_requested timestamptz;
  v_status integer;
  v_timed_out boolean;
  v_secret text;
  v_body jsonb;
  v_signature text;
  v_request_id bigint;
  v_msg text;
begin
  select d.function_url, d.request_id, d.requested_at
    into v_url, v_prev, v_requested
  from private.alert_dispatch d
  where d.id = 1;
  if v_url is null or pg_catalog.btrim(v_url) = '' then
    return 0;
  end if;

  if v_prev is not null then
    select r.status_code, r.timed_out
      into v_status, v_timed_out
    from net._http_response r
    where r.id = v_prev
    order by r.created desc
    limit 1;
    if found and (coalesce(v_timed_out, false) or v_status is null or v_status < 200 or v_status >= 300) then
      perform public.note_backend_alert_failure('alert destination returned ' || coalesce(v_status::text, 'timeout'));
    elsif not found and v_requested is not null and v_requested <= pg_catalog.now() - interval '2 minutes' then
      perform public.note_backend_alert_failure('alert destination timed out');
    end if;
    update private.alert_dispatch set request_id = null, requested_at = null where id = 1;
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'source', e.source,
    'message', e.message,
    'fingerprint', public.alert_fingerprint(e.source, e.message)
  )), '[]'::jsonb)
  into v_body
  from (
    select source, message
    from private.backend_errors
    where acknowledged_at is null
      and source is distinct from 'alert-sender'
    order by id
    limit 20
  ) e;

  if v_body = '[]'::jsonb then
    return 0;
  end if;

  v_secret := public.push_dispatch_secret();
  if v_secret is null or pg_catalog.btrim(v_secret) = '' then
    perform public.note_backend_alert_failure('push_dispatch_secret is not in vault');
    return 0;
  end if;

  v_body := pg_catalog.jsonb_build_object('errors', v_body);
  v_signature := encode(
    extensions.hmac(convert_to(v_body::text, 'utf8'), convert_to(v_secret, 'utf8'), 'sha256'),
    'hex'
  );

  begin
    select net.http_post(
      url := v_url,
      body := v_body,
      headers := pg_catalog.jsonb_build_object(
        'Content-Type', 'application/json',
        'x-alert-signature', v_signature
      ),
      timeout_milliseconds := 5000
    ) into v_request_id;
    update private.alert_dispatch
      set request_id = v_request_id, requested_at = pg_catalog.now()
      where id = 1;
    return 1;
  exception
    when others then
      v_msg := pg_catalog.left(sqlerrm, 500);
      perform public.note_backend_alert_failure(v_msg);
      return 0;
  end;
end;
$$;

revoke all on function public.alert_fingerprint(text, text) from public, anon, authenticated;
revoke all on function public.alert_last_sent(text) from public, anon, authenticated;
revoke all on function public.record_alert_sent(text, text) from public, anon, authenticated;
revoke all on function public.note_backend_alert_failure(text) from public, anon, authenticated;
revoke all on function public.dispatch_backend_error_alerts() from public, anon, authenticated;
grant execute on function public.alert_fingerprint(text, text) to service_role;
grant execute on function public.alert_last_sent(text) to service_role;
grant execute on function public.record_alert_sent(text, text) to service_role;
grant execute on function public.dispatch_backend_error_alerts() to service_role;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.unschedule('dispatch-backend-alerts');
    exception when others then
      null;
    end;
    perform cron.schedule(
      'dispatch-backend-alerts',
      '*/5 * * * *',
      'select public.dispatch_backend_error_alerts()'
    );
  end if;
end $$;
