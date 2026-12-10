-- Push delivery for laundry status, retail status, and driver stop assignment.
--
-- 0007–0009 are left for other branches. This migration is 0010 on purpose.
--
-- Customer pushes (at most once per order per event):
--   laundry stage picked_up                  → pickup complete
--   laundry stage driver_enroute_delivery    → out for delivery
--   laundry stage delivered                  → delivered
--   retail status out_for_delivery           → out for delivery
--   retail status delivered                  → delivered
-- A retail store pickup is announced as "out for delivery" because completing
-- that stop is what writes retail_orders.status = out_for_delivery. There is
-- no separate retail pickup-complete status.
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
--   drop function if exists public.dispatch_push(uuid, text, text, text, text, text);
--   alter table public.notifications drop column if exists dedupe_key;
--   drop table if exists public.push_dispatches;
--   drop table if exists private.push_dispatch;

-- ── Dedupe log. Clients cannot read or write it. ──────────
create table public.push_dispatches (
  dedupe_key         text primary key check (length(btrim(dedupe_key)) > 0),
  user_id            uuid not null references auth.users (id) on delete cascade,
  title              text not null,
  body               text not null,
  icon               text not null default 'notifications',
  url                text,
  inbox_at           timestamptz,
  push_attempted_at  timestamptz,
  delivered_at       timestamptz,
  created_at         timestamptz not null default now()
);

create index push_dispatches_user_idx on public.push_dispatches (user_id);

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
create or replace function public.dispatch_push(
  p_user uuid,
  p_dedupe text,
  p_title text,
  p_body text,
  p_icon text,
  p_url text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_schema text;
  v_count int;
  v_request_id bigint;
begin
  insert into public.push_dispatches (dedupe_key, user_id, title, body, icon, url)
  values (p_dedupe, p_user, p_title, p_body, p_icon, p_url)
  on conflict (dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    return;
  end if;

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
      jsonb_build_object(
        'userId', p_user,
        'title', p_title,
        'body', p_body,
        'icon', p_icon,
        'dedupeKey', p_dedupe,
        'url', p_url
      ),
      jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-secret', v_secret
      ),
      5000;
  exception
    when others then
      raise warning 'push dispatch failed for %: %', p_dedupe, sqlerrm;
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
  v_title text;
  v_body text;
  v_icon text;
begin
  if new.stage is not distinct from old.stage then
    return new;
  end if;

  if new.stage = 'picked_up' then
    v_event := 'pickup_completed';
    v_title := 'Pickup complete';
    v_body := 'We have your laundry. It is on the way to WashHQ.';
    v_icon := 'checkmark-circle';
  elsif new.stage = 'driver_enroute_delivery' then
    v_event := 'out_for_delivery';
    v_title := 'Out for delivery';
    v_body := 'Your laundry is on the way back to you.';
    v_icon := 'car';
  elsif new.stage = 'delivered' then
    v_event := 'delivered';
    v_title := 'Delivered';
    v_body := 'Your laundry was dropped off.';
    v_icon := 'home';
  else
    return new;
  end if;

  perform public.dispatch_push(
    new.user_id,
    'laundry:' || new.id::text || ':' || v_event,
    v_title,
    v_body,
    v_icon,
    '/orders/' || new.id::text
  );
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
  v_title text;
  v_body text;
  v_icon text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'out_for_delivery' then
    v_event := 'out_for_delivery';
    v_title := 'Out for delivery';
    v_body := 'Your order is on the way.';
    v_icon := 'car';
  elsif new.status = 'delivered' then
    v_event := 'delivered';
    v_title := 'Delivered';
    v_body := 'Your order was dropped off.';
    v_icon := 'home';
  else
    return new;
  end if;

  perform public.dispatch_push(
    new.user_id,
    'retail:' || new.id::text || ':' || v_event,
    v_title,
    v_body,
    v_icon,
    '/orders/' || new.id::text
  );
  return new;
end;
$$;

create or replace function public.enqueue_stop_assignment_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
  v_when text;
begin
  if new.assigned_driver_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.assigned_driver_id is not distinct from old.assigned_driver_id then
    return new;
  end if;

  v_kind := case new.kind
    when 'laundry_pickup' then 'Laundry pickup'
    when 'laundry_return' then 'Laundry return'
    when 'retail_store_pickup' then 'Retail store pickup'
    when 'retail_dropoff' then 'Retail drop-off'
    else 'Stop'
  end;
  v_when := (array['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'])[extract(month from new.service_date)::int]
    || ' ' || extract(day from new.service_date)::int;

  perform public.dispatch_push(
    new.assigned_driver_id,
    'assign:' || new.id::text || ':' || new.assigned_driver_id::text,
    'New stop assigned',
    v_kind || ' for ' || new.customer_name || ' on ' || v_when || '.',
    'map',
    '/stop/' || new.id::text
  );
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

revoke all on function public.dispatch_push(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.enqueue_laundry_status_push() from public, anon, authenticated;
revoke all on function public.enqueue_retail_status_push() from public, anon, authenticated;
revoke all on function public.enqueue_stop_assignment_push() from public, anon, authenticated;
