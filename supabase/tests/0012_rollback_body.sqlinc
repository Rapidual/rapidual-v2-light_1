-- Rollback for supabase/migrations/0012_pg_net_schema_fix.sql
-- Run by hand. Do not put this file in supabase/migrations.
-- Restores the 0009 and 0010 dispatch functions and drops the error log.

create or replace function public.run_laundry_charge_retries()
returns integer
language plpgsql
security definer
set search_path = public as $$
declare
  v_url text;
  v_secret text;
  v_schema text;
  v_request_id bigint;
begin
  select d.function_url, d.secret
    into v_url, v_secret
  from private.laundry_retry d
  where d.id = 1;

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    return 0;
  end if;

  select n.nspname into v_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pg_net';

  if v_schema is null then
    return 0;
  end if;

  execute format(
    'select %I.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := $4)',
    v_schema
  )
  into v_request_id
  using
    v_url,
    jsonb_build_object('runDue', true),
    jsonb_build_object(
      'Content-Type', 'application/json',
      'x-retry-secret', v_secret
    ),
    5000;
  return 1;
exception
  when others then
    raise warning 'laundry retry dispatch failed: %', sqlerrm;
    return 0;
end;
$$;

create or replace function public.post_push_http(p_body jsonb) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_schema text;
  v_request_id bigint;
begin
  select d.function_url, d.secret
    into v_url, v_secret
  from private.push_dispatch d
  where d.id = 1;

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    return;
  end if;

  select n.nspname into v_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pg_net';

  if v_schema is null then
    return;
  end if;

  begin
    execute format(
      'select %I.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := $4)',
      v_schema
    )
    into v_request_id
    using
      v_url,
      p_body,
      jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-secret', v_secret
      ),
      5000;
  exception
    when others then
      raise warning 'push dispatch failed: %', sqlerrm;
  end;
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
      raise warning 'push enqueue failed for stop %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

drop function if exists private.record_http_dispatch_error(text, text, text);
drop table if exists private.http_dispatch_errors;
