-- 0074 must be applied first.
--
-- Per-route miles saved and CO2 versus separate laundry and store trips.
-- Safe to run twice. Rolling back drops only what this file adds.
--
-- A negative saved_m is kept. This file does not store customer-facing miles
-- or CO2. Those stay "coming soon" while depots.washhq.is_placeholder is true
-- (Irvine, CA 92614). Fixture rows are not stored.

create table if not exists public.route_sustainability (
  id                  uuid primary key default gen_random_uuid(),
  driver_key          text not null,
  driver_id           uuid,
  service_date        date not null,
  depot_placeholder   boolean not null default true,
  matrix_source       text not null check (matrix_source in ('mapbox', 'fallback')),
  combined_m          integer not null check (combined_m >= 0),
  laundry_only_m      integer not null check (laundry_only_m >= 0),
  retail_only_m       integer not null check (retail_only_m >= 0),
  saved_m             integer not null,
  combined_miles      numeric not null check (combined_miles >= 0),
  laundry_only_miles  numeric not null check (laundry_only_miles >= 0),
  retail_only_miles   numeric not null check (retail_only_miles >= 0),
  miles_saved         numeric not null,
  co2_kg              numeric not null,
  computed_at         timestamptz not null default now(),
  unique (driver_key, service_date)
);

comment on table public.route_sustainability is
  'One measured driver-day versus separate laundry and store trips. saved_m may be negative. Customer miles and CO2 are not published from this table while depot_placeholder is true. Fixture measurements are not stored.';
comment on column public.route_sustainability.driver_key is
  'Driver id, or an empty string when the hosted stops have no assigned driver.';
comment on column public.route_sustainability.driver_id is
  'Who drove. Null when the stops are unassigned. No foreign key, so a measured day outlives the driver account.';
comment on column public.route_sustainability.saved_m is
  'laundry_only_m + retail_only_m - combined_m. A negative figure is kept.';

alter table public.route_sustainability enable row level security;

revoke all on table public.route_sustainability from public, anon, authenticated;
grant select, insert, update, delete on table public.route_sustainability to service_role;
grant select on table public.route_sustainability to authenticated;

drop policy if exists "admin reads route sustainability" on public.route_sustainability;
create policy "admin reads route sustainability" on public.route_sustainability
  for select to authenticated
  using (public.is_admin());
