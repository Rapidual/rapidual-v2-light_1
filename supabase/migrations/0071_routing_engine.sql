-- 0070 must be applied first.
--
-- Routing plans: per-stop ETAs and measured miles for one driver-day.
-- Safe to run twice. Rolling back drops only what this file adds.
--
-- Does not change customer-facing miles or CO2. Those stay "coming soon"
-- while depots.washhq.is_placeholder is true (Irvine, CA 92614).
-- Insertion ranking is stored as a flag defaulting to off. This migration
-- does not create offers and does not call create_offer.

insert into public.app_settings (key, value)
values (
  'routing_insertion',
  jsonb_build_object(
    'enabled', false,
    'max_added_minutes', 10
  )
)
on conflict (key) do nothing;

create table if not exists public.route_plans (
  id                uuid primary key default gen_random_uuid(),
  driver_id         uuid not null,
  service_date      date not null,
  depot_lat         double precision not null,
  depot_lng         double precision not null,
  depot_placeholder boolean not null default true,
  matrix_source     text not null check (matrix_source in ('mapbox', 'fallback')),
  distance_m        integer not null check (distance_m >= 0),
  duration_s        integer not null check (duration_s >= 0),
  drive_s           integer not null check (drive_s >= 0),
  service_s         integer not null check (service_s >= 0),
  wait_s            integer not null check (wait_s >= 0),
  late_stops        integer not null check (late_stops >= 0),
  on_time_stops     integer not null check (on_time_stops >= 0),
  feasible          boolean not null,
  computed_at       timestamptz not null default now(),
  unique (driver_id, service_date)
);

comment on table public.route_plans is
  'One optimized driver-day. distance_m is driving meters including depot legs. Customer miles saved are not published from this table while depot_placeholder is true.';
comment on column public.route_plans.driver_id is
  'Who drove. No foreign key, so a measured day outlives the driver account.';

create table if not exists public.route_plan_stops (
  plan_id       uuid not null references public.route_plans (id) on delete cascade,
  seq           integer not null check (seq > 0),
  stop_id       uuid,
  kind          text not null,
  eta_min       numeric not null,
  wait_min      numeric not null default 0,
  late_min      numeric not null default 0,
  leg_meters    integer not null check (leg_meters >= 0),
  leg_seconds   integer not null check (leg_seconds >= 0),
  load_bags     integer not null,
  load_parcels  integer not null,
  primary key (plan_id, seq),
  constraint route_plan_stops_kind_check check (
    kind in ('laundry_pickup', 'laundry_return', 'retail_store_pickup', 'retail_dropoff', 'depot_unload')
  )
);

comment on table public.route_plan_stops is
  'ETA and inbound leg for one planned stop. stop_id is null on a WashHQ unload. eta_min is minutes from midnight, America/Los_Angeles.';

alter table public.route_plans enable row level security;
alter table public.route_plan_stops enable row level security;

revoke all on table public.route_plans from public, anon, authenticated;
revoke all on table public.route_plan_stops from public, anon, authenticated;
grant select, insert, update, delete on table public.route_plans to service_role;
grant select, insert, update, delete on table public.route_plan_stops to service_role;
grant select on table public.route_plans to authenticated;
grant select on table public.route_plan_stops to authenticated;

drop policy if exists "admin reads route plans" on public.route_plans;
create policy "admin reads route plans" on public.route_plans
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin reads route plan stops" on public.route_plan_stops;
create policy "admin reads route plan stops" on public.route_plan_stops
  for select to authenticated
  using (public.is_admin());

create or replace function public.routing_insertion_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select (value ->> 'enabled')::boolean
    from public.app_settings
    where key = 'routing_insertion'
  ), false);
$$;

comment on function public.routing_insertion_enabled() is
  'True only when routing_insertion.enabled is true. Default false. Does not send offers.';

revoke all on function public.routing_insertion_enabled() from public, anon, authenticated;
grant execute on function public.routing_insertion_enabled() to service_role;
