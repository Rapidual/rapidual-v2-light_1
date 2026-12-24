-- More than one pickup day a week for a route, and so for every ZIP on it.
--
-- A route keeps its first weekday in routes.service_day. Any others are in
-- app_settings, key pickup_weekdays. Booking and the list of open days already
-- ask is_extra_pickup_day() about each date, so a new weekday works everywhere
-- as soon as it's saved. Nothing changes until an admin adds one:
--   select public.set_pickup_weekdays('oc-newport-coast', '{2,5}');  -- Tuesday and Friday
-- or Admin, Account, Pickup days in the app.

insert into public.app_settings (key, value) values ('pickup_weekdays', '[]') on conflict (key) do nothing;

create or replace function public.is_extra_pickup_day(p_route text, p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select bool_or(s.value @> jsonb_build_array(
      case s.key when 'extra_pickup_days' then jsonb_build_object('route', p_route, 'date', p_date)
                 else jsonb_build_object('route', p_route, 'weekday', extract(dow from p_date)::int) end))
    from public.app_settings s
    where s.key in ('extra_pickup_days', 'pickup_weekdays') and jsonb_typeof(s.value) = 'array'
  ), false);
$$;
comment on function public.is_extra_pickup_day(text, date) is
  'True when this route has a pickup on this date on top of routes.service_day: one of its other weekdays, or a one-time day.';

/* Every route: its ZIPs, its weekdays, and how many pickups are booked on each from tomorrow on. 0 is Sunday. */
create or replace function public.pickup_weekdays()
returns table (route_id text, name text, zips text[], weekdays integer[], booked jsonb)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can see pickup days' using errcode = '42501';
  end if;
  return query
  select r.id, r.name,
    (select array_agg(z.zip order by z.zip) from public.service_area_zips z where z.route_id = r.id and z.active),
    (select array_agg(distinct d.day order by d.day) from (
      select r.service_day as day
      union all
      select (e ->> 'weekday')::integer from public.app_settings s, jsonb_array_elements(s.value) e where s.key = 'pickup_weekdays' and e ->> 'route' = r.id
    ) d where d.day is not null),
    coalesce((select jsonb_object_agg(b.day, b.n) from (
      select extract(dow from t.service_date)::integer as day, count(*) as n from public.stops t
      where t.route_id = r.id and t.kind = 'laundry_pickup' and t.status = 'pending' and t.service_date > (now() at time zone 'America/Los_Angeles')::date
      group by 1
    ) b), '{}'::jsonb)
  from public.routes r
  where exists (select 1 from public.service_area_zips z where z.route_id = r.id and z.active)
  order by r.name;
end;
$$;

/* Sets all of a route's weekdays. Pickups already booked stay booked, and the answer says how many are on a day that was dropped. */
create or replace function public.set_pickup_weekdays(p_route text, p_weekdays integer[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer[];
  v_first integer;
  v_booked integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and not public.is_admin() then
    raise exception 'Only an admin can change pickup days' using errcode = '42501';
  end if;
  -- One change at a time, so two admins can't each keep half.
  perform pg_advisory_xact_lock(hashtextextended('pickup_weekdays', 0));
  select r.service_day into v_first from public.routes r where r.id = p_route for update;
  if not found then
    raise exception 'There is no route called %', p_route using errcode = '22023';
  end if;
  select array_agg(distinct d order by d) into v_days from unnest(p_weekdays) d where d is not null;
  if v_days is null then
    raise exception 'Keep at least one pickup day' using errcode = '22023', hint = 'empty';
  end if;
  if exists (
    select 1 from unnest(v_days) d
    where not coalesce((select s.value -> 'days' @> to_jsonb(d) from public.app_settings s where s.key = 'pickup_windows' and jsonb_typeof(s.value -> 'days') = 'array'), false)
  ) then
    raise exception 'Rapidual does not drive on one of those days' using errcode = '22023', hint = 'closed';
  end if;
  -- The first weekday stays the one it was, when it's still there.
  if v_first is null or not v_first = any (v_days) then
    v_first := v_days[1];
    update public.routes set service_day = v_first where id = p_route;
  end if;
  insert into public.app_settings as s (key, value) values ('pickup_weekdays', '[]') on conflict (key) do nothing;
  update public.app_settings s set
    value = coalesce((select jsonb_agg(e) from jsonb_array_elements(s.value) e where e ->> 'route' <> p_route), '[]'::jsonb)
      || coalesce((select jsonb_agg(jsonb_build_object('route', p_route, 'weekday', d)) from unnest(v_days) d where d <> v_first), '[]'::jsonb),
    updated_at = now()
  where s.key = 'pickup_weekdays';
  select count(*) into v_booked from public.stops t
  where t.route_id = p_route and t.kind = 'laundry_pickup' and t.status = 'pending'
    and t.service_date > (now() at time zone 'America/Los_Angeles')::date
    and not extract(dow from t.service_date)::integer = any (v_days) and not public.is_extra_pickup_day(p_route, t.service_date);
  return v_booked;
end;
$$;

revoke all on function public.pickup_weekdays() from public, anon;
revoke all on function public.set_pickup_weekdays(text, integer[]) from public, anon;
grant execute on function public.pickup_weekdays() to authenticated, service_role;
grant execute on function public.set_pickup_weekdays(text, integer[]) to authenticated, service_role;
