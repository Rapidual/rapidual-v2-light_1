-- Push delivery for laundry status, retail status, and driver stop assignment.
--
-- 0007–0009 are left for other branches. This migration is 0010 on purpose.
--
-- Customer pushes, one per stage. Wording lives in packages/shared/src/pushCopy.ts.
--   laundry stage picked_up                  → laundry.picked_up
--   laundry stage at_washhq                  → laundry.at_washhq
--   laundry stage driver_enroute_delivery    → laundry.out_for_return
--   laundry stage delivered                  → laundry.delivered
--   retail status out_for_delivery           → retail.out_for_delivery
--   retail status delivered                  → retail.delivered
-- A retail store pickup is announced as out for delivery because completing
-- that stop is what writes retail_orders.status. There is no separate retail
-- pickup-complete status.
--
-- Nothing is delivered between 9:00 PM and 7:00 AM Pacific except charge.failed
-- (added with the payments copy). send-push sets not_before, and
-- flush_queued_pushes releases the row at or after 7:00 AM Pacific.
--
-- Driver pushes: a stop whose assigned_driver_id is set on insert, or changes
-- on update, notifies that driver once per stop + driver pair.
--
-- dispatch_push records the dedupe key, then asks pg_net to POST send-push
-- when private.push_dispatch has a URL and secret. The secret is the same
-- value as the PUSH_FN_SECRET function secret and is never stored in git.
-- An empty settings table leaves the dedupe row and does not call the network,
-- so local tests and a database that has not been configured still commit the
-- status change. A push failure must not roll back pickup or delivery.
--
-- Rollback (run by hand; not applied on the way up):
--   drop trigger if exists orders_status_push on public.orders;
--   drop trigger if exists retail_orders_status_push on public.retail_orders;
--   drop trigger if exists stops_assignment_push on public.stops;
--   drop function if exists public.enqueue_laundry_status_push();
--   drop function if exists public.enqueue_retail_status_push();
--   drop function if exists public.enqueue_stop_assignment_push();
--   select cron.unschedule('flush-push-queue');
--   drop function if exists public.flush_queued_pushes();
--   drop function if exists public.post_push_http(jsonb);
--   drop function if exists public.dispatch_push(uuid, text, text, jsonb, text, text);
--   drop function if exists public.register_push_token(text, text, text);
--   drop function if exists public.unregister_push_token(text);
--   drop policy if exists "read own tokens" on public.push_tokens;
--   alter table public.push_tokens drop constraint if exists push_tokens_token_key;
--   alter table public.push_tokens drop constraint if exists push_tokens_pkey;
--   alter table public.push_tokens drop column if exists id;
--   alter table public.push_tokens drop column if exists app;
--   alter table public.push_tokens add primary key (token);
--   create policy "own tokens" on public.push_tokens for all
--     using (auth.uid() = user_id) with check (auth.uid() = user_id);
--   alter table public.notifications drop column if exists dedupe_key;
--   drop table if exists public.push_dispatches;
--   drop table if exists private.push_dispatch;

-- ── Dedupe log. Clients cannot read or write it. ──────────
create table public.push_dispatches (
  dedupe_key         text primary key check (length(btrim(dedupe_key)) > 0),
  user_id            uuid not null references auth.users (id) on delete cascade,
  event              text,
  facts              jsonb,
  title              text,
  body               text,
  icon               text not null default 'notifications',
  url                text,
  not_before         timestamptz,
  inbox_at           timestamptz,
  push_attempted_at  timestamptz,
  delivered_at       timestamptz,
  created_at         timestamptz not null default now()
);

create index push_dispatches_user_idx on public.push_dispatches (user_id);
create index push_dispatches_due_idx on public.push_dispatches (not_before)
  where delivered_at is null and not_before is not null;

comment on table public.push_dispatches is
  'One row per push event. The primary key is the dedupe key (laundry:<order>:<event>, retail:<order>:<event>, or assign:<stop>:<driver>).';

alter table public.notifications
  add column dedupe_key text;

comment on column public.notifications.dedupe_key is
  'Copy of the push_dispatches key for support. Uniqueness is enforced on push_dispatches, which clients cannot write.';

create index notifications_dedupe_idx on public.notifications (dedupe_key) where dedupe_key is not null;

alter table public.push_dispatches enable row level security;

