-- Measured driver-day routes for compute-route-distances.
--
-- Migrations 0007 through 0019 are reserved for the address and payments work
-- on release/build-6. 0020 is reserved for the coord_source fix
-- (0020_stop_coord_source.sql). This file is 0021.
--
-- No table or column is dropped. The one replaced object is the
-- route_day_distances.driver_id foreign key (B-25): it was ON DELETE CASCADE
-- in 0006. driver_id is part of the primary key, so ON DELETE SET NULL is
-- impossible. It is recreated ON DELETE RESTRICT. Drivers must be soft-deleted;
-- a hard delete is rejected and the measured miles stay.
--
-- pg_cron is not used in this repository, so this migration does not schedule
-- the function. Run compute-route-distances at 23:30 America/Los_Angeles.
-- See supabase/functions/README.md.
--
-- stops.coord_source is created by 0020, not here. public.stops_have_coord_source()
-- reads information_schema so the edge function can exclude
-- coord_source = 'legacy_default' when that column exists and ignore it when
-- 0020 has not been applied yet.

-- A failed Mapbox day must not be stored as 0 meters. Null means unmeasured.
alter table public.route_day_distances
  alter column combined_m drop not null,
  alter column laundry_only_m drop not null,
  alter column retail_only_m drop not null;

alter table public.route_day_distances
  add column depot_lat double precision,
  add column depot_lng double precision,
  add column stops_hash text,
  add column stops_excluded integer not null default 0,
  add column status text not null default 'ok',
  add column error text;

alter table public.route_day_distances
  add constraint route_day_distances_stops_excluded_check check (stops_excluded >= 0),
  add constraint route_day_distances_status_check check (status in ('ok', 'partial', 'failed')),
  add constraint route_day_distances_depot_pair check (
    (depot_lat is null and depot_lng is null)
    or (depot_lat is not null and depot_lng is not null)
  ),
  add constraint route_day_distances_status_shape check (
    (
      status = 'ok'
      and combined_m is not null
      and laundry_only_m is not null
      and retail_only_m is not null
      and error is null
      and stops_excluded = 0
    )
    or (
      status = 'partial'
      and combined_m is not null
      and laundry_only_m is not null
      and retail_only_m is not null
      and error is null
      and stops_excluded > 0
    )
    or (
      status = 'failed'
      and combined_m is null
      and laundry_only_m is null
      and retail_only_m is null
      and error is not null
    )
  );

comment on column public.route_day_distances.depot_lat is
  'Depot latitude used for this measurement. A snapshot, not a live join.';
comment on column public.route_day_distances.depot_lng is
  'Depot longitude used for this measurement. A snapshot, not a live join.';
comment on column public.route_day_distances.stops_hash is
  'SHA-256 of the depot coordinate and the ordered stops that were routed.';
comment on column public.route_day_distances.stops_excluded is
  'Completed stops left out because coordinates were missing, were the migration 0005 fallback point, or had coord_source legacy_default.';
comment on column public.route_day_distances.status is
  'ok stores measured meters. failed stores an error and null meters, never 0.';
comment on column public.route_day_distances.error is
  'Set only when status is failed. Mapbox codes such as NoRoute or NoSegment. Never a token.';

-- Legs so a later job can sum empty miles. is_empty_leg is a load flag, not a CO2 factor.
create table public.route_day_legs (
  driver_id     uuid not null,
  service_date  date not null,
  route_kind    text not null,
  leg_index     integer not null,
  from_stop_id  uuid,
  to_stop_id    uuid,
  meters        integer not null,
  seconds       integer not null,
  is_empty_leg  boolean not null,
  primary key (driver_id, service_date, route_kind, leg_index),
  -- B-25. driver_id is in the primary key, so this cannot be ON DELETE SET NULL.
  -- A hard delete of the driver is rejected. Drivers must be soft-deleted.
  constraint route_day_legs_driver_fk
    foreign key (driver_id) references public.profiles (id) on delete restrict,
  -- Removing a measurement removes its legs. This does not run when a driver
  -- row is deleted, because that delete is restricted above.
  constraint route_day_legs_distance_fk
    foreign key (driver_id, service_date)
    references public.route_day_distances (driver_id, service_date)
    on delete cascade,
  constraint route_day_legs_from_stop_fk
    foreign key (from_stop_id) references public.stops (id) on delete set null,
  constraint route_day_legs_to_stop_fk
    foreign key (to_stop_id) references public.stops (id) on delete set null,
  constraint route_day_legs_kind_check check (route_kind in ('combined', 'laundry', 'retail')),
  constraint route_day_legs_index_check check (leg_index >= 0),
  constraint route_day_legs_meters_check check (meters >= 0),
  constraint route_day_legs_seconds_check check (seconds >= 0)
);

comment on table public.route_day_legs is
  'One driving leg of a driver-day route. from_stop_id and to_stop_id are null at the depot. is_empty_leg is true when the van carries nothing on that leg: laundry returns start on the van at the depot, retail parcels do not, and each pickup or dropoff changes the load by one stop.';

comment on column public.route_day_legs.is_empty_leg is
  'True when the van is empty during the leg. Used later to sum empty miles. Not a CO2 factor.';

comment on constraint route_day_legs_driver_fk on public.route_day_legs is
  'B-25. driver_id is part of the primary key, so a driver delete cannot null it. Hard delete is rejected. Drivers must be soft-deleted.';

-- B-25. 0006 declared driver_id ON DELETE CASCADE, which erased measured miles
-- for every member who shared that driver-day. The column stays in the primary
-- key, so it stays NOT NULL and the new action is RESTRICT, not SET NULL.
do $$
declare
  v_name text;
