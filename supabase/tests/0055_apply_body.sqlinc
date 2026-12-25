-- On-demand pickup, part 1: jobs, the state machine, and the switch.
-- Design: docs/on-demand-epic.md. Nothing a customer or driver sees changes here.
--
-- A job is one laundry order from request to return. Scheduled orders get one too.
-- Bag scans and stops stay the evidence, as they are today: orders.stage follows
-- them, and a job follows orders.stage. What a job adds is everything around that:
-- the request, the search for a driver, the arrival, and a cancel. Every move is
-- checked here and leaves one row in job_events.
--
-- An on-demand order is created when a driver accepts. A request that finds nobody
-- never becomes an order, so it never shows up in an older app or on a route.
--
-- Everything is off. To see the switches: select value from public.app_settings where key = 'on_demand';

insert into public.app_settings (key, value) values ('on_demand', jsonb_build_object(
  'enabled', false,
  -- Prop 22 is unresolved. "off": nobody gets an offer. "test": only the drivers listed in offer_drivers. "live": everyone.
  'driver_offers', 'off',
  'offer_drivers', '[]'::jsonb,
  -- While enabled is false, these customers can still use it.
  'testers', '[]'::jsonb,
  'min_bags', 2, 'max_bags', 10,
  'trip_fee_cents', 1499, 'night_fee_cents', 500, 'night_start', '22:00', 'night_end', '06:00',
  'cancel_free_seconds', 120, 'cancel_fee_cents', 600, 'wait_seconds', 300, 'wait_fee_cents', 1000,
  'hold_seconds', 600, 'offer_seconds', 20, 'search_seconds', 300, 'choose_seconds', 1800,
  'pay_base_cents', 250, 'pay_minute_cents', 35, 'pay_mile_cents', 40, 'pay_minimum_cents', 800, 'pay_night_cents', 300
)) on conflict (key) do nothing;

create table if not exists public.on_demand_areas (
  zip text primary key references public.service_area_zips (zip),
  enabled boolean not null default true,
  -- 8 AM to 8 PM, every day but closed dates. A closing time before the opening time runs past midnight.
  opens time not null default '08:00',
  closes time not null default '20:00',
  -- Miles around the customer to look in, one ring after another.
  search_miles numeric[] not null default '{3,6,10}',
  check (opens <> closes)
);
-- All 21 pilot ZIPs.
insert into public.on_demand_areas (zip) select z.zip from public.service_area_zips z where z.active on conflict (zip) do nothing;
alter table public.on_demand_areas enable row level security;
revoke all on table public.on_demand_areas from public, anon, authenticated;
grant select, insert, update, delete on table public.on_demand_areas to authenticated;
grant all on table public.on_demand_areas to service_role;
drop policy if exists "admin runs areas" on public.on_demand_areas;
create policy "admin runs areas" on public.on_demand_areas for all to authenticated using (public.is_admin()) with check (public.is_admin());

