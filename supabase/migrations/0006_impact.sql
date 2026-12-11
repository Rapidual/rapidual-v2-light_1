-- Real sustainability numbers. Nothing here is a marketing estimate.
--
-- Bags washed are orders.bag_count where counted_at is set (WashHQ counted them).
-- Shared store stops are completed retail_store_pickup stops on a driver-day
-- that also completed at least one laundry stop. A retail_dropoff does not count.
-- A day stays dual when any completed retail stop shares it with a laundry stop,
-- and miles still use that broader day.
-- Miles saved on a dual day are
--   max(0, laundry_only_m + retail_only_m - combined_m)
-- from route_day_distances. A member's share is that many meters times their
-- completed stops divided by every completed stop that day, converted at
-- 1609.344 m per mile. CO2 kilograms are those miles times
-- impact_factors.co2_g_per_vehicle_mile / 1000.
--
-- The WashHQ depot is the route start and end. Its coordinates stay null until
-- someone sets the real address. While either coordinate is null, miles and
-- CO2 are not computed, even if a distance row exists. Do not invent a location.

-- ── Factors (sourced; not hardcoded in the apps) ───────────
create table public.impact_factors (
  key            text primary key,
  value          numeric not null,
  unit           text not null,
  source         text not null,
  source_url     text not null,
  effective_from date not null
);

insert into public.impact_factors (key, value, unit, source, source_url, effective_from)
values (
  'co2_g_per_vehicle_mile',
  400,
  'g CO2 / vehicle mile',
  'US EPA, EPA-420-F-23-014 (June 2023)',
  'https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle',
  '2023-06-01'
);

comment on table public.impact_factors is
  'Sourced conversion factors. co2_g_per_vehicle_mile is the EPA average passenger vehicle, about 400 g CO2 per mile.';

-- ── Depot. One row, coordinates optional. ──────────────────
create table public.depots (
  id           text primary key,
  name         text not null,
  lat          double precision,
  lng          double precision,
  address_line text,
  updated_at   timestamptz not null default now(),
  constraint depots_coords_pair check (
    (lat is null and lng is null) or (lat is not null and lng is not null)
  )
);

insert into public.depots (id, name, lat, lng, address_line)
values ('washhq', 'WashHQ', null, null, null);

comment on table public.depots is
  'Route start and end. washhq.lat and washhq.lng stay null until the real WashHQ address is confirmed. Miles saved stay unmeasured until both are set.';

-- ── Measured route lengths (written by a later distance job) ─
create table public.route_day_distances (
  driver_id         uuid not null references public.profiles (id) on delete cascade,
  service_date      date not null,
  combined_m        int not null check (combined_m >= 0),
  laundry_only_m    int not null check (laundry_only_m >= 0),
  retail_only_m     int not null check (retail_only_m >= 0),
  stops_with_coords int not null check (stops_with_coords >= 0),
  stops_total       int not null check (stops_total >= 0),
  provider          text not null default 'mapbox_directions_driving',
  computed_at       timestamptz not null default now(),
  primary key (driver_id, service_date)
);

comment on table public.route_day_distances is
  'Driving meters for one driver-day: the combined route, the laundry stops alone, and the retail stops alone. Each route starts and ends at the WashHQ depot. Empty while the depot coordinates are null.';

-- Completed stops per driver-day. security_invoker so a direct read obeys stops RLS.
create view public.impact_driver_days
with (security_invoker = true) as
select
  assigned_driver_id as driver_id,
  service_date,
  count(*) filter (where kind in ('laundry_pickup', 'laundry_return')) as laundry_stops,
  count(*) filter (where kind in ('retail_store_pickup', 'retail_dropoff')) as retail_stops,
  count(*) filter (where kind = 'retail_store_pickup') as store_pickups,
  count(*) as completed_stops
from public.stops
where status = 'completed'
  and assigned_driver_id is not null
group by assigned_driver_id, service_date;

comment on view public.impact_driver_days is
  'Completed stops per driver-day. retail_stops (a store pickup or a retail_dropoff) still makes a day dual with a laundry stop. store_pickups counts only retail_store_pickup.';

-- Meters saved on one driver-day. Null when the depot is unconfigured or no
-- distance row exists. Not granted to client roles.
create or replace function public.impact_day_saved_m(p_driver uuid, p_date date)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1 from public.depots
      where id = 'washhq' and lat is not null and lng is not null
    ) then null
    else (
      select greatest(0, d.laundry_only_m + d.retail_only_m - d.combined_m)
      from public.route_day_distances d
      where d.driver_id = p_driver and d.service_date = p_date
    )
  end;
