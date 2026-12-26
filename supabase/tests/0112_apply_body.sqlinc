-- WashHQ plant bag tracking: scan log, current stage, staging bins.
--
-- Main holds 0110, 0111, 0113, and 0114. Open pull requests hold 0102–0104 and 0107–0109.
-- This file is 0112.
--
-- Off until app_settings.washhq_station.enabled is true. While it is off,
-- existing bag custody is unchanged. The station function refuses writes.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0112_washhq_bag_tracking.sql

insert into public.app_settings (key, value) values
  ('washhq_station', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.washhq_station_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'washhq_station'), false);
$$;

revoke all on function public.washhq_station_enabled() from public, anon;
grant execute on function public.washhq_station_enabled() to authenticated, service_role;

create table if not exists public.washhq_staging_bins (
  code text primary key check (code ~ '^[A-Z][0-9]{1,2}-[0-9]{2}$'),
  label text not null check (length(label) between 1 and 40),
  capacity integer not null default 8 check (capacity between 1 and 40),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.washhq_bag_state (
  bag_id uuid primary key references public.bags (id) on delete cascade,
  stage text not null check (stage in (
    'intake', 'washing', 'drying', 'folding', 'qc_check', 'staged_bin',
    'driver_handoff', 'hold_damage_check', 'rewash_required'
  )),
  held_from text check (held_from is null or held_from in (
    'intake', 'washing', 'drying', 'folding', 'qc_check', 'staged_bin'
  )),
  bin_code text references public.washhq_staging_bins (code) on delete set null,
  operator_id uuid references public.profiles (id) on delete set null,
  wash_cost_cents integer not null default 0 check (wash_cost_cents >= 0),
  sla_due_at timestamptz not null,
  pickup_at timestamptz not null,
  rewash_count integer not null default 0 check (rewash_count >= 0),
  updated_at timestamptz not null default now()
);

create index if not exists washhq_bag_state_stage_idx on public.washhq_bag_state (stage, sla_due_at);
create index if not exists washhq_bag_state_bin_idx on public.washhq_bag_state (bin_code) where bin_code is not null;
create index if not exists washhq_bag_state_due_idx on public.washhq_bag_state (sla_due_at) where stage <> 'driver_handoff';

create table if not exists public.washhq_bag_events (
  id uuid primary key default gen_random_uuid(),
  bag_id uuid not null references public.bags (id) on delete cascade,
  from_stage text,
  to_stage text not null,
  bin_code text,
  operator_id uuid references public.profiles (id) on delete set null,
  wash_cost_cents integer,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists washhq_bag_events_bag_idx on public.washhq_bag_events (bag_id, created_at);

comment on table public.washhq_bag_events is
  'Append-only WashHQ scan and stage log. Rows are never updated or deleted by staff.';
comment on table public.washhq_bag_state is
  'Current WashHQ plant stage, bin, operator, wash cost, and SLA due time for one bag.';
comment on table public.washhq_staging_bins is
  'Named bins where finished bags wait for driver handoff.';

alter table public.washhq_staging_bins enable row level security;
alter table public.washhq_bag_state enable row level security;
alter table public.washhq_bag_events enable row level security;

revoke all on table public.washhq_staging_bins from public, anon, authenticated;
revoke all on table public.washhq_bag_state from public, anon, authenticated;
revoke all on table public.washhq_bag_events from public, anon, authenticated;

grant select on table public.washhq_staging_bins to authenticated;
grant select on table public.washhq_bag_state to authenticated;
grant select on table public.washhq_bag_events to authenticated;
grant select, insert, update, delete on table public.washhq_staging_bins to service_role;
grant select, insert, update, delete on table public.washhq_bag_state to service_role;
grant select, insert on table public.washhq_bag_events to service_role;

drop policy if exists "washhq staff read staging bins" on public.washhq_staging_bins;
create policy "washhq staff read staging bins" on public.washhq_staging_bins
  for select to authenticated
  using (public.is_washhq() or public.is_admin());

drop policy if exists "washhq staff read bag state" on public.washhq_bag_state;
create policy "washhq staff read bag state" on public.washhq_bag_state
  for select to authenticated
  using (public.is_washhq() or public.is_admin());

drop policy if exists "washhq staff read bag events" on public.washhq_bag_events;
create policy "washhq staff read bag events" on public.washhq_bag_events
  for select to authenticated
  using (public.is_washhq() or public.is_admin());

create or replace function private.washhq_events_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'washhq_bag_events is append-only' using errcode = '42501';
end;
$$;

drop trigger if exists washhq_bag_events_no_update on public.washhq_bag_events;
create trigger washhq_bag_events_no_update
  before update or delete on public.washhq_bag_events
  for each row execute function private.washhq_events_append_only();

-- Plant bins the station can assign. Codes only; no customer rows.
insert into public.washhq_staging_bins (code, label, capacity) values
  ('A1-01', 'Aisle A · bin 01', 8),
  ('A1-02', 'Aisle A · bin 02', 8),
  ('A1-03', 'Aisle A · bin 03', 8),
  ('A1-04', 'Aisle A · bin 04', 8),
  ('B1-01', 'Aisle B · bin 01', 8),
  ('B1-02', 'Aisle B · bin 02', 8),
  ('B1-03', 'Aisle B · bin 03', 8),
  ('B1-04', 'Aisle B · bin 04', 8)
on conflict (code) do nothing;
