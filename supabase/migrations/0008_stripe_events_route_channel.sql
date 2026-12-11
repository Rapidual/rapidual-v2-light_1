-- Stripe webhook idempotency and a private driver-location channel.
--
-- stripe_events is service-role only. A row is inserted as 'processing' to
-- claim the Stripe event id. It becomes 'processed' only after the handler
-- succeeds. A retryable failure sets 'failed' and the same event id can be
-- claimed again. A processing lease older than 2 minutes can be taken over
-- so a crashed worker does not stick. Do not delete rows younger than 3 days:
-- that is Stripe's retry window. There is no cleanup job in this migration.
--
-- route:{routeId} broadcasts are authorized on realtime.messages.
-- Realtime's own check inserts a broadcast row (private defaults to false)
-- and then applies these policies, so the policies key off topic and
-- extension, not the private flag. The client still sets private: true.
-- Publish: the driver assigned to a pending or enroute stop on that route.
-- Subscribe: that driver, a customer with an active stop on that route,
-- and admin or WashHQ staff. Anon has no policy. Presence is not allowed.
-- Topic ids must match route:[A-Za-z0-9][A-Za-z0-9_-]* (same as
-- parseDriverChannel in @rapidual/shared). route:% and route:a:b are denied.
--
-- order-{orderId} and bags-{orderId} stay private. postgres_changes does not
-- arrive on a private channel when public access is off (checked locally
-- against Realtime 2.69 with private_only, including with an
-- extension = 'postgres_changes' SELECT policy). Triggers below call
-- realtime.send(..., private => true) with only the fields the client
-- renders. The broadcast SELECT policy authorizes the owner, an assigned
-- driver, and admin or WashHQ. There is no client INSERT policy.
-- The id must be one uuid. order-% and bags-not-a-uuid are denied.
-- Direct table reads are still filtered by orders and bags RLS.
--
-- realtime.messages already has RLS. Do not ALTER it; postgres is not the
-- owner and that statement aborts the migration.
--
-- Rollback (run by hand; Supabase does not apply down migrations):
--   do $$ begin
--     if pg_has_role(current_user, 'supabase_realtime_admin', 'MEMBER') then
--       execute 'set role supabase_realtime_admin';
--     end if;
--   end $$;
--   drop policy if exists "assigned driver sends route location" on realtime.messages;
--   drop policy if exists "route members receive location" on realtime.messages;
--   drop policy if exists "order members receive order channels" on realtime.messages;
--   reset role;
--   drop trigger if exists orders_broadcast_change on public.orders;
--   drop trigger if exists bags_broadcast_change on public.bags;
--   drop function if exists public.broadcast_order_change();
--   drop function if exists public.broadcast_bag_change();
--   drop function if exists public.can_read_order_channel(text);
--   drop function if exists public.order_channel_id(text);
--   drop function if exists public.can_subscribe_route_location(text);
--   drop function if exists public.can_publish_route_location(text);
--   drop function if exists public.route_channel_id(text);
--   drop function if exists public.release_stripe_event(text, uuid);
--   drop function if exists public.complete_stripe_event(text, uuid);
--   drop function if exists public.claim_stripe_event(text, text);
--   drop table if exists public.stripe_events;

