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
  add constraint route_day_distances_status_check check (status in ('ok', 'failed')),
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
