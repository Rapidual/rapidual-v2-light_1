-- Closed dates (founder, December 23, 2026): Christmas Day and New Year's Day.
--
-- One config value holds them: app_settings, key closed_dates. Nothing in either
-- app names a date. A closed date takes no scheduled pickup and gets no return.
--
-- To change the list, run one of these in the SQL editor. No app release:
--   select public.close_date('2027-07-05', 'Independence Day');
--   select public.open_date('2027-07-05');
--   select * from public.closed_dates();
-- close_date says how many pickups are already booked that day. Those stay
-- booked, so call those customers. Returns and store stops move to the next
-- driving day on their own.
--
-- These are single dates, not yearly ones. Next year's are added the same way.

insert into public.app_settings (key, value) values (
  'closed_dates',
  '[{"date": "2026-12-25", "name": "Christmas Day"}, {"date": "2027-01-01", "name": "New Year''s Day"}]'
);

create or replace function public.closed_dates()
returns table (closed_on date, name text)
language sql
stable
security definer
set search_path = public
as $$
  -- A row typed by hand with a bad date is skipped, so one typo can't stop booking.
  select (e ->> 'date')::date, coalesce(nullif(btrim(e ->> 'name'), ''), 'the day')
  from public.app_settings s,
       jsonb_array_elements(case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end) e
  where s.key = 'closed_dates' and pg_input_is_valid(e ->> 'date', 'date')
  order by 1;
$$;
comment on function public.closed_dates() is
  'Dates Rapidual does not drive, from app_settings.closed_dates.';

create or replace function public.closed_date_name(p_date date)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select c.name from public.closed_dates() c where c.closed_on = p_date limit 1;
$$;
comment on function public.closed_date_name(date) is
  'Why a date is closed, or null when it is not on the closed list. Weekends are not on it.';