do $$ begin
create type public.job_state as enum (
  'requested', 'offering', 'no_driver', 'accepted', 'en_route', 'arrived', 'picked_up', 'at_washhq', 'counted', 'ready', 'out_for_delivery', 'delivered', 'canceled', 'expired'
);
exception when duplicate_object then null;
end $$;

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('on_demand', 'scheduled')),
  state public.job_state not null default 'requested',
  user_id uuid references auth.users (id) on delete set null,
  address_id uuid references public.addresses (id) on delete set null,
  zip text,
  lat double precision,
  lng double precision,
  order_id uuid unique references public.orders (id) on delete set null,
  driver_id uuid references public.profiles (id) on delete set null,
  bags integer not null check (bags between 1 and 40),
  handoff text not null default 'in_person' check (handoff in ('in_person', 'leave_at_door')),
  instructions text check (length(instructions) <= 300),
  preferences jsonb not null default '{}',
  return_mode text not null default 'scheduled' check (return_mode in ('scheduled', 'on_demand')),
  -- What the customer agreed to, in cents. Null for a scheduled job.
  bag_cents integer check (bag_cents >= 0),
  trip_fee_cents integer not null default 0 check (trip_fee_cents >= 0),
  night_fee_cents integer not null default 0 check (night_fee_cents >= 0),
  cancel_fee_cents integer check (cancel_fee_cents >= 0),
  -- Makes a double tap one job.
  client_request_id uuid,
  hold_confirmed_at timestamptz,
  search_started_at timestamptz,
  matched_at timestamptz,
  arrived_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, client_request_id),
  check (mode = 'scheduled' or (bag_cents is not null and client_request_id is not null))
);
create index if not exists jobs_active on public.jobs (state, created_at) where state in ('requested', 'offering', 'no_driver', 'accepted', 'en_route', 'arrived');
create index if not exists jobs_driver on public.jobs (driver_id) where driver_id is not null;
-- One live request at a time for each customer.
create unique index if not exists jobs_one_request on public.jobs (user_id)
  where mode = 'on_demand' and state in ('requested', 'offering', 'no_driver', 'accepted', 'en_route', 'arrived');
comment on table public.jobs is 'Written only by server functions. private.move_job() is the only thing that changes state.';

create table if not exists public.job_events (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.jobs (id) on delete cascade,
  from_state public.job_state,
  to_state public.job_state not null,
  -- customer, driver, washhq, admin, or server.
  actor text not null check (actor in ('customer', 'driver', 'washhq', 'admin', 'server')),
  actor_id uuid references auth.users (id) on delete set null,
  reason text check (length(reason) <= 120),
  at timestamptz not null default clock_timestamp()
);
create index if not exists job_events_job on public.job_events (job_id, id);

alter table public.jobs enable row level security;
alter table public.job_events enable row level security;
revoke all on table public.jobs, public.job_events from public, anon, authenticated;
grant select on table public.jobs, public.job_events to authenticated;
grant select on table public.jobs, public.job_events to service_role;
drop policy if exists "own job or admin" on public.jobs;
create policy "own job or admin" on public.jobs for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "own job history or admin" on public.job_events;
create policy "own job history or admin" on public.job_events for select to authenticated
  using (public.is_admin() or exists (select 1 from public.jobs j where j.id = job_id and j.user_id = auth.uid()));

