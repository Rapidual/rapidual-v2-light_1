-- pg_net installs its functions in schema net. On hosted Supabase the extension
-- object itself lives in schema extensions, so pg_extension.extnamespace is
-- extensions and extensions.http_post does not exist. 0009 and 0010 looked
-- that namespace up, caught the error, and cron recorded success without
-- queueing a request. These replacements call net.http_post by name.
-- 0009 and 0010 are already applied on hosted, so they are not edited.
--
-- Callers of net.http_post:
--   run_laundry_charge_retries  cron laundry-charge-retries. Raises.
--   post_push_http              shared POST. Raises. Not a cron entry.
--   flush_queued_pushes         cron flush-push-queue. Calls post_push_http
--                               with no handler, so a failure raises.
--   dispatch_push               calls post_push_http after the dedupe insert.
--                               No handler of its own.
--   enqueue_laundry_status_push trigger orders_status_push (orders update).
--                               Catches, warns, and logs. The order write commits.
--   enqueue_retail_status_push  trigger retail_orders_status_push. Same.
--   enqueue_stop_assignment_push trigger stops_assignment_push. Same.
-- Bag triggers and booking RPCs do not call pg_net. A bag custody change
-- updates the order, and that order trigger is the one that catches.
--
-- Rollback: supabase/rollbacks/0012_pg_net_schema_fix.sql
-- (mirrored by supabase/tests/0012_rollback_body.sqlinc).

create table private.http_dispatch_errors (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  source   text not null,
  sqlstate text not null,
  message  text not null
);

alter table private.http_dispatch_errors enable row level security;
revoke all on table private.http_dispatch_errors from public, anon, authenticated;

comment on table private.http_dispatch_errors is
  'HTTP dispatch failures caught so a customer write could commit. message is sqlerrm. Do not store secrets or request headers.';

-- Records a caught failure. A logging failure must not replace the original warning.
create or replace function private.record_http_dispatch_error(
  p_source text,
  p_sqlstate text,
  p_message text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into private.http_dispatch_errors (source, sqlstate, message)
  values (
    left(coalesce(p_source, 'unknown'), 200),
    left(coalesce(p_sqlstate, ''), 16),
    left(coalesce(p_message, ''), 500)
  );
exception
  when others then
    raise warning 'could not record http dispatch error: %', sqlerrm;
end;
$$;

revoke all on function private.record_http_dispatch_error(text, text, text) from public, anon, authenticated;

-- No URL or secret: return 0 and do not call the network.
-- A missing net.http_post raises, so cron.job_run_details shows failed.
create or replace function public.run_laundry_charge_retries()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
begin
  select d.function_url, d.secret
    into v_url, v_secret
  from private.laundry_retry d
  where d.id = 1;

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    return 0;
  end if;

  select net.http_post(
    url := v_url,
    body := jsonb_build_object('runDue', true),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-retry-secret', v_secret
    ),
    timeout_milliseconds := 5000
  )
  into v_request_id;
  return 1;
end;
$$;

-- No URL or secret: return without calling the network.
-- A missing net.http_post raises. Trigger callers catch that. Cron does not.
create or replace function public.post_push_http(p_body jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
begin
  select d.function_url, d.secret
    into v_url, v_secret
  from private.push_dispatch d
  where d.id = 1;

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    return;
  end if;

  select net.http_post(
    url := v_url,
    body := p_body,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-secret', v_secret
    ),
    timeout_milliseconds := 5000
  )
  into v_request_id;
end;
$$;

create or replace function public.enqueue_laundry_status_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_key text;
  v_icon text;
  v_driver text;
begin
  if new.stage is not distinct from old.stage then
    return new;
  end if;

  if new.stage = 'picked_up' then
    v_event := 'laundry.picked_up';
    v_key := 'picked_up';
    v_icon := 'checkmark-circle';
  elsif new.stage = 'at_washhq' then
    v_event := 'laundry.at_washhq';
    v_key := 'at_washhq';
    v_icon := 'business';
  elsif new.stage = 'driver_enroute_delivery' then
    v_event := 'laundry.out_for_return';
    v_key := 'out_for_return';
    v_icon := 'car';
    select nullif(btrim(p.full_name), '')
      into v_driver
    from stops s
    join profiles p on p.id = s.assigned_driver_id
    where s.order_id = new.id
      and s.kind = 'laundry_return'
      and s.assigned_driver_id is not null
    limit 1;
  elsif new.stage = 'delivered' then
    v_event := 'laundry.delivered';
    v_key := 'delivered';
    v_icon := 'home';
  else
    return new;
  end if;

  begin
    perform public.dispatch_push(
      new.user_id,
      'laundry:' || new.id::text || ':' || v_key,
      v_event,
      jsonb_strip_nulls(jsonb_build_object(
        'bagCount', new.bag_count,
        'driverName', v_driver
      )),
      v_icon,
      '/orders/' || new.id::text
    );
  exception
    when others then
      perform private.record_http_dispatch_error('enqueue_laundry_status_push', sqlstate, sqlerrm);
      raise warning 'push enqueue failed for order %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.enqueue_retail_status_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_key text;
  v_icon text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'out_for_delivery' then
    v_event := 'retail.out_for_delivery';
    v_key := 'out_for_delivery';
    v_icon := 'car';
  elsif new.status = 'delivered' then
    v_event := 'retail.delivered';
    v_key := 'delivered';
    v_icon := 'home';
  else
    return new;
  end if;

  begin
    perform public.dispatch_push(
      new.user_id,
      'retail:' || new.id::text || ':' || v_key,
      v_event,
      '{}'::jsonb,
      v_icon,
      '/orders/' || new.id::text
    );
  exception
    when others then
      perform private.record_http_dispatch_error('enqueue_retail_status_push', sqlstate, sqlerrm);
      raise warning 'push enqueue failed for retail order %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.enqueue_stop_assignment_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.assigned_driver_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.assigned_driver_id is not distinct from old.assigned_driver_id then
    return new;
  end if;

  begin
    perform public.dispatch_push(
      new.assigned_driver_id,
      'assign:' || new.id::text || ':' || new.assigned_driver_id::text,
      'driver.stop_assigned',
      jsonb_strip_nulls(jsonb_build_object(
        'kind', new.kind,
        'serviceDate', to_char(new.service_date, 'YYYY-MM-DD')
      )),
      'map',
      '/stop/' || new.id::text
    );
  exception
    when others then
      perform private.record_http_dispatch_error('enqueue_stop_assignment_push', sqlstate, sqlerrm);
      raise warning 'push enqueue failed for stop %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;
