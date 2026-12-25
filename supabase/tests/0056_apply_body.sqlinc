-- On-demand pickup, part 2: who is online, and where.
--
-- One row per online driver, overwritten each time. It's where they are now, not
-- where they've been. It's deleted when they go offline or stop answering.
-- Customers never read it: they get a position only for their own job, from
-- job_driver_position().

create extension if not exists postgis with schema extensions;

create table if not exists public.driver_locations (
  driver_id uuid primary key references public.profiles (id) on delete cascade,
  spot extensions.geography(point, 4326) not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  heading real check (heading between 0 and 360),
  accuracy_m real check (accuracy_m >= 0),
  seen_at timestamptz not null default now()
);
create index if not exists driver_locations_spot on public.driver_locations using gist (spot);
create index if not exists driver_locations_seen on public.driver_locations (seen_at);
alter table public.driver_locations enable row level security;
revoke all on table public.driver_locations from public, anon, authenticated;
grant select on table public.driver_locations to authenticated;
grant all on table public.driver_locations to service_role;
drop policy if exists "admin or self reads locations" on public.driver_locations;
create policy "admin or self reads locations" on public.driver_locations for select to authenticated using (driver_id = auth.uid() or public.is_admin());

/* Sent every 15 seconds or so while online. False means the shift has ended, and the app should say so. */
create or replace function public.heartbeat(p_lat double precision, p_lng double precision, p_heading real default null, p_accuracy_m real default null)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null or not exists (select 1 from public.driver_shifts s where s.driver_id = auth.uid() and s.ended_at is null) then
    delete from public.driver_locations where driver_id = auth.uid();
    return false;
  end if;
  insert into public.driver_locations as l (driver_id, spot, lat, lng, heading, accuracy_m, seen_at)
  values (auth.uid(), st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, p_lat, p_lng, case when p_heading between 0 and 360 then p_heading end, greatest(p_accuracy_m, 0), now())
  on conflict (driver_id) do update set spot = excluded.spot, lat = excluded.lat, lng = excluded.lng, heading = excluded.heading, accuracy_m = excluded.accuracy_m, seen_at = now();
  return true;
end;
$$;

create or replace function private.forget_offline_driver()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.ended_at is not null and old.ended_at is null then
    delete from public.driver_locations where driver_id = new.driver_id;
  end if;
  return null;
end;
$$;
drop trigger if exists driver_shifts_forget_location on public.driver_shifts;
create trigger driver_shifts_forget_location after update of ended_at on public.driver_shifts for each row execute function private.forget_offline_driver();

-- Shifts past midnight. A shift left open from an earlier day still ends with that
-- day, unless the driver was seen in the last 15 minutes. Then they're working.
create or replace function public.go_online()
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_driver uuid := auth.uid();
  v_started timestamptz;
begin
  if v_driver is null or not exists (select 1 from profiles p where p.id = v_driver and p.is_driver) then
    raise exception 'Only a driver can go online' using errcode = '42501';
  end if;
  -- Two taps, or two phones, take turns here.
  perform pg_advisory_xact_lock(hashtextextended('driver_shift:' || v_driver::text, 0));

  update driver_shifts s
    set ended_at = greatest(
      s.started_at,
      ((s.started_at at time zone 'America/Los_Angeles')::date + 1)::timestamp at time zone 'America/Los_Angeles'
    )
    where s.driver_id = v_driver
      and s.ended_at is null
      and (s.started_at at time zone 'America/Los_Angeles')::date < (now() at time zone 'America/Los_Angeles')::date
      and not exists (select 1 from driver_locations l where l.driver_id = v_driver and l.seen_at > now() - interval '15 minutes');

  select s.started_at into v_started from driver_shifts s where s.driver_id = v_driver and s.ended_at is null;
  if v_started is null then
    insert into driver_shifts (driver_id) values (v_driver) returning started_at into v_started;
  end if;
  return v_started;
end;
$$;
create or replace function public.go_offline()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('driver_shift:' || auth.uid()::text, 0));
  update driver_shifts s
    set ended_at = case
      when exists (select 1 from driver_locations l where l.driver_id = auth.uid() and l.seen_at > now() - interval '15 minutes') then greatest(now(), s.started_at)
      else least(
        greatest(now(), s.started_at),
        ((s.started_at at time zone 'America/Los_Angeles')::date + 1)::timestamp at time zone 'America/Los_Angeles'
      ) end
    where s.driver_id = auth.uid() and s.ended_at is null;
end;
$$;

revoke all on function public.heartbeat(double precision, double precision, real, real) from public, anon;
grant execute on function public.heartbeat(double precision, double precision, real, real) to authenticated;
revoke all on function private.forget_offline_driver() from public, anon, authenticated;