-- ── Processed Stripe event ids ─────────────────────────────
create table public.stripe_events (
  id          text primary key check (char_length(id) between 1 and 255),
  event_type  text not null check (char_length(event_type) between 1 and 120),
  status      text not null check (status in ('processing', 'processed', 'failed')),
  lease       uuid not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index stripe_events_created_at_idx on public.stripe_events (created_at);

comment on table public.stripe_events is
  'Stripe webhook event ids. Service role only. processing is a lease; processed is written after the handler succeeds; failed is retryable.';

alter table public.stripe_events enable row level security;

revoke all on table public.stripe_events from public, anon, authenticated;
grant select, insert, update, delete on table public.stripe_events to service_role;

-- No policies, and anon/authenticated have no grants. service_role bypasses RLS.
-- The claim functions below are the API.

create or replace function public.claim_stripe_event(p_id text, p_type text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lease uuid := gen_random_uuid();
  v_inserted text;
  v_row public.stripe_events%rowtype;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'stripe events are service-role only' using errcode = '42501';
  end if;
  if p_id is null or btrim(p_id) = '' or p_type is null or btrim(p_type) = '' then
    raise exception 'stripe event id and type are required' using errcode = '22023';
  end if;

  insert into public.stripe_events (id, event_type, status, lease)
  values (p_id, p_type, 'processing', v_lease)
  on conflict (id) do nothing
  returning id into v_inserted;

  if v_inserted is not null then
    return jsonb_build_object('outcome', 'claimed', 'lease', v_lease);
  end if;

  select * into v_row
  from public.stripe_events
  where id = p_id
  for update;

  if not found then
    insert into public.stripe_events (id, event_type, status, lease)
    values (p_id, p_type, 'processing', v_lease);
    return jsonb_build_object('outcome', 'claimed', 'lease', v_lease);
  end if;

  if v_row.status = 'processed' then
    return jsonb_build_object('outcome', 'duplicate', 'lease', null);
  end if;

  if v_row.status = 'failed'
     or (v_row.status = 'processing' and v_row.updated_at < now() - interval '2 minutes')
  then
    update public.stripe_events
      set status = 'processing',
          lease = v_lease,
          event_type = p_type,
          updated_at = now()
      where id = p_id
        and lease = v_row.lease
        and status = v_row.status;
    if found then
      return jsonb_build_object('outcome', 'claimed', 'lease', v_lease);
    end if;
  end if;

  return jsonb_build_object('outcome', 'inflight', 'lease', null);
end;
$$;

create or replace function public.complete_stripe_event(p_id text, p_lease uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'stripe events are service-role only' using errcode = '42501';
  end if;
  update public.stripe_events
    set status = 'processed', updated_at = now()
    where id = p_id and lease = p_lease and status = 'processing';
  return found;
end;
$$;

create or replace function public.release_stripe_event(p_id text, p_lease uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'stripe events are service-role only' using errcode = '42501';
  end if;
  update public.stripe_events
    set status = 'failed', updated_at = now()
    where id = p_id and lease = p_lease and status = 'processing';
  return found;
end;
$$;

revoke all on function public.claim_stripe_event(text, text) from public, anon, authenticated;
revoke all on function public.complete_stripe_event(text, uuid) from public, anon, authenticated;
revoke all on function public.release_stripe_event(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_stripe_event(text, text) to service_role;
grant execute on function public.complete_stripe_event(text, uuid) to service_role;
grant execute on function public.release_stripe_event(text, uuid) to service_role;

-- ── Private route:{routeId} broadcast ──────────────────────
create or replace function public.route_channel_id(p_topic text)
returns text
language sql
immutable
as $$
  select (regexp_match(p_topic, '^route:([A-Za-z0-9][A-Za-z0-9_-]*)$'))[1]
$$;

create or replace function public.can_publish_route_location(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.stops s
    left join public.orders o on o.id = s.order_id
    left join public.retail_orders r on r.id = s.retail_order_id
    where s.assigned_driver_id = (select auth.uid())
      and s.status in ('pending', 'enroute')
      and coalesce(s.route_id, o.route_id, r.route_id) = public.route_channel_id(p_topic)
  )
$$;

create or replace function public.can_subscribe_route_location(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.route_channel_id(p_topic) is not null
    and (
      public.is_admin()
      or public.is_washhq()
      or public.can_publish_route_location(p_topic)
      or exists (
        select 1
        from public.orders o
        join public.stops s on s.order_id = o.id
        where o.user_id = (select auth.uid())
          and o.stage <> 'delivered'
          and s.status in ('pending', 'enroute')
          and coalesce(s.route_id, o.route_id) = public.route_channel_id(p_topic)
      )
      or exists (
        select 1
        from public.retail_orders r
        join public.stops s on s.retail_order_id = r.id
        where r.user_id = (select auth.uid())
          and r.status in ('paid', 'out_for_delivery')
          and s.status in ('pending', 'enroute')
          and coalesce(s.route_id, r.route_id) = public.route_channel_id(p_topic)
      )
    )
$$;

revoke all on function public.route_channel_id(text) from public;
revoke all on function public.can_publish_route_location(text) from public, anon;
revoke all on function public.can_subscribe_route_location(text) from public, anon;
grant execute on function public.route_channel_id(text) to anon, authenticated, service_role;
grant execute on function public.can_publish_route_location(text) to authenticated, service_role;
grant execute on function public.can_subscribe_route_location(text) to authenticated, service_role;

-- order-{uuid} and bags-{uuid}. Same audience: customer, assigned driver, staff.
create or replace function public.order_channel_id(p_topic text)
returns uuid
language sql
immutable
as $$
  select public.safe_uuid((regexp_match(
    p_topic,
    '^(?:order|bags)-([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$'
  ))[1])
$$;

create or replace function public.can_read_order_channel(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.order_channel_id(p_topic) is not null
    and public.can_see_laundry_order(public.order_channel_id(p_topic))
$$;

revoke all on function public.order_channel_id(text) from public;
revoke all on function public.can_read_order_channel(text) from public, anon;
grant execute on function public.order_channel_id(text) to anon, authenticated, service_role;
grant execute on function public.can_read_order_channel(text) to authenticated, service_role;

-- Private broadcasts. realtime.send inserts as the function owner and swallows
-- its own errors; these wrappers swallow too so a missing Realtime install
-- cannot block an order or bag write. Payloads are the fields the apps render.
create or replace function public.broadcast_order_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    perform realtime.send(
      jsonb_build_object(
        'stage', new.stage,
        'updated_at', new.updated_at,
        'bag_count', new.bag_count
      ),
      'UPDATE',
      'order-' || new.id::text,
      true
    );
  exception when others then
    raise warning 'order channel broadcast failed: %', sqlerrm;
  end;
  return new;
end;
$$;

create or replace function public.broadcast_bag_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order uuid := coalesce(new.order_id, old.order_id);
begin
  begin
    perform realtime.send(
      jsonb_build_object('order_id', v_order),
      'change',
      'bags-' || v_order::text,
      true
    );
  exception when others then
    raise warning 'bag channel broadcast failed: %', sqlerrm;
  end;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.broadcast_order_change() from public, anon, authenticated;
revoke all on function public.broadcast_bag_change() from public, anon, authenticated;

drop trigger if exists orders_broadcast_change on public.orders;
create trigger orders_broadcast_change
  after update on public.orders
  for each row execute procedure public.broadcast_order_change();

drop trigger if exists bags_broadcast_change on public.bags;
create trigger bags_broadcast_change
  after insert or update or delete on public.bags
  for each row execute procedure public.broadcast_bag_change();

-- Read: join and receive. Write: publish. Realtime checks each separately.
-- Local and CI postgres can assume supabase_realtime_admin, which owns this
-- table. Hosted postgres is not a member and can create the policies directly.
-- A bare SET ROLE there fails with "permission denied to set role".
do $$ begin
  if pg_has_role(current_user, 'supabase_realtime_admin', 'MEMBER') then
    execute 'set role supabase_realtime_admin';
  end if;
end $$;

create policy "route members receive location"
on realtime.messages
for select
to authenticated
using (
  realtime.messages.extension = 'broadcast'
  and realtime.messages.topic = (select realtime.topic())
  and public.can_subscribe_route_location((select realtime.topic()))
);

create policy "assigned driver sends route location"
on realtime.messages
for insert
to authenticated
with check (
  realtime.messages.extension = 'broadcast'
  and realtime.messages.topic = (select realtime.topic())
  and public.can_publish_route_location((select realtime.topic()))
);

-- Subscribe only. Triggers publish via realtime.send (private broadcast).
-- No client INSERT policy.
create policy "order members receive order channels"
on realtime.messages
for select
to authenticated
using (
  realtime.messages.extension = 'broadcast'
  and realtime.messages.topic = (select realtime.topic())
  and public.can_read_order_channel((select realtime.topic()))
);

reset role;
