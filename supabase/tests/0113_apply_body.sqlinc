-- Driver onboarding records and California Prop 22 earnings periods.
--
-- Main ends at 0106. Open pull requests hold 0102 through 0112. This file is 0113.
--
-- Off until app_settings.driver_compliance_prop22 says enabled. While the switch
-- is off, live offers stay on the existing path. Turning it on makes
-- driver_compliance_may_receive_offers refuse an expired or unverified driver.
--
-- Documents keep a storage path. They never keep a Social Security number, a
-- license number, or any other raw identity number.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0113_driver_onboarding_prop22.sql

insert into public.app_settings (key, value) values
  ('driver_compliance_prop22', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.driver_compliance_prop22()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'driver_compliance_prop22'), false);
$$;

revoke all on function public.driver_compliance_prop22() from public, anon;
grant execute on function public.driver_compliance_prop22() to authenticated, service_role;

create table if not exists public.driver_compliance_docs (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references auth.users (id) on delete cascade,
  doc_type text not null check (doc_type in ('drivers_license', 'auto_insurance', 'w9')),
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected', 'expired')),
  expires_at date,
  storage_path text check (storage_path is null or (length(storage_path) between 1 and 500 and storage_path !~ '[0-9]{3}-?[0-9]{2}-?[0-9]{4}')),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (driver_id, doc_type)
);
comment on table public.driver_compliance_docs is
  'License, insurance, and W-9 status. storage_path points at the private file. Raw identity numbers are never stored.';

