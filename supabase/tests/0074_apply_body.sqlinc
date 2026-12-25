-- 0073 must be applied first.
--
-- One write path for stop arrival and departure.
-- Safe to run twice. Rolling back drops only what this file adds.
--
-- arrived_at stays nullable. Times are written only from a device observed_at.
-- This file does not invent arrival times.

alter table public.stops add column if not exists departed_at timestamptz;

comment on column public.stops.departed_at is
  'When the driver left the stop. Null until a departure is recorded. Not invented.';

insert into public.app_settings (key, value)
values (
  'routing_arrival',
  jsonb_build_object(
    'geofence_m', 75,
    'min_eta_samples', 8
  )
)
on conflict (key) do nothing;

create table if not exists public.routing_stop_events (
  client_event_id  text primary key,
  stop_id          uuid not null,
  driver_id        uuid,
  kind             text not null check (kind in ('arrive', 'depart')),
  source           text not null check (source in ('geofence', 'tap')),
  observed_at      timestamptz not null,
  lat              double precision,
  lng              double precision,
  queued           boolean not null default false,
  recorded         boolean not null,
  reason           text not null,
  created_at       timestamptz not null default now()
);

comment on table public.routing_stop_events is
  'Idempotent arrival and departure writes. client_event_id is the device event id.';

alter table public.routing_stop_events enable row level security;

revoke all on table public.routing_stop_events from public, anon, authenticated;
grant select, insert, update, delete on table public.routing_stop_events to service_role;
grant select on table public.routing_stop_events to authenticated;

drop policy if exists "admin reads stop events" on public.routing_stop_events;
create policy "admin reads stop events" on public.routing_stop_events
  for select to authenticated
  using (public.is_admin());
