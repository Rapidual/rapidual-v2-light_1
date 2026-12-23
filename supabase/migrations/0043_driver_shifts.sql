-- Driver shifts and route acceptance.
--
-- "Go online" was a switch on one phone. Dispatch could not see it, and nothing
-- kept the hours. A shift is now a row that only the two functions below write.
--
-- A stop records when its driver accepted it. The time is the server's. It is
-- cleared when dispatch gives the stop to someone else or moves it to another
-- day, so a new assignment always has to be accepted again.

create table public.driver_shifts (
  id         uuid primary key default gen_random_uuid(),
  driver_id  uuid not null references public.profiles (id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at   timestamptz,
  constraint driver_shifts_order check (ended_at is null or ended_at >= started_at)
);

create unique index driver_shifts_one_open on public.driver_shifts (driver_id) where ended_at is null;
create index driver_shifts_driver_started on public.driver_shifts (driver_id, started_at desc);

alter table public.driver_shifts enable row level security;
create policy "driver or admin reads shifts" on public.driver_shifts
  for select to authenticated
  using (driver_id = auth.uid() or public.is_admin());

revoke all on table public.driver_shifts from public, anon, authenticated;
grant select on table public.driver_shifts to authenticated;

comment on table public.driver_shifts is
  'One row per shift. ended_at null means online. Written only by go_online() and go_offline().';

-- A shift left open overnight ends at the end of its own Pacific day, so a
-- forgotten switch does not add a day of hours.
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
      and (s.started_at at time zone 'America/Los_Angeles')::date < (now() at time zone 'America/Los_Angeles')::date;

  select s.started_at into v_started from driver_shifts s where s.driver_id = v_driver and s.ended_at is null;
  if v_started is null then
    insert into driver_shifts (driver_id) values (v_driver) returning started_at into v_started;
  end if;
  return v_started;
end;
$$;

-- Always succeeds for a signed-in caller. Ending a shift must never fail
-- because the driver role was removed during it.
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
    set ended_at = least(
      greatest(now(), s.started_at),
      ((s.started_at at time zone 'America/Los_Angeles')::date + 1)::timestamp at time zone 'America/Los_Angeles'
    )
    where s.driver_id = auth.uid() and s.ended_at is null;
end;
$$;

revoke all on function public.go_online() from public, anon;
revoke all on function public.go_offline() from public, anon;
grant execute on function public.go_online() to authenticated;
grant execute on function public.go_offline() to authenticated;

-- ── Route acceptance ───────────────────────────────────────
alter table public.stops add column accepted_at timestamptz;
comment on column public.stops.accepted_at is
  'When the assigned driver accepted this stop. Server time. Cleared on reassignment or a new day.';

create or replace function public.keep_stop_acceptance()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.accepted_at := null;
  elsif new.assigned_driver_id is distinct from old.assigned_driver_id
     or new.service_date is distinct from old.service_date
  then
    new.accepted_at := null;
  elsif new.accepted_at is distinct from old.accepted_at then
    -- Only the assigned driver accepts, once, at the server's time.
    if old.accepted_at is null and auth.uid() is not null and auth.uid() = new.assigned_driver_id then
      new.accepted_at := now();
    else
      new.accepted_at := old.accepted_at;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.keep_stop_acceptance() from public, anon, authenticated;

create trigger stops_keep_acceptance
  before insert or update on public.stops
  for each row execute procedure public.keep_stop_acceptance();

-- Runs as the caller. "driver updates own stops" (0005) decides which rows.
create or replace function public.accept_route(p_date date)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_count integer;
begin
  update stops s
    set accepted_at = now()
    where s.assigned_driver_id = auth.uid()
      and s.service_date = p_date
      and s.accepted_at is null
      and s.status in ('pending', 'enroute');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.accept_route(date) from public, anon;
grant execute on function public.accept_route(date) to authenticated;
