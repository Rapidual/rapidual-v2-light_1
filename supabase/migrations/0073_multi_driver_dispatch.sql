-- 0072 must be applied first.
--
-- Multi-driver dispatch results. One row per service date.
-- Safe to run twice. Rolling back drops only what this file adds.
--
-- Does not assign stops, does not create offers, and does not turn insertion on.
-- WashHQ intake defaults to 80 bags until a real daily limit is set.
-- Customer miles and CO2 stay "coming soon" while WashHQ is the Irvine placeholder.

insert into public.app_settings (key, value)
values (
  'routing_dispatch',
  jsonb_build_object(
    'intake_bags', 80
  )
)
on conflict (key) do nothing;

create table if not exists public.routing_dispatch_days (
  service_date   date primary key,
  intake_bags    integer not null check (intake_bags > 0),
  intake_used    integer not null check (intake_used >= 0),
  driver_count   integer not null check (driver_count >= 0),
  assigned_stops integer not null check (assigned_stops >= 0),
  held_stops     integer not null check (held_stops >= 0),
  stop_spread    integer not null check (stop_spread >= 0),
  minute_spread  numeric not null check (minute_spread >= 0),
  feasible       boolean not null,
  result         jsonb not null,
  computed_at    timestamptz not null default now()
);

comment on table public.routing_dispatch_days is
  'One multi-driver assignment for a service date. result holds driver stop ids and plans. Stops themselves are not rewritten.';

alter table public.routing_dispatch_days enable row level security;

revoke all on table public.routing_dispatch_days from public, anon, authenticated;
grant select, insert, update, delete on table public.routing_dispatch_days to service_role;
grant select on table public.routing_dispatch_days to authenticated;

drop policy if exists "admin reads dispatch days" on public.routing_dispatch_days;
create policy "admin reads dispatch days" on public.routing_dispatch_days
  for select to authenticated
  using (public.is_admin());