$$;

-- Shared rollup. p_user and p_order both null means the network (no personal rows).
-- Not granted to client roles; the RPCs below are the API.
create or replace function public.impact_metrics(
  p_user uuid,
  p_order uuid,
  p_from date,
  p_to date
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_depot boolean;
  v_factor numeric;
  v_unit text;
  v_source text;
  v_url text;
  v_bags int := 0;
  v_orders int := 0;
  v_store int := 0;
  v_dual int := 0;
  v_pending int := 0;
  v_meters numeric := 0;
  v_miles numeric;
  v_co2 numeric;
  v_hide boolean;
begin
  select exists (
    select 1 from public.depots
    where id = 'washhq' and lat is not null and lng is not null
  ) into v_depot;

  select value, unit, source, source_url
    into v_factor, v_unit, v_source, v_url
  from public.impact_factors
  where key = 'co2_g_per_vehicle_mile'
  order by effective_from desc
  limit 1;

  v_factor := coalesce(v_factor, 0);

  if p_order is not null then
    select
      count(*) filter (where counted_at is not null)::int,
      coalesce(sum(bag_count) filter (where counted_at is not null), 0)::int
    into v_orders, v_bags
    from public.orders
    where id = p_order;
  elsif p_user is not null then
    select
      count(*) filter (where counted_at is not null)::int,
      coalesce(sum(bag_count) filter (where counted_at is not null), 0)::int
    into v_orders, v_bags
    from public.orders
    where user_id = p_user
      and (p_from is null or (counted_at at time zone 'utc')::date >= p_from)
      and (p_to is null or (counted_at at time zone 'utc')::date <= p_to);
  else
    select
      count(*) filter (where counted_at is not null)::int,
      coalesce(sum(bag_count) filter (where counted_at is not null), 0)::int
    into v_orders, v_bags
    from public.orders
    where (p_from is null or (counted_at at time zone 'utc')::date >= p_from)
      and (p_to is null or (counted_at at time zone 'utc')::date <= p_to);
  end if;

  with completed as (
    select
      s.assigned_driver_id as driver_id,
      s.service_date,
      s.kind,
      s.order_id,
      coalesce(o.user_id, ro.user_id) as owner_id
    from public.stops s
    left join public.orders o on o.id = s.order_id
    left join public.retail_orders ro on ro.id = s.retail_order_id
    where s.status = 'completed'
      and s.assigned_driver_id is not null
      and (p_from is null or s.service_date >= p_from)
      and (p_to is null or s.service_date <= p_to)
  ),
  days as (
    select
      driver_id,
      service_date,
      count(*) filter (where kind in ('laundry_pickup', 'laundry_return')) as laundry_stops,
      count(*) filter (where kind in ('retail_store_pickup', 'retail_dropoff')) as retail_stops,
      count(*) filter (where kind = 'retail_store_pickup') as store_pickups,
      count(*) as completed_stops,
      count(*) filter (
        where (p_order is not null and order_id = p_order)
           or (p_order is null and p_user is not null and owner_id = p_user)
           or (p_order is null and p_user is null)
      ) as subject_stops,
      count(*) filter (
        where kind in ('laundry_pickup', 'laundry_return')
          and (
            (p_order is not null and order_id = p_order)
            or (p_order is null and p_user is not null and owner_id = p_user)
            or (p_order is null and p_user is null)
          )
      ) as subject_laundry
    from completed
    group by driver_id, service_date
  ),
  dual as (
    select
      days.*,
      public.impact_day_saved_m(days.driver_id, days.service_date) as saved_m
    from days
    where days.laundry_stops >= 1
      and days.retail_stops >= 1
      and (
        (p_user is null and p_order is null)
        or days.subject_stops > 0
      )
  )
  select
    -- store_stops_shared counts store pickups only. retail_stops still decides
    -- whether the day is dual for miles.
    coalesce(sum(
      case
        when (p_user is null and p_order is null) or subject_laundry > 0 then store_pickups
        else 0
      end
    ), 0)::int,
    count(*)::int,
    count(*) filter (where not v_depot or saved_m is null)::int,
    coalesce(sum(
      case
        when not v_depot or saved_m is null then 0
        when p_user is null and p_order is null then saved_m::numeric
        when completed_stops > 0 then saved_m::numeric * subject_stops / completed_stops
        else 0
      end
    ), 0)
  into v_store, v_dual, v_pending, v_meters
  from dual;

  v_store := coalesce(v_store, 0);
  v_dual := coalesce(v_dual, 0);
  v_pending := coalesce(v_pending, 0);
  v_meters := coalesce(v_meters, 0);
  v_miles := round(v_meters / 1609.344, 2);
  v_co2 := round(v_miles * v_factor / 1000, 2);
  -- A null depot must not look like a measured zero. Zero is reserved for a
  -- configured depot whose distance row is missing or whose routes tie.
  v_hide := (not v_depot) and v_pending > 0;

  return jsonb_build_object(
    'bags_washed', v_bags,
    'orders_counted', v_orders,
    'store_stops_shared', v_store,
    'dual_days', v_dual,
    'miles_saved', case when v_hide then null else v_miles end,
    'co2_kg', case when v_hide then null else v_co2 end,
    'dual_days_pending_distance', v_pending,
    'depot_configured', v_depot,
    'as_of', now(),
    'factor', jsonb_build_object(
      'key', 'co2_g_per_vehicle_mile',
      'value', v_factor,
      'unit', coalesce(v_unit, 'g CO2 / vehicle mile'),
      'source', coalesce(v_source, ''),
      'source_url', coalesce(v_url, '')
    )
  );
end;
$$;

create or replace function public.impact_for_user(p_user uuid default auth.uid())
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user uuid := coalesce(p_user, auth.uid());
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if auth.uid() is null or (v_user is distinct from auth.uid() and not public.is_admin()) then
      raise exception 'Cannot read another member impact' using errcode = '42501';
    end if;
  end if;
  if v_user is null then
    raise exception 'Cannot read another member impact' using errcode = '42501';
  end if;
  return public.impact_metrics(v_user, null, null, null);
end;
$$;

create or replace function public.impact_for_order(p_order uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  select user_id into v_owner from public.orders where id = p_order;
  if v_owner is null then
    raise exception 'Cannot read another member impact' using errcode = '42501';
  end if;
  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and (auth.uid() is null or (v_owner is distinct from auth.uid() and not public.is_admin())) then
    raise exception 'Cannot read another member impact' using errcode = '42501';
  end if;
  return public.impact_metrics(v_owner, p_order, null, null);
end;
$$;

create or replace function public.impact_network(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') = 'anon'
     or (coalesce(auth.role(), '') = 'authenticated' and auth.uid() is null) then
    raise exception 'Cannot read another member impact' using errcode = '42501';
  end if;
  return public.impact_metrics(null, null, p_from, p_to);
end;
$$;

revoke all on function public.impact_day_saved_m(uuid, date) from public, anon, authenticated;
revoke all on function public.impact_metrics(uuid, uuid, date, date) from public, anon, authenticated;
grant execute on function public.impact_day_saved_m(uuid, date) to service_role;
grant execute on function public.impact_metrics(uuid, uuid, date, date) to service_role;

revoke all on function public.impact_for_user(uuid) from public, anon;
revoke all on function public.impact_for_order(uuid) from public, anon;
revoke all on function public.impact_network(date, date) from public, anon;
grant execute on function public.impact_for_user(uuid) to authenticated, service_role;
grant execute on function public.impact_for_order(uuid) to authenticated, service_role;
grant execute on function public.impact_network(date, date) to authenticated, service_role;

-- ── RLS ────────────────────────────────────────────────────
alter table public.impact_factors enable row level security;
alter table public.depots enable row level security;
alter table public.route_day_distances enable row level security;

revoke all on table public.impact_factors from public, anon, authenticated;
grant select on table public.impact_factors to authenticated, service_role;

revoke all on table public.depots from public, anon, authenticated;
grant select, update on table public.depots to authenticated, service_role;

revoke all on table public.route_day_distances from public, anon, authenticated;
grant select, insert, update, delete on table public.route_day_distances to service_role;

revoke all on table public.impact_driver_days from public, anon, authenticated;
grant select on table public.impact_driver_days to service_role;

create policy "read impact factors" on public.impact_factors
  for select to authenticated using (true);

create policy "read depots" on public.depots
  for select to authenticated using (true);

create policy "admin updates depots" on public.depots
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "admin reads distances" on public.route_day_distances
  for select to authenticated
  using (public.is_admin());