create or replace function public.is_service_day(p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- No days list means every day, which is how 0007 behaved.
  select public.closed_date_name(p_date) is null and coalesce((
    select s.value -> 'days' @> to_jsonb(extract(dow from p_date)::int)
    from public.app_settings s
    where s.key = 'pickup_windows' and jsonb_typeof(s.value -> 'days') = 'array'
  ), true);
$$;
comment on function public.is_service_day(date) is
  'True when Rapidual drives that day: a day in app_settings.pickup_windows.days that is not in app_settings.closed_dates.';

create or replace function public.next_service_day(p_date date)
returns date
language sql
stable
security definer
set search_path = public
as $$
  -- An empty list would never match. Fall back to the day asked for.
  select coalesce(
    (select p_date + n from generate_series(1, 60) n where public.is_service_day(p_date + n) order by n limit 1),
    p_date + 1
  );
$$;

-- ── Changing the list ──────────────────────────────────────
create or replace function private.change_closed_date(p_date date, p_name text, p_close boolean)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.app_settings as s (key, value)
  values ('closed_dates', case when p_close then jsonb_build_array(jsonb_build_object('date', p_date, 'name', p_name)) else '[]'::jsonb end)
  on conflict (key) do update set
    value = coalesce((
      select jsonb_agg(e order by e ->> 'date')
      from jsonb_array_elements(s.value || excluded.value) e
      where e ->> 'date' is distinct from p_date::text or (p_close and e = excluded.value -> 0)
    ), '[]'::jsonb),
    updated_at = now();
$$;
revoke all on function private.change_closed_date(date, text, boolean) from public, anon, authenticated;

create or replace function public.close_date(p_date date, p_name text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_moved integer;
  v_booked integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and not public.is_admin() then
    raise exception 'Only an admin can close a date' using errcode = '42501';
  end if;
  if p_date is null or p_date < (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Pick today or a later date' using errcode = '22023';
  end if;
  if nullif(btrim(p_name), '') is null then
    raise exception 'Give the date a name customers will understand' using errcode = '22023';
  end if;
  perform private.change_closed_date(p_date, left(btrim(p_name), 60), true);

  update public.stops set service_date = public.next_service_day(service_date)
  where service_date = p_date and status = 'pending' and kind <> 'laundry_pickup';
  get diagnostics v_moved = row_count;
  select count(*) into v_booked from public.stops
  where service_date = p_date and status = 'pending' and kind = 'laundry_pickup';
  return format('Closed %s. %s stop(s) moved to %s. %s pickup(s) are still booked that day.',
    p_date, v_moved, public.next_service_day(p_date), v_booked);
end;
$$;

create or replace function public.open_date(p_date date)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and not public.is_admin() then
    raise exception 'Only an admin can open a date' using errcode = '42501';
  end if;
  perform private.change_closed_date(p_date, '', false);
  return format('%s is open. Stops that moved off it stay where they are.', p_date);
end;
$$;

revoke all on function public.closed_dates() from public, anon;
revoke all on function public.closed_date_name(date) from public, anon;
revoke all on function public.close_date(date, text) from public, anon;
revoke all on function public.open_date(date) from public, anon;
grant execute on function public.closed_dates() to authenticated, service_role;
grant execute on function public.closed_date_name(date) to authenticated, service_role;
grant execute on function public.close_date(date, text) to authenticated, service_role;
grant execute on function public.open_date(date) to authenticated, service_role;

-- ── Booking ────────────────────────────────────────────────
-- 0045's booking check, which now names a closed day.
create or replace function public.enforce_order_service_area()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_zip text;
  v_route text;
  v_service_day int;
  v_local timestamp;
  v_dow int;
  v_tod time;
  v_windows jsonb;
begin
  -- Touching updated_at (a driver stop write does this) is not a new booking.
  if tg_op = 'UPDATE'
     and new.address_id is not distinct from old.address_id
     and new.scheduled_for is not distinct from old.scheduled_for then
    return new;
  end if;

  if new.address_id is null then
    if coalesce(auth.role(), '') in ('authenticated', 'anon') then
      raise exception 'A pickup address in the pilot service area is required' using errcode = '23514';
    end if;
    return new;
  end if;

  select a.user_id, a.zip into v_owner, v_zip
  from public.addresses a
  where a.id = new.address_id;

  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and v_owner is distinct from auth.uid()
     and not public.is_admin() then
    raise exception 'You can only book your own address' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.service_area_zips z
    where z.zip = v_zip and z.active
  ) then
    raise exception 'This address is not in the Rapidual service area' using errcode = '23514';
  end if;

  select z.route_id, r.service_day into v_route, v_service_day
  from public.service_area_zips z
  left join public.routes r on r.id = z.route_id
  where z.zip = v_zip and z.active;

  if v_route is null or v_service_day is null then
    raise exception 'This ZIP is not on a route yet' using errcode = '23514';
  end if;

  -- orders are laundry. 0005 copies orders.route_id onto the laundry stops.
  -- Retail uses enforce_retail_service_area and does not use this day gate.
  new.route_id := v_route;

  select value -> 'windows' into v_windows
  from public.app_settings
  where key = 'pickup_windows';

  v_local := new.scheduled_for at time zone 'America/Los_Angeles';
  v_dow := extract(dow from v_local)::int;
  v_tod := v_local::time;

  if v_local::date < (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'That pickup date is in the past' using errcode = '23514';
  end if;

  if public.closed_date_name(v_local::date) is not null then
    raise exception 'We are closed that day' using errcode = '23514';
  end if;

  if not public.is_service_day(v_local::date) then
    raise exception 'We do not pick up on that day' using errcode = '23514';
  end if;

  if v_dow is distinct from v_service_day then
    raise exception 'That pickup day is not on this route' using errcode = '23514';
  end if;

  if v_windows is null or not exists (
    select 1
    from jsonb_array_elements(v_windows) w
    where (w ->> 'start')::time <= v_tod
      and v_tod < (w ->> 'end')::time
  ) then
    raise exception 'That pickup time is outside service hours' using errcode = '23514';
  end if;

  if v_local < (now() at time zone 'America/Los_Angeles') then
    raise exception 'That pickup time is in the past' using errcode = '23514';
  end if;

  return new;
end;
$$;

-- 0045's list, with two more columns: the day the laundry comes back, and the
-- closed days it waits through. An older app ignores them.
drop function public.available_pickup_days(uuid, int);
create or replace function public.available_pickup_days(p_address uuid, p_count int default 6)
returns table (
  service_date    date,
  window_label    text,
  starts_at       timestamptz,
  ends_at         timestamptz,
  route_id        text,
  route_name      text,
  schedule_source text,
  return_date     date,
  return_closed   text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_zip text;
  v_route text;
  v_route_name text;
  v_service_day int;
  v_windows jsonb;
  v_today date;
  v_date date;
  v_found int := 0;
  v_limit int;
  v_return date;
  v_closed text;
begin
  if coalesce(auth.role(), '') = 'anon'
     or (coalesce(auth.role(), '') = 'authenticated' and auth.uid() is null) then
    raise exception 'Sign in to see pickup days' using errcode = '42501';
  end if;

  select a.user_id, a.zip into v_owner, v_zip
  from public.addresses a
  where a.id = p_address;

  if v_owner is null then
    raise exception 'Address not found' using errcode = '42501';
  end if;

  if coalesce(auth.role(), '') = 'authenticated'
     and v_owner is distinct from auth.uid()
     and not public.is_admin() then
    raise exception 'Cannot read another member address' using errcode = '42501';
  end if;

  select z.route_id, r.name, r.service_day
    into v_route, v_route_name, v_service_day
  from public.service_area_zips z
  join public.routes r on r.id = z.route_id
  where z.zip = v_zip and z.active;

  if v_route is null or v_service_day is null then
    return;
  end if;

  select value -> 'windows' into v_windows
  from public.app_settings
  where key = 'pickup_windows';
  if v_windows is null then
    return;
  end if;

  v_limit := least(greatest(coalesce(p_count, 6), 1), 14);
  v_today := (now() at time zone 'America/Los_Angeles')::date;
  v_date := v_today;

  while v_found < v_limit and v_date < v_today + 90 loop
    v_date := v_date + 1;
    if extract(dow from v_date)::int is distinct from v_service_day or not public.is_service_day(v_date) then
      continue;
    end if;

    -- The closed days this laundry waits through, so the app can say why.
    v_return := public.next_service_day(v_date);
    select string_agg(public.closed_date_name(d::date), ' and ' order by d) into v_closed
    from generate_series(v_date + 1, v_return - 1, interval '1 day') d
    where public.closed_date_name(d::date) is not null;

    return query
      select
        v_date,
        w.label,
        ((v_date + w.window_start) at time zone 'America/Los_Angeles'),
        ((v_date + w.window_end) at time zone 'America/Los_Angeles'),
        v_route,
        v_route_name,
        'route'::text,
        v_return,
        v_closed
      from (
        select
          elem ->> 'label' as label,
          (elem ->> 'start')::time as window_start,
          (elem ->> 'end')::time as window_end,
          coalesce((elem ->> 'sort')::int, 0) as sort
        from jsonb_array_elements(v_windows) elem
      ) w
      order by w.sort, w.window_start;

    v_found := v_found + 1;
  end loop;
end;
$$;

revoke all on function public.available_pickup_days(uuid, int) from public, anon;
grant execute on function public.available_pickup_days(uuid, int) to authenticated, service_role;
comment on function public.available_pickup_days(uuid, int) is
  'Next pickup days for an address, and when each comes back. The weekday is routes.service_day for the ZIP route. The driving days and hours are app_settings.pickup_windows, minus app_settings.closed_dates.';

-- Returns already booked for either date.
update public.stops
set service_date = public.next_service_day(service_date)
where kind <> 'laundry_pickup'
  and status = 'pending'
  and service_date >= (now() at time zone 'America/Los_Angeles')::date
  and public.closed_date_name(service_date) is not null;
