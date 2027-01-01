-- 0071 must be applied first.
--
-- ETA learning: arrival time on a stop, plus the learned service time and
-- drive-time factor by stop kind, ZIP, and time of day.
-- Safe to run twice. Rolling back drops only what this file adds.
--
-- Does not invent completed-stop history. A row is learned only from a stop
-- that already has arrived_at and completed_at. Customer miles and CO2 stay
-- "coming soon" while WashHQ is the Irvine placeholder.

alter table public.stops add column if not exists arrived_at timestamptz;

comment on column public.stops.arrived_at is
  'When the driver reached the stop. Null until a completion records it. Service minutes are completed_at minus arrived_at.';

create table if not exists public.routing_eta_samples (
  id                   uuid primary key default gen_random_uuid(),
  stop_id              uuid,
  service_date         date not null,
  kind                 text not null,
  zip                  text not null,
  tod                  text not null check (tod in ('morning', 'midday', 'afternoon', 'evening')),
  planned_eta_min      numeric not null,
  actual_arrival_min   numeric,
  actual_complete_min  numeric,
  planned_service_min  numeric not null,
  planned_drive_min    numeric,
  actual_drive_min     numeric,
  source               text not null check (source in ('hosted', 'fixture')),
  observed_at          timestamptz not null default now()
);

comment on table public.routing_eta_samples is
  'One completed stop used to learn ETA error. source fixture is labeled test data, not a customer stop.';

create table if not exists public.routing_eta_model (
  kind          text not null,
  zip           text not null,
  tod           text not null check (tod in ('morning', 'midday', 'afternoon', 'evening')),
  service_min   numeric not null check (service_min > 0),
  drive_factor  numeric not null check (drive_factor > 0),
  samples       integer not null check (samples >= 0),
  source        text not null check (source in ('hosted', 'fixture', 'default')),
  updated_at    timestamptz not null default now(),
  primary key (kind, zip, tod)
);

comment on table public.routing_eta_model is
  'Learned service minutes and drive-time factor. Empty until completed stops with arrival times exist.';

alter table public.routing_eta_samples enable row level security;
alter table public.routing_eta_model enable row level security;

revoke all on table public.routing_eta_samples from public, anon, authenticated;
revoke all on table public.routing_eta_model from public, anon, authenticated;
grant select, insert, update, delete on table public.routing_eta_samples to service_role;
grant select, insert, update, delete on table public.routing_eta_model to service_role;
grant select on table public.routing_eta_samples to authenticated;
grant select on table public.routing_eta_model to authenticated;

drop policy if exists "admin reads eta samples" on public.routing_eta_samples;
create policy "admin reads eta samples" on public.routing_eta_samples
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin reads eta model" on public.routing_eta_model;
create policy "admin reads eta model" on public.routing_eta_model
  for select to authenticated
  using (public.is_admin());
