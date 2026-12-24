-- Rollback for 0049. Each route goes back to its one weekday. Pickups already
-- booked for an extra day stay booked. Check for them first:
--   select * from public.stops where kind = 'laundry_pickup' and status = 'pending' and service_date = '2026-12-31';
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

drop function if exists public.add_pickup_day(text, date);
drop function if exists public.remove_pickup_day(text, date);
drop function if exists public.is_extra_pickup_day(text, date);
delete from public.app_settings where key = 'extra_pickup_days';