revoke all on table public.push_dispatches from public, anon, authenticated;
grant select, insert, update, delete on table public.push_dispatches to service_role;

-- ── Where the trigger should deliver. Empty until an operator sets it. ──
create schema if not exists private;

revoke all on schema private from public, anon, authenticated;

create table private.push_dispatch (
  id           int primary key check (id = 1),
  function_url text not null,
  secret       text not null,
  updated_at   timestamptz not null default now()
);

alter table private.push_dispatch enable row level security;

revoke all on table private.push_dispatch from public, anon, authenticated;

comment on table private.push_dispatch is
  'Singleton. function_url is https://<project-ref>.supabase.co/functions/v1/send-push. secret matches the PUSH_FN_SECRET function secret. Insert the row in the database console; do not commit it.';

-- ── Claim the event once, then queue the HTTP call. ───────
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

drop trigger if exists orders_status_push on public.orders;
create trigger orders_status_push
  after update on public.orders
  for each row execute procedure public.enqueue_laundry_status_push();

drop trigger if exists retail_orders_status_push on public.retail_orders;
create trigger retail_orders_status_push
  after update on public.retail_orders
  for each row execute procedure public.enqueue_retail_status_push();

drop trigger if exists stops_assignment_push on public.stops;
create trigger stops_assignment_push
  after insert or update on public.stops
  for each row execute procedure public.enqueue_stop_assignment_push();

-- ── Device tokens. One row per device, reassigned by the signed-in user. ──
alter table public.push_tokens add column id uuid not null default gen_random_uuid();
alter table public.push_tokens add column app text not null default 'consumer'
  check (app in ('consumer', 'driver'));
alter table public.push_tokens drop constraint push_tokens_pkey;
alter table public.push_tokens add primary key (id);
alter table public.push_tokens add constraint push_tokens_token_key unique (token);

drop policy if exists "own tokens" on public.push_tokens;
create policy "read own tokens" on public.push_tokens
  for select to authenticated
  using (auth.uid() = user_id);

revoke insert, update, delete on public.push_tokens from public, anon, authenticated;
grant select on public.push_tokens to authenticated;
grant select, insert, update, delete on public.push_tokens to service_role;

create or replace function public.register_push_token(p_token text, p_platform text, p_app text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if p_token is null or btrim(p_token) = '' then
    raise exception 'token required';
  end if;
  if p_platform not in ('ios', 'android', 'web') then
    raise exception 'platform must be ios, android, or web';
  end if;
  if p_app not in ('consumer', 'driver') then
    raise exception 'app must be consumer or driver';
  end if;

  delete from public.push_tokens
  where token = p_token and user_id is distinct from auth.uid();

  insert into public.push_tokens (user_id, token, platform, app, updated_at)
  values (auth.uid(), p_token, p_platform, p_app, now())
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        app = excluded.app,
        updated_at = now();
end;
$$;

create or replace function public.unregister_push_token(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if p_token is null or btrim(p_token) = '' then
    return;
  end if;
  delete from public.push_tokens
  where token = p_token and user_id = auth.uid();
end;
$$;

revoke all on function public.register_push_token(text, text, text) from public, anon;
revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.register_push_token(text, text, text) to authenticated;
grant execute on function public.unregister_push_token(text) to authenticated;

revoke all on function public.post_push_http(jsonb) from public, anon, authenticated;
revoke all on function public.dispatch_push(uuid, text, text, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.flush_queued_pushes() from public, anon, authenticated;
revoke all on function public.enqueue_laundry_status_push() from public, anon, authenticated;
revoke all on function public.enqueue_retail_status_push() from public, anon, authenticated;
revoke all on function public.enqueue_stop_assignment_push() from public, anon, authenticated;

-- Every 15 minutes. Rows with not_before still in the future stay put, so this
-- is a no-op except just after 7:00 AM Pacific. pg_cron is optional in local CI.
do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    return;
  end if;
  begin
    create extension if not exists pg_cron;
  exception
    when others then
      raise warning 'pg_cron extension was not created: %', sqlerrm;
      return;
  end;
  begin
    perform cron.unschedule('flush-push-queue');
  exception
    when others then
      null;
  end;
  begin
    perform cron.schedule('flush-push-queue', '*/15 * * * *', 'select public.flush_queued_pushes()');
  exception
    when others then
      raise warning 'push queue was not scheduled: %', sqlerrm;
  end;
end $$;
