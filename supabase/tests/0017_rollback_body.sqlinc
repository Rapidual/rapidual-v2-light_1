-- Deploy the previous send-push (x-push-secret) before this file.
-- That function is what the restored post_push_http calls. Dropping
-- push_dispatch_secret first would leave the new send-push unable to sign.
-- Rolls 0017 back to the 0012 push functions.
-- private.backend_errors is left in place (0013 owns it).
-- Forward fix: re-apply 0017_push_outbox.sql.
-- dispatch_push and flush_queued_pushes are restored from 0010; post_push_http
-- and the three triggers are restored from 0012.
--
-- This file has no BEGIN/COMMIT. Run it in one transaction:
--   psql -1 -v ON_ERROR_STOP=1 -v force_data_loss=off -f supabase/rollbacks/0017_push_outbox.sql
-- Or: python3 scripts/rollback-migration.py 0017
-- --force-data-loss sets force_data_loss=on.
--
-- Data impact: drops push_dispatches.attempt_count, next_attempt_at, last_error,
-- request_id, dead_at, and dead_acknowledged_at, and the retry index. A row
-- with attempt_count other than 0, or any of those timestamps or texts set,
-- was written after 0017. The rollback refuses, and drops nothing, unless
-- --force-data-loss is passed. flush-push-queue goes back to every 15 minutes
-- calling flush_queued_pushes. push-dead-letters is unscheduled. The
-- push_dispatches table itself stays.

select set_config('rapidual.force_data_loss', :'force_data_loss', true);

do $guard$
declare
  hits int := 0;
begin
  if current_setting('rapidual.force_data_loss', true) in ('on', '1', 'true') then
    return;
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'push_dispatches' and column_name = 'attempt_count'
  ) then
    execute $q$
      select count(*) from public.push_dispatches
      where attempt_count <> 0
         or next_attempt_at is not null
         or last_error is not null
         or request_id is not null
         or dead_at is not null
         or dead_acknowledged_at is not null
    $q$ into hits;
  end if;
  if hits > 0 then
    raise exception 'refuse: rollback 0017 would destroy rows written after the migration. Re-run with --force-data-loss';
  end if;
end
$guard$;

drop trigger if exists push_dispatches_acknowledge_error on public.push_dispatches;
drop function if exists public.acknowledge_push_dead_error();
drop procedure if exists public.flush_push_outbox();
drop function if exists public.raise_if_push_dead();
drop function if exists public.flush_push_outbox_work();
drop function if exists public.enqueue_customer_push(uuid, text, text, text, text, text);
drop function if exists public.post_push_http(jsonb);
drop function if exists public.push_dispatch_secret();
drop function if exists private.fail_push_attempt(text, integer, text, text, boolean);

drop index if exists public.push_dispatches_retry_idx;

alter table public.push_dispatches drop column if exists attempt_count;
alter table public.push_dispatches drop column if exists next_attempt_at;
alter table public.push_dispatches drop column if exists last_error;
alter table public.push_dispatches drop column if exists request_id;
alter table public.push_dispatches drop column if exists dead_at;
alter table public.push_dispatches drop column if exists dead_acknowledged_at;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.unschedule('flush-push-queue');
    exception when others then null;
    end;
    begin
      perform cron.unschedule('push-dead-letters');
    exception when others then null;
    end;
    begin
      perform cron.schedule('flush-push-queue', '*/15 * * * *', 'select public.flush_queued_pushes()');
    exception when others then
      raise warning 'push queue was not restored: %', sqlerrm;
    end;
  end if;
end $$;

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

revoke all on function public.post_push_http(jsonb) from public, anon, authenticated;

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

create or replace function public.dispatch_push(
  p_user uuid,
  p_dedupe text,
  p_event text,
  p_facts jsonb,
  p_icon text,
  p_url text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  insert into public.push_dispatches (dedupe_key, user_id, event, facts, icon, url)
  values (p_dedupe, p_user, p_event, p_facts, p_icon, p_url)
  on conflict (dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    return;
  end if;

  perform public.post_push_http(jsonb_build_object(
    'userId', p_user,
    'dedupeKey', p_dedupe,
    'event', p_event,
    'facts', coalesce(p_facts, '{}'::jsonb),
    'icon', p_icon,
    'url', p_url
  ));
end;
$$;

-- Re-posts rows that waited out quiet hours. Safe to call when nothing is due.

create or replace function public.flush_queued_pushes() returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.push_dispatches;
  v_count int := 0;
begin
  for v_row in
    select *
    from public.push_dispatches
    where not_before is not null
      and not_before <= now()
      and delivered_at is null
      and push_attempted_at is null
  loop
    perform public.post_push_http(jsonb_build_object(
      'userId', v_row.user_id,
      'dedupeKey', v_row.dedupe_key,
      'event', v_row.event,
      'facts', coalesce(v_row.facts, '{}'::jsonb),
      'title', v_row.title,
      'body', v_row.body,
      'icon', v_row.icon,
      'url', v_row.url
    ));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