begin
  select c.conname into v_name
  from pg_constraint c
  join pg_class rel on rel.oid = c.conrelid
  join pg_namespace n on n.oid = rel.relnamespace
  where n.nspname = 'public'
    and rel.relname = 'route_day_distances'
    and c.contype = 'f'
    and pg_get_constraintdef(c.oid) ilike '%profiles%'
    and array_length(c.conkey, 1) = 1;
  if v_name is null then
    raise exception 'route_day_distances driver foreign key was not found';
  end if;
  execute format('alter table public.route_day_distances drop constraint %I', v_name);
end $$;

alter table public.route_day_distances
  add constraint route_day_distances_driver_id_fkey
  foreign key (driver_id) references public.profiles (id) on delete restrict;

comment on constraint route_day_distances_driver_id_fkey on public.route_day_distances is
  'B-25. driver_id is part of the primary key, so a driver delete cannot null it. Hard delete is rejected. Drivers must be soft-deleted.';

alter table public.route_day_legs enable row level security;

revoke all on table public.route_day_legs from public, anon, authenticated;
grant select, insert, update, delete on table public.route_day_legs to service_role;

create policy "admin reads route legs" on public.route_day_legs
  for select to authenticated
  using (public.is_admin());

-- True only after 0020_stop_coord_source.sql has added stops.coord_source.
create or replace function public.stops_have_coord_source()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'stops'
      and column_name = 'coord_source'
  );
$$;

comment on function public.stops_have_coord_source() is
  'information_schema check for stops.coord_source from migration 0020. The distance job excludes legacy_default only when this is true.';

revoke all on function public.stops_have_coord_source() from public, anon, authenticated;
grant execute on function public.stops_have_coord_source() to service_role;

-- Same 400 g/mile row as 0006. Label only: it is an assumption, not a new factor.
comment on table public.impact_factors is
  'co2_g_per_vehicle_mile is an assumption: 400 g CO2 per vehicle mile, the EPA average passenger vehicle (US EPA, EPA-420-F-23-014, June 2023, https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle). The value is the row inserted by 0006.';

-- B-78 / B-79. Failed, missing, and partial days are not measured (null), never 0.
-- An ok day keeps a negative savings figure instead of clamping it to 0.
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
      select d.laundry_only_m + d.retail_only_m - d.combined_m
      from public.route_day_distances d
      where d.driver_id = p_driver
        and d.service_date = p_date
        and d.status = 'ok'
    )
  end;
$$;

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
  v_measured int := 0;
  v_meters numeric;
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
    coalesce(sum(
      case
        when (p_user is null and p_order is null) or subject_laundry > 0 then store_pickups
        else 0
      end
    ), 0)::int,
    count(*)::int,
    count(*) filter (where not v_depot or saved_m is null)::int,
    count(*) filter (where v_depot and saved_m is not null)::int,
    sum(
      case
        when not v_depot or saved_m is null then null
        when p_user is null and p_order is null then saved_m::numeric
        when completed_stops > 0 then saved_m::numeric * subject_stops / completed_stops
        else null
      end
    )
  into v_store, v_dual, v_pending, v_measured, v_meters
  from dual;

  v_store := coalesce(v_store, 0);
  v_dual := coalesce(v_dual, 0);
  v_pending := coalesce(v_pending, 0);
  v_measured := coalesce(v_measured, 0);
  if v_measured = 0 then
    v_miles := case when v_pending > 0 then null else 0 end;
    v_co2 := case when v_pending > 0 then null else 0 end;
    v_hide := v_pending > 0;
  else
    v_miles := round(v_meters / 1609.344, 2);
    v_co2 := round(v_miles * v_factor / 1000, 2);
    v_hide := false;
  end if;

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

-- B-80. drivers.deleted_at is the soft-delete. The Software Engineer agreed it
-- lives in this migration. Build 7 account deletion (PR #16) will set
-- deleted_at instead of hard-deleting. route_day_distances.driver_id still
-- references profiles, so a distance row resolves the driver after soft-delete.
-- Hard delete stays ON DELETE RESTRICT.
create table public.drivers (
  id         uuid primary key references public.profiles (id) on delete restrict,
  deleted_at timestamptz
);

comment on table public.drivers is
  'One row per driver profile. deleted_at hides the driver from dispatch and assignment. Historical route_day_distances rows still reference profiles and keep resolving.';

comment on column public.drivers.deleted_at is
  'B-80 soft-delete. Null means the driver can be assigned. Build 7 sets this instead of deleting the account.';

insert into public.drivers (id)
select p.id
from public.profiles p
where p.is_driver
  and not exists (select 1 from public.drivers d where d.id = p.id);

create or replace function public.sync_driver_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_driver and not exists (select 1 from public.drivers d where d.id = new.id) then
    insert into public.drivers (id) values (new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_sync_driver on public.profiles;
create trigger profiles_sync_driver
  after insert or update of is_driver on public.profiles
  for each row execute procedure public.sync_driver_row();

create or replace function public.reject_deleted_driver_assignment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.assigned_driver_id is not null and exists (
    select 1 from public.drivers d
    where d.id = new.assigned_driver_id and d.deleted_at is not null
  ) then
    raise exception 'That driver is no longer on the roster';
  end if;
  return new;
end;
$$;

drop trigger if exists stops_reject_deleted_driver on public.stops;
create trigger stops_reject_deleted_driver
  before insert or update of assigned_driver_id on public.stops
  for each row execute procedure public.reject_deleted_driver_assignment();

alter table public.drivers enable row level security;

revoke all on table public.drivers from public, anon, authenticated;
grant select on table public.drivers to authenticated;
grant select, insert, update, delete on table public.drivers to service_role;

create policy "active drivers are listed" on public.drivers
  for select to authenticated
  using (deleted_at is null and (public.is_admin() or id = auth.uid()));
