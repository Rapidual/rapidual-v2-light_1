-- One-time pickup days for a route.
--
-- Founder decision, December 23, 2026: Newport Beach gets a pickup on Thursday,
-- December 31, because its Friday, January 1, is closed. That laundry comes back
-- Monday, January 4, the next day Rapidual drives.
--
-- The days are in app_settings, key extra_pickup_days. Nothing in the apps names
-- one. To change them, run one of these in the SQL editor. No app release:
--   select public.add_pickup_day('oc-newport-coast', '2026-12-31');
--   select public.remove_pickup_day('oc-newport-coast', '2026-12-31');
-- An extra day must still be a day Rapidual drives: Monday to Friday, not closed.

insert into public.app_settings (key, value) values (
  'extra_pickup_days', '[{"route": "oc-newport-coast", "date": "2026-12-31"}]'
);

create or replace function public.is_extra_pickup_day(p_route text, p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select s.value @> jsonb_build_array(jsonb_build_object('route', p_route, 'date', p_date))
    from public.app_settings s
    where s.key = 'extra_pickup_days' and jsonb_typeof(s.value) = 'array'
  ), false);
$$;
comment on function public.is_extra_pickup_day(text, date) is
  'True when app_settings.extra_pickup_days gives this route a pickup on this date, on top of its weekday.';

create or replace function public.add_pickup_day(p_route text, p_date date)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and not public.is_admin() then
    raise exception 'Only an admin can add a pickup day' using errcode = '42501';
  end if;
  if not exists (select 1 from public.routes where id = p_route) then
    raise exception 'There is no route called %', p_route using errcode = '22023';
  end if;
  if p_date is null or p_date <= (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Pick a later date' using errcode = '22023';
  end if;
  if not public.is_service_day(p_date) then
    raise exception 'Rapidual does not drive on %', to_char(p_date, 'FMDay, FMMonth FMDD') using errcode = '22023';
  end if;
  insert into public.app_settings as s (key, value)
  values ('extra_pickup_days', jsonb_build_array(jsonb_build_object('route', p_route, 'date', p_date)))
  on conflict (key) do update set
    value = case when s.value @> excluded.value then s.value else s.value || excluded.value end,
    updated_at = now();
  return format('%s has a pickup on %s. That laundry comes back %s.', p_route, p_date, public.next_service_day(p_date));
end;
$$;

create or replace function public.remove_pickup_day(p_route text, p_date date)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booked integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and not public.is_admin() then
    raise exception 'Only an admin can remove a pickup day' using errcode = '42501';
  end if;
  update public.app_settings s set
    value = coalesce((
      select jsonb_agg(e) from jsonb_array_elements(s.value) e
      where not (e ->> 'route' = p_route and e ->> 'date' = p_date::text)
    ), '[]'::jsonb),
    updated_at = now()
  where s.key = 'extra_pickup_days';
  select count(*) into v_booked from public.stops
  where route_id = p_route and service_date = p_date and kind = 'laundry_pickup' and status = 'pending';
  return format('Removed. %s pickup(s) are still booked that day, so call those customers.', v_booked);
end;
$$;

revoke all on function public.is_extra_pickup_day(text, date) from public, anon;
revoke all on function public.add_pickup_day(text, date) from public, anon;
revoke all on function public.remove_pickup_day(text, date) from public, anon;
grant execute on function public.is_extra_pickup_day(text, date) to authenticated, service_role;
grant execute on function public.add_pickup_day(text, date) to authenticated, service_role;
grant execute on function public.remove_pickup_day(text, date) to authenticated, service_role;

-- ── Booking ────────────────────────────────────────────────
-- 0045's two functions. Each now also takes an extra day for the route.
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

  if v_dow is distinct from v_service_day and not public.is_extra_pickup_day(v_route, v_local::date) then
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
    if not public.is_service_day(v_date)
       or (extract(dow from v_date)::int is distinct from v_service_day and not public.is_extra_pickup_day(v_route, v_date)) then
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
