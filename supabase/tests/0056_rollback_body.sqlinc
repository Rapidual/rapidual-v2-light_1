-- Rollback for 0056. Positions are deleted. Shifts end at midnight again. PostGIS stays installed.
drop trigger if exists driver_shifts_forget_location on public.driver_shifts;
drop function if exists private.forget_offline_driver();
drop function if exists public.heartbeat(double precision, double precision, real, real);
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
drop table if exists public.driver_locations;