create or replace function private.on_demand(p_key text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$ select s.value -> p_key from public.app_settings s where s.key = 'on_demand' $$;
create or replace function private.on_demand_int(p_key text)
returns integer
language sql
stable
security definer
set search_path = public
as $$ select (private.on_demand(p_key) #>> '{}')::integer $$;

-- ── The state machine ──────────────────────────────────────
create or replace function private.job_move_allowed(p_from public.job_state, p_to public.job_state, p_mode text)
returns boolean
language sql
immutable
as $$
  select case p_from
    when 'requested' then p_to in ('offering', 'accepted', 'expired', 'canceled')
    when 'offering' then p_to in ('accepted', 'no_driver', 'canceled')
    when 'no_driver' then p_to in ('offering', 'expired', 'canceled')
    -- A driver who drops an on-demand job sends it back to the search. A scheduled one waits for an admin.
    when 'accepted' then p_to in ('en_route', 'canceled') or p_to = (case p_mode when 'on_demand' then 'offering' else 'requested' end)::public.job_state
    when 'en_route' then p_to in ('arrived', 'canceled') or p_to = (case p_mode when 'on_demand' then 'offering' else 'accepted' end)::public.job_state
    when 'arrived' then p_to in ('picked_up', 'canceled')
    when 'picked_up' then p_to = 'at_washhq'
    when 'at_washhq' then p_to = 'counted'
    when 'counted' then p_to = 'ready'
    when 'ready' then p_to = 'out_for_delivery'
    when 'out_for_delivery' then p_to in ('delivered', 'ready')
    else false
  end;
$$;

/* The only writer of jobs.state. The caller holds the row's lock. */
create or replace function private.move_job(p_job uuid, p_to public.job_state, p_actor text, p_actor_id uuid default null, p_reason text default null)
returns public.jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
  v_from public.job_state;
begin
  select * into v from public.jobs where id = p_job for update;
  if v.id is null then
    raise exception 'That job is gone' using errcode = '22023';
  end if;
  if not private.job_move_allowed(v.state, p_to, v.mode) then
    raise exception 'A job can''t go from % to %', v.state, p_to using errcode = 'P0001', hint = v.state::text;
  end if;
  v_from := v.state;
  update public.jobs set
    state = p_to, updated_at = now(),
    search_started_at = case when p_to = 'offering' then now() else search_started_at end,
    matched_at = case when p_to = 'accepted' then now() when p_to in ('offering', 'requested') then null else matched_at end,
    arrived_at = case when p_to = 'arrived' then now() when p_to in ('offering', 'requested') then null else arrived_at end,
    driver_id = case when p_to in ('offering', 'requested', 'no_driver') then null else driver_id end,
    ended_at = case when p_to in ('delivered', 'canceled', 'expired') then now() end
  where id = p_job returning * into v;
  insert into public.job_events (job_id, from_state, to_state, actor, actor_id, reason) values (p_job, v_from, p_to, p_actor, p_actor_id, p_reason);
  return v;
end;
$$;

/* Who is asking, for the audit row. */
create or replace function private.job_actor(p_job public.jobs)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when auth.uid() is null then 'server'
    when auth.uid() = p_job.user_id then 'customer'
    when auth.uid() = p_job.driver_id or exists (select 1 from public.stops s where s.order_id = p_job.order_id and s.assigned_driver_id = auth.uid()) then 'driver'
    when exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_washhq) then 'washhq'
    when public.is_admin() then 'admin'
    else 'server' end;
$$;

-- ── Following the bags ─────────────────────────────────────
/* Where the bags say a job is. Null while nobody has touched them. */
create or replace function private.job_state_for_stage(p_stage public.order_stage)
returns public.job_state
language sql
immutable
as $$
  select (case p_stage
    when 'driver_enroute_pickup' then 'en_route' when 'picked_up' then 'picked_up' when 'at_washhq' then 'at_washhq'
    when 'washing' then 'counted' when 'folding' then 'counted' when 'quality_check' then 'ready'
    when 'driver_enroute_delivery' then 'out_for_delivery' when 'delivered' then 'delivered' end)::public.job_state;
$$;

/* Walks a job forward one legal move at a time, so a scan that skips a step still leaves a whole history. */
create or replace function private.follow_order(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c_path constant public.job_state[] := array['requested', 'accepted', 'en_route', 'arrived', 'picked_up', 'at_washhq', 'counted', 'ready', 'out_for_delivery', 'delivered'];
  v public.jobs;
  v_to public.job_state;
  v_driver uuid;
  v_actor text;
  v_at integer;
  v_end integer;
begin
  select * into v from public.jobs where order_id = p_order for update;
  if v.id is null or v.state in ('delivered', 'canceled', 'expired') then
    return;
  end if;
  v_actor := private.job_actor(v);
  select private.job_state_for_stage(o.stage) into v_to from public.orders o where o.id = p_order;
  select s.assigned_driver_id into v_driver from public.stops s where s.order_id = p_order and s.kind = 'laundry_pickup' order by s.created_at limit 1;
  if v_to is null then
    v_to := case when v_driver is null then 'requested' else 'accepted' end;
  end if;
  if v.mode = 'scheduled' and v.state in ('requested', 'accepted', 'en_route') and v.driver_id is distinct from v_driver then
    update public.jobs set driver_id = v_driver where id = v.id;
  end if;
  v_at := array_position(c_path, v.state);
  v_end := array_position(c_path, v_to);
  if v_at is null or v_end is null or v_at = v_end then
    return;
  end if;
  if v_end < v_at then
    -- Backward is a driver taken off before pickup, or a delivery that has to be tried again.
    if v.state = 'out_for_delivery' and v_to = 'ready' then
      perform private.move_job(v.id, 'ready', v_actor, auth.uid(), 'not delivered');
    elsif v.mode = 'scheduled' and v.state = 'en_route' and v_to in ('accepted', 'requested') then
      perform private.move_job(v.id, 'accepted', v_actor, auth.uid(), 'route changed');
      if v_to = 'requested' then
        perform private.move_job(v.id, 'requested', v_actor, auth.uid(), 'driver removed');
      end if;
    elsif v.mode = 'scheduled' and v.state = 'accepted' and v_to = 'requested' then
      perform private.move_job(v.id, 'requested', v_actor, auth.uid(), 'driver removed');
    end if;
    return;
  end if;
  for i in v_at + 1 .. v_end loop
    perform private.move_job(v.id, c_path[i], v_actor, auth.uid(), case when i < v_end then 'followed the bags' end);
  end loop;
end;
$$;

create or replace function private.jobs_follow_orders()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    -- An on-demand order already has its job, which is linked to it next.
    if exists (select 1 from private.on_demand_orders d where d.order_id = new.id) then
      return null;
    end if;
    if not exists (select 1 from public.jobs j where j.order_id = new.id) then
      insert into public.jobs (mode, user_id, address_id, zip, order_id, bags, preferences)
      values ('scheduled', new.user_id, new.address_id, new.zip, new.id, greatest(1, least(40, coalesce(new.estimated_bag_count, new.bag_count, 1))), coalesce(new.preferences, '{}'))
      on conflict (order_id) do nothing;
      insert into public.job_events (job_id, to_state, actor, actor_id, reason)
      select j.id, 'requested', private.job_actor(j), auth.uid(), 'booked' from public.jobs j where j.order_id = new.id;
    end if;
    perform private.follow_order(new.id);
  elsif new.stage is distinct from old.stage then
    perform private.follow_order(new.id);
  end if;
  return null;
end;
$$;
-- After provision_laundry_order, which makes the stops. Triggers run in name order.
-- Not "update of stage": a trigger works the stage out, so it's never in the statement.
drop trigger if exists orders_zz_job on public.orders;
create trigger orders_zz_job after insert or update on public.orders for each row execute function private.jobs_follow_orders();

create or replace function private.jobs_follow_stops()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'laundry_pickup' and new.order_id is not null and new.assigned_driver_id is distinct from old.assigned_driver_id then
    perform private.follow_order(new.order_id);
  end if;
  return null;
end;
$$;
drop trigger if exists stops_zz_job on public.stops;
create trigger stops_zz_job after update of assigned_driver_id on public.stops for each row execute function private.jobs_follow_stops();

/* Canceling a scheduled order deletes it, as before. Its job stays, marked canceled. */
create or replace function private.job_order_deleted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
begin
  select * into v from public.jobs where order_id = old.id for update;
  -- Deleting the order would skip the cancel fee, which is the driver's. cancel_job() settles it.
  if v.mode = 'on_demand' and coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Cancel this from Pick up now' using errcode = 'P0001', hint = 'on_demand';
  end if;
  if v.id is not null and private.job_move_allowed(v.state, 'canceled', v.mode) then
    perform private.move_job(v.id, 'canceled', private.job_actor(v), auth.uid(), 'order removed');
  end if;
  return old;
end;
$$;
drop trigger if exists orders_zz_job_canceled on public.orders;
create trigger orders_zz_job_canceled before delete on public.orders for each row execute function private.job_order_deleted();

/* When an account is deleted, what's left of its jobs names nobody and no place. */
create or replace function private.forget_job_person()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.user_id is null and old.user_id is not null then
    new.lat := null;
    new.lng := null;
    new.instructions := null;
    new.address_id := null;
    new.preferences := '{}';
  end if;
  return new;
end;
$$;
drop trigger if exists jobs_forget_person on public.jobs;
create trigger jobs_forget_person before update of user_id on public.jobs for each row execute function private.forget_job_person();

-- Orders already on the books. Finished ones get no job.
insert into public.jobs (mode, state, user_id, address_id, zip, order_id, driver_id, bags, preferences, created_at)
select 'scheduled', coalesce(private.job_state_for_stage(o.stage), case when s.assigned_driver_id is null then 'requested' else 'accepted' end::public.job_state),
  o.user_id, o.address_id, o.zip, o.id, s.assigned_driver_id, greatest(1, least(40, coalesce(o.estimated_bag_count, o.bag_count, 1))), coalesce(o.preferences, '{}'), o.created_at
from public.orders o
left join lateral (select x.assigned_driver_id from public.stops x where x.order_id = o.id and x.kind = 'laundry_pickup' order by x.created_at limit 1) s on true
where o.stage <> 'delivered'
on conflict (order_id) do nothing;
insert into public.job_events (job_id, to_state, actor, reason) select j.id, j.state, 'server', 'already booked' from public.jobs j where not exists (select 1 from public.job_events e where e.job_id = j.id);

-- ── Is it open, and what does it cost ──────────────────────
create or replace function private.is_night(p_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case when n.a < n.b then n.t >= n.a and n.t < n.b else n.t >= n.a or n.t < n.b end
  from (select (p_at at time zone 'America/Los_Angeles')::time as t, (private.on_demand('night_start') #>> '{}')::time as a, (private.on_demand('night_end') #>> '{}')::time as b) n;
$$;

create or replace function private.area_open_at(p_zip text, p_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select a.enabled and case
        when a.opens < a.closes then t.at::time >= a.opens and t.at::time < a.closes
        else t.at::time >= a.opens or t.at::time < a.closes end
    from public.on_demand_areas a, (select p_at at time zone 'America/Los_Angeles' as at) t
    where a.zip = p_zip
  ), false) and public.closed_date_name((p_at at time zone 'America/Los_Angeles')::date) is null;
$$;

/*
 * Can this address ask for a driver right now, and if not, why and when.
 * reason: open, off, area, closed_date, hours, or unpaid.
 */
create or replace function public.on_demand_status(p_address uuid, p_at timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_zip text;
  v_reason text;
  v_next timestamptz;
  v_on boolean;
begin
  select a.zip into v_zip from public.addresses a where a.id = p_address and (a.user_id = auth.uid() or public.is_admin() or auth.role() = 'service_role');
  if v_zip is null then
    raise exception 'Address not found' using errcode = '42501';
  end if;
  v_on := coalesce((private.on_demand('enabled'))::boolean, false) or coalesce(private.on_demand('testers') ? (select a.user_id::text from public.addresses a where a.id = p_address), false);
  v_reason := case
    when not v_on then 'off'
    when not exists (select 1 from public.on_demand_areas x join public.service_area_zips z using (zip) where x.zip = v_zip and x.enabled and z.active) then 'area'
    when public.booking_blocked_for((select a.user_id from public.addresses a where a.id = p_address)) then 'unpaid'
    when public.closed_date_name((p_at at time zone 'America/Los_Angeles')::date) is not null then 'closed_date'
    when not private.area_open_at(v_zip, p_at) then 'hours'
    else 'open' end;
  if v_reason in ('closed_date', 'hours') then
    -- The next half hour it's open, within two weeks.
    select min(g) into v_next from generate_series(date_trunc('hour', p_at), p_at + interval '14 days', interval '30 minutes') g where g > p_at and private.area_open_at(v_zip, g);
  end if;
  return jsonb_build_object('open', v_reason = 'open', 'reason', v_reason, 'opens_at', v_next,
    'closed_for', case when v_reason = 'closed_date' then public.closed_date_name((p_at at time zone 'America/Los_Angeles')::date) end,
    'night', private.is_night(p_at), 'min_bags', private.on_demand('min_bags'), 'max_bags', private.on_demand('max_bags'),
    'trip_fee_cents', private.on_demand('trip_fee_cents'), 'night_fee_cents', case when private.is_night(p_at) then private.on_demand_int('night_fee_cents') else 0 end,
    'ready_by', public.next_service_day((p_at at time zone 'America/Los_Angeles')::date));
end;
$$;

-- ── Asking for a driver (service role, from request-pickup) ─
/* The price is worked out by the caller for the bags, and here for the trip. If it isn't what the customer saw, nothing is made. */
create or replace function public.open_job(
  p_user uuid, p_address uuid, p_bags integer, p_bag_cents integer, p_seen_cents integer, p_client_request uuid,
  p_handoff text default 'in_person', p_instructions text default null, p_return_mode text default 'scheduled', p_preferences jsonb default '{}'
)
returns public.jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
  v_status jsonb;
  v_trip integer;
  v_night integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('open_job:' || p_user::text, 0));
  -- A double tap, or a retry after losing signal, is the same job.
  select * into v from public.jobs where user_id = p_user and client_request_id = p_client_request;
  if v.id is not null then
    return v;
  end if;
  if not exists (select 1 from public.addresses a where a.id = p_address and a.user_id = p_user and a.lat is not null and a.lng is not null) then
    raise exception 'Confirm the pin for this address first' using errcode = '22023', hint = 'address';
  end if;
  -- An account being deleted can't book an order. Say so now, not when a driver accepts.
  if exists (select 1 from public.profiles p where p.id = p_user and p.deletion_pending_at is not null) then
    raise exception 'This account is being deleted' using errcode = 'P0001', hint = 'deleting';
  end if;
  if exists (select 1 from public.jobs j where j.user_id = p_user and j.mode = 'on_demand' and j.state in ('requested', 'offering', 'no_driver', 'accepted', 'en_route', 'arrived')) then
    raise exception 'You already have a pickup on the way' using errcode = 'P0001', hint = 'active';
  end if;
  v_status := public.on_demand_status(p_address);
  if not (v_status ->> 'open')::boolean then
    raise exception 'Pick up now is not open here' using errcode = 'P0001', hint = v_status ->> 'reason';
  end if;
  if p_bags is null or p_bags < private.on_demand_int('min_bags') or p_bags > private.on_demand_int('max_bags') then
    raise exception 'That is not a number of bags we can pick up now' using errcode = '22023', hint = 'bags';
  end if;
  if coalesce(p_return_mode, '') not in ('scheduled', 'on_demand') then
    raise exception 'Choose how it comes back' using errcode = '22023', hint = 'return';
  end if;
  v_trip := private.on_demand_int('trip_fee_cents') * case p_return_mode when 'on_demand' then 2 else 1 end;
  v_night := (v_status ->> 'night_fee_cents')::integer;
  if p_seen_cents is distinct from p_bag_cents + v_trip + v_night then
    raise exception 'The price changed' using errcode = 'P0001', hint = 'price';
  end if;
  insert into public.jobs (mode, user_id, address_id, zip, lat, lng, bags, handoff, instructions, preferences, return_mode, bag_cents, trip_fee_cents, night_fee_cents, client_request_id)
  select 'on_demand', p_user, a.id, a.zip, a.lat, a.lng, p_bags, p_handoff, nullif(btrim(p_instructions), ''), coalesce(p_preferences, '{}'), p_return_mode, p_bag_cents, v_trip, v_night, p_client_request
  from public.addresses a where a.id = p_address returning * into v;
  insert into public.job_events (job_id, to_state, actor, actor_id, reason) values (v.id, 'requested', 'customer', p_user, 'pick up now');
  return v;
end;
$$;

/* The hold went through, so the search can start. Safe to call twice. */
create or replace function public.confirm_job_hold(p_job uuid)
returns public.jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
begin
  select * into v from public.jobs where id = p_job and mode = 'on_demand' for update;
  if v.id is null then
    raise exception 'That job is gone' using errcode = '22023';
  end if;
  if v.hold_confirmed_at is null and v.state = 'requested' then
    update public.jobs set hold_confirmed_at = now() where id = p_job;
    v := private.move_job(p_job, 'offering', 'server', null, 'hold confirmed');
  end if;
  return v;
end;
$$;

/* After "no drivers nearby", the customer asks us to keep looking. */
create or replace function public.keep_looking(p_job uuid)
returns public.jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
begin
  select * into v from public.jobs where id = p_job and user_id = auth.uid() for update;
  if v.id is null then
    raise exception 'That pickup is gone' using errcode = '42501';
  end if;
  if v.state = 'offering' then
    return v;
  end if;
  return private.move_job(p_job, 'offering', 'customer', auth.uid(), 'keep looking');
end;
$$;

/* What canceling costs at this moment, before the customer says yes. */
create or replace function private.cancel_fee(p_job public.jobs, p_at timestamptz default now())
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_job.mode = 'scheduled' or p_job.driver_id is null or p_job.matched_at is null then 0
    when p_job.state = 'arrived' and p_at >= p_job.arrived_at + make_interval(secs => private.on_demand_int('wait_seconds')) then private.on_demand_int('wait_fee_cents')
    when p_at >= p_job.matched_at + make_interval(secs => private.on_demand_int('cancel_free_seconds')) then private.on_demand_int('cancel_fee_cents')
    else 0 end;
$$;
create or replace function public.cancel_quote(p_job uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v public.jobs;
begin
  select * into v from public.jobs where id = p_job and (user_id = auth.uid() or public.is_admin());
  if v.id is null then
    raise exception 'That pickup is gone' using errcode = '42501';
  end if;
  if not private.job_move_allowed(v.state, 'canceled', v.mode) then
    raise exception 'We already have your bags' using errcode = 'P0001', hint = 'too_late';
  end if;
  return private.cancel_fee(v);
end;
$$;

/*
 * Cancels an on-demand job (service role, from cancel-job, which settles the hold
 * after). p_agreed_cents is the fee the customer saw. If it has gone up since,
 * nothing happens and they're asked again. When Rapidual cancels, it's free.
 */
create or replace function public.cancel_job(p_job uuid, p_actor text, p_actor_id uuid, p_agreed_cents integer default 0, p_reason text default null)
returns public.jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
  v_order uuid;
  v_fee integer;
begin
  -- The order first, then the job. A bag scan locks them in that order too.
  select j.order_id into v_order from public.jobs j where j.id = p_job;
  if v_order is not null then
    perform 1 from public.orders o where o.id = v_order for update;
  end if;
  select * into v from public.jobs where id = p_job and mode = 'on_demand' for update;
  if v.id is null then
    raise exception 'That pickup is gone' using errcode = '22023';
  end if;
  if v.state = 'canceled' then
    return v;
  end if;
  if p_actor = 'customer' and v.user_id is distinct from p_actor_id then
    raise exception 'That pickup is gone' using errcode = '42501';
  end if;
  if not private.job_move_allowed(v.state, 'canceled', v.mode) then
    raise exception 'We already have your bags' using errcode = 'P0001', hint = 'too_late';
  end if;
  v_fee := case when p_actor = 'customer' then private.cancel_fee(v) else 0 end;
  if v_fee > coalesce(p_agreed_cents, 0) then
    raise exception 'The cancel fee changed' using errcode = 'P0001', hint = v_fee::text;
  end if;
  update public.jobs set cancel_fee_cents = v_fee where id = p_job;
  v := private.move_job(p_job, 'canceled', p_actor, p_actor_id, p_reason);
  if v.order_id is not null then
    delete from public.orders where id = v.order_id;
    select * into v from public.jobs where id = p_job;
  end if;
  return v;
end;
$$;

-- ── Turning an accepted request into an order ──────────────
-- Booking hours don't apply to it. Only this row, written inside the same
-- transaction by a server function, tells the booking check to stand aside.
create table if not exists private.on_demand_orders (order_id uuid primary key, route_id text not null, txid bigint not null);
revoke all on table private.on_demand_orders from public, anon, authenticated;

do $wrap$
declare
  v_src text;
begin
  select pg_get_functiondef('public.enforce_order_service_area()'::regprocedure) into v_src;
  v_src := replace(v_src, E'begin\n  -- Touching updated_at', E'begin\n  -- An on-demand order. Its hours were checked when the customer asked.\n  select d.route_id into v_route from private.on_demand_orders d where d.order_id = new.id and (tg_op = \'UPDATE\' or d.txid = txid_current());\n  if v_route is not null then\n    new.route_id := v_route;\n    return new;\n  end if;\n\n  -- Touching updated_at');
  if position('on_demand_orders' in v_src) = 0 then
    raise exception 'enforce_order_service_area() is not the version this migration knows';
  end if;
  execute v_src;
end;
$wrap$;

/* The end of the driver's line for today. Two stops can't share a place in it. */
create or replace function private.next_stop_seq(p_driver uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(max(s.seq), 0) + 1 from public.stops s
  where s.assigned_driver_id = p_driver and s.service_date = (now() at time zone 'America/Los_Angeles')::date;
$$;

/* Makes the order, its tags, and its stops, and puts the driver on the pickup. */
create or replace function private.order_for_job(p_job uuid, p_driver uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
  v_id uuid := gen_random_uuid();
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text := current_setting('request.jwt.claim.role', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
begin
  select * into v from public.jobs where id = p_job;
  insert into private.on_demand_orders (order_id, route_id, txid)
  select v_id, z.route_id, txid_current() from public.service_area_zips z where z.zip = v.zip and z.route_id is not null;
  if not found then
    raise exception 'This ZIP is not on a route yet' using errcode = '23514';
  end if;
  -- The driver tapped Accept, but it's the server that books. Without this, the
  -- guards on orders would treat it as the driver writing someone else's order.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
  insert into public.orders (id, user_id, address_id, zip, bag_count, estimated_bag_count, scheduled_for, preferences)
  values (v_id, v.user_id, v.address_id, v.zip, v.bags, v.bags, now(), v.preferences);
  update public.stops set assigned_driver_id = p_driver, service_date = (now() at time zone 'America/Los_Angeles')::date, seq = private.next_stop_seq(p_driver),
    notes = nullif(concat_ws(E'\n', case when v.handoff = 'leave_at_door' then 'Leave at door' end, v.instructions), '')
  where order_id = v_id and kind = 'laundry_pickup';
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true), set_config('request.jwt.claim.role', coalesce(v_role, ''), true), set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  return v_id;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.on_demand(text)', 'private.on_demand_int(text)', 'private.job_move_allowed(public.job_state, public.job_state, text)',
    'private.move_job(uuid, public.job_state, text, uuid, text)', 'private.job_actor(public.jobs)', 'private.job_state_for_stage(public.order_stage)', 'private.follow_order(uuid)',
    'private.jobs_follow_orders()', 'private.jobs_follow_stops()', 'private.job_order_deleted()', 'private.forget_job_person()', 'private.is_night(timestamptz)', 'private.area_open_at(text, timestamptz)',
    'private.cancel_fee(public.jobs, timestamptz)', 'private.order_for_job(uuid, uuid)', 'private.next_stop_seq(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['open_job(uuid, uuid, integer, integer, integer, uuid, text, text, text, jsonb)', 'confirm_job_hold(uuid)', 'cancel_job(uuid, text, uuid, integer, text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['on_demand_status(uuid, timestamptz)', 'keep_looking(uuid)', 'cancel_quote(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end;
$$;