create table if not exists public.driver_background_checks (
  driver_id uuid primary key references auth.users (id) on delete cascade,
  checkr_candidate_id text check (checkr_candidate_id is null or checkr_candidate_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  checkr_report_id text check (checkr_report_id is null or checkr_report_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  status text not null default 'not_started' check (status in (
    'not_started', 'invited', 'pending', 'suspended', 'clear', 'review',
    'name_mismatch', 'incomplete', 'not_cleared', 'canceled'
  )),
  last_event_id text,
  updated_at timestamptz not null default now()
);
comment on table public.driver_background_checks is
  'Checkr candidate and report ids plus the current status. The report itself is never stored.';

create table if not exists public.prop22_rate_schedules (
  id uuid primary key default gen_random_uuid(),
  jurisdiction text not null check (length(jurisdiction) between 2 and 40),
  effective_from date not null,
  effective_to date,
  min_wage_cents integer not null check (min_wage_cents > 0),
  mile_cents integer not null check (mile_cents > 0),
  wage_numerator integer not null default 120 check (wage_numerator > 0),
  wage_denominator integer not null default 100 check (wage_denominator > 0),
  source text not null check (length(source) between 1 and 300),
  created_at timestamptz not null default now(),
  unique (jurisdiction, effective_from),
  check (effective_to is null or effective_to >= effective_from)
);
comment on table public.prop22_rate_schedules is
  'Effective-dated minimum wage and engaged-mile rates. A January 1 change is a new row.';

create table if not exists public.driver_prop22_periods (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references auth.users (id) on delete restrict,
  period_start date not null,
  period_end date not null,
  engaged_minutes integer not null check (engaged_minutes >= 0),
  engaged_miles numeric(10, 3) not null check (engaged_miles >= 0),
  base_earnings_cents integer not null check (base_earnings_cents >= 0),
  tips_cents integer not null check (tips_cents >= 0),
  floor_cents integer not null check (floor_cents >= 0),
  top_up_cents integer not null check (top_up_cents >= 0),
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  unique (driver_id, period_start),
  check (period_end = period_start + 13)
);
comment on table public.driver_prop22_periods is
  'One 14-day Prop 22 period. Tips are stored and paid, and they are excluded from the guaranteed floor.';

create index if not exists driver_compliance_docs_driver on public.driver_compliance_docs (driver_id);
create index if not exists driver_background_checks_candidate on public.driver_background_checks (checkr_candidate_id);
create index if not exists prop22_rate_schedules_lookup on public.prop22_rate_schedules (jurisdiction, effective_from desc);
create index if not exists driver_prop22_periods_driver on public.driver_prop22_periods (driver_id, period_start desc);

alter table public.driver_compliance_docs enable row level security;
alter table public.driver_background_checks enable row level security;
alter table public.prop22_rate_schedules enable row level security;
alter table public.driver_prop22_periods enable row level security;

revoke all on table public.driver_compliance_docs, public.driver_background_checks, public.prop22_rate_schedules, public.driver_prop22_periods from public, anon, authenticated;
grant select on table public.driver_compliance_docs, public.driver_background_checks, public.prop22_rate_schedules, public.driver_prop22_periods to authenticated;
grant all on table public.driver_compliance_docs, public.driver_background_checks, public.prop22_rate_schedules, public.driver_prop22_periods to service_role;

drop policy if exists "driver or admin reads compliance docs" on public.driver_compliance_docs;
create policy "driver or admin reads compliance docs" on public.driver_compliance_docs
  for select to authenticated using (driver_id = auth.uid() or public.is_admin());

drop policy if exists "driver or admin reads background checks" on public.driver_background_checks;
create policy "driver or admin reads background checks" on public.driver_background_checks
  for select to authenticated using (driver_id = auth.uid() or public.is_admin());

drop policy if exists "signed-in users read prop 22 rates" on public.prop22_rate_schedules;
create policy "signed-in users read prop 22 rates" on public.prop22_rate_schedules
  for select to authenticated using (true);

drop policy if exists "driver or admin reads prop 22 periods" on public.driver_prop22_periods;
create policy "driver or admin reads prop 22 periods" on public.driver_prop22_periods
  for select to authenticated using (driver_id = auth.uid() or public.is_admin());

insert into public.prop22_rate_schedules (
  jurisdiction, effective_from, effective_to, min_wage_cents, mile_cents, wage_numerator, wage_denominator, source
) values
  ('CA', '2026-01-01', '2026-12-31', 1690, 37, 120, 100, 'CA DIR MW-2026 $16.90; CA Treasurer Prop 22 mile rate $0.37 in 2026'),
  ('orange_county', '2026-01-01', '2026-12-31', 1690, 37, 120, 100, 'Orange County follows the California statewide minimum wage in 2026 unless a city row is added'),
  ('CA', '2027-01-01', null, 1740, 38, 120, 100, 'CA DIR minimum wage $17.40 from 2027-01-01; CA Treasurer Prop 22 mile rate $0.38 in 2027'),
  ('orange_county', '2027-01-01', null, 1740, 38, 120, 100, 'Orange County follows the California statewide minimum wage in 2027 unless a city row is added')
on conflict (jurisdiction, effective_from) do nothing;

create or replace function public.driver_compliance_may_receive_offers(p_driver uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'America/Los_Angeles')::date;
  v_needed integer;
  v_ready integer;
  v_check text;
begin
  if p_driver is null then
    return false;
  end if;
  if coalesce(auth.role(), '') = 'authenticated' and p_driver is distinct from auth.uid() and not public.is_admin() then
    raise exception 'You can read only your own offer eligibility' using errcode = '42501';
  end if;
  if not public.driver_compliance_prop22() then
    return true;
  end if;
  select count(*) into v_needed from (values ('drivers_license'), ('auto_insurance'), ('w9')) as t(doc_type);
  select count(*) into v_ready
  from public.driver_compliance_docs d
  where d.driver_id = p_driver
    and d.doc_type in ('drivers_license', 'auto_insurance', 'w9')
    and d.status = 'verified'
    and (d.expires_at is null or d.expires_at >= v_today);
  select status into v_check from public.driver_background_checks where driver_id = p_driver;
  return v_ready = v_needed and v_check = 'clear';
end;
$$;

revoke all on function public.driver_compliance_may_receive_offers(uuid) from public, anon;
grant execute on function public.driver_compliance_may_receive_offers(uuid) to authenticated, service_role;

create or replace function public.apply_driver_checkr_event(
  p_candidate text,
  p_report text,
  p_status text,
  p_event_id text,
  p_event_at timestamptz
)
returns public.driver_background_checks
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.driver_background_checks;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the server can record a Checkr event' using errcode = '42501';
  end if;
  select * into v from public.driver_background_checks where checkr_candidate_id = p_candidate for update;
  if v.driver_id is null then
    return null;
  end if;
  if p_event_id is not null and v.last_event_id = p_event_id then
    return v;
  end if;
  if p_event_at is not null and v.last_event_id is not null and p_event_at < v.updated_at then
    return v;
  end if;
  update public.driver_background_checks set
    checkr_report_id = coalesce(p_report, checkr_report_id),
    status = p_status,
    last_event_id = coalesce(p_event_id, last_event_id),
    updated_at = coalesce(p_event_at, now())
  where driver_id = v.driver_id
  returning * into v;
  return v;
end;
$$;

revoke all on function public.apply_driver_checkr_event(text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_driver_checkr_event(text, text, text, text, timestamptz) to service_role;

create or replace function public.finalize_driver_prop22_period(
  p_driver uuid,
  p_period_start date,
  p_engaged_minutes integer,
  p_engaged_miles numeric,
  p_base_earnings_cents integer,
  p_tips_cents integer,
  p_floor_cents integer,
  p_top_up_cents integer
)
returns public.driver_prop22_periods
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.driver_prop22_periods;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the server can finalize a Prop 22 period' using errcode = '42501';
  end if;
  if not public.driver_compliance_prop22() then
    raise exception 'Prop 22 calculation is off' using errcode = 'P0001', hint = 'off';
  end if;
  insert into public.driver_prop22_periods (
    driver_id, period_start, period_end, engaged_minutes, engaged_miles,
    base_earnings_cents, tips_cents, floor_cents, top_up_cents, finalized_at
  ) values (
    p_driver, p_period_start, p_period_start + 13, p_engaged_minutes, p_engaged_miles,
    p_base_earnings_cents, p_tips_cents, p_floor_cents, p_top_up_cents, now()
  )
  on conflict (driver_id, period_start) do update set
    engaged_minutes = excluded.engaged_minutes,
    engaged_miles = excluded.engaged_miles,
    base_earnings_cents = excluded.base_earnings_cents,
    tips_cents = excluded.tips_cents,
    floor_cents = excluded.floor_cents,
    top_up_cents = excluded.top_up_cents,
    finalized_at = coalesce(public.driver_prop22_periods.finalized_at, excluded.finalized_at)
  where public.driver_prop22_periods.finalized_at is null
  returning * into v;
  if v.id is null then
    select * into v from public.driver_prop22_periods where driver_id = p_driver and period_start = p_period_start;
  end if;
  return v;
end;
$$;

revoke all on function public.finalize_driver_prop22_period(uuid, date, integer, numeric, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.finalize_driver_prop22_period(uuid, date, integer, numeric, integer, integer, integer, integer) to service_role;
