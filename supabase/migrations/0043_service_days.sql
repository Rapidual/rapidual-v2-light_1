-- Pickup hours and driving days (founder, December 23, 2026).
--
-- * Pickups run Monday to Friday, 8 AM to 6 PM.
-- * Nobody drives on Saturday or Sunday. Friday's laundry comes back Monday.
--
-- Both live in the one app_settings row the booking functions already read, so
-- either can change without an app release. days uses 0 for Sunday.
--
-- The laundry return date was always pickup + 1. create_laundry_custody is
-- replaced by 0020 on the release train, so this does not replace it again. A
-- trigger on stops moves a new stop off a closed day, whichever version runs.

update public.app_settings
set value = value || jsonb_build_object(
      'days', jsonb_build_array(1, 2, 3, 4, 5),
      'windows', jsonb_build_array(
        jsonb_build_object('start', '08:00', 'end', '11:00', 'label', '8–11 AM', 'sort', 1),
        jsonb_build_object('start', '11:00', 'end', '14:00', 'label', '11 AM–2 PM', 'sort', 2),
        jsonb_build_object('start', '14:00', 'end', '18:00', 'label', '2–6 PM', 'sort', 3)
      )
    ),
    updated_at = now()
where key = 'pickup_windows';

comment on table public.app_settings is
  'Server configuration. pickup_windows holds the service days (0 is Sunday) and hours used by available_pickup_days, order booking, and return dates.';

create or replace function public.is_service_day(p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- No days list means every day, which is how 0007 behaved.
  select coalesce((
    select s.value -> 'days' @> to_jsonb(extract(dow from p_date)::int)
    from public.app_settings s
    where s.key = 'pickup_windows' and jsonb_typeof(s.value -> 'days') = 'array'
  ), true);
$$;
comment on function public.is_service_day(date) is
  'True when Rapidual drives that day. The days are app_settings.pickup_windows.days.';

create or replace function public.next_service_day(p_date date)
returns date
language sql
stable
security definer
set search_path = public
as $$
  -- An empty list would never match. Fall back to the day asked for.
  select coalesce(
    (select p_date + n from generate_series(1, 7) n where public.is_service_day(p_date + n) order by n limit 1),
    p_date + 1
  );
$$;
comment on function public.next_service_day(date) is
  'The first driving day after a date. Laundry picked up on that date comes back then.';

revoke all on function public.is_service_day(date) from public, anon;
revoke all on function public.next_service_day(date) from public, anon;
grant execute on function public.is_service_day(date) to authenticated, service_role;
grant execute on function public.next_service_day(date) to authenticated, service_role;

-- ── Booking ────────────────────────────────────────────────
-- 0007's functions with one more check each.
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

create or replace function public.available_pickup_days(p_address uuid, p_count int default 6)
returns table (
  service_date    date,
  window_label    text,
  starts_at       timestamptz,
  ends_at         timestamptz,
  route_id        text,
  route_name      text,
  schedule_source text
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

    return query
      select
        v_date,
        w.label,
        ((v_date + w.window_start) at time zone 'America/Los_Angeles'),
        ((v_date + w.window_end) at time zone 'America/Los_Angeles'),
        v_route,
        v_route_name,
        'route'::text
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

comment on function public.available_pickup_days(uuid, int) is
  'Next pickup days for an address. The weekday is routes.service_day for the ZIP route. The driving days and hours are app_settings.pickup_windows.';

-- ── Stops never land on a day nobody drives ────────────────
-- A pickup keeps the date the customer booked. The booking check covers it.
create or replace function public.keep_stops_on_service_days()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind <> 'laundry_pickup' and new.status = 'pending' and not public.is_service_day(new.service_date) then
    new.service_date := public.next_service_day(new.service_date);
  end if;
  return new;
end;
$$;
revoke all on function public.keep_stops_on_service_days() from public, anon, authenticated;

drop trigger if exists stops_keep_on_service_days on public.stops;
create trigger stops_keep_on_service_days
  before insert on public.stops
  for each row execute procedure public.keep_stops_on_service_days();

-- Returns already booked for a weekend that has not happened yet.
update public.stops
set service_date = public.next_service_day(service_date)
where kind <> 'laundry_pickup'
  and status = 'pending'
  and service_date >= (now() at time zone 'America/Los_Angeles')::date
  and not public.is_service_day(service_date);
