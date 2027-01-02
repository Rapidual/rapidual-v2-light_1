-- Laundry runs every day, all hours (founder, January 1, 2027).
--
-- Scheduled pickups and Pick up now stay server-configurable. This sets the
-- defaults: every day, windows from midnight to midnight, and on-demand open
-- all day. A close of 24:00 is the end of the day. 00:00 would look like a
-- close before the open, and the hours check would treat that as overnight.
--
-- Store delivery is every day the store is open. If the shop setting has no
-- days list, it was following the laundry week, so this sets every day before
-- anything else reads it. Same-day orders still follow each store's hours and
-- the 8 AM to 4 PM ordering window. After the cutoff, today's ordering stays
-- closed and the cart is kept.
--
-- Closed dates stay as they are. None are added.
-- 0147 through 0151 are held by open pull requests.

-- Stores deliver every day. A days list already stored is left as the operator set it.
update public.app_settings
set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}'::jsonb,
    updated_at = now()
where key = 'shop' and jsonb_typeof(value -> 'days') is distinct from 'array';

update public.app_settings
set value = value || jsonb_build_object(
      'days', jsonb_build_array(0, 1, 2, 3, 4, 5, 6),
      'windows', jsonb_build_array(
        jsonb_build_object('start', '00:00', 'end', '04:00', 'label', '12–4 AM', 'sort', 1),
        jsonb_build_object('start', '04:00', 'end', '08:00', 'label', '4–8 AM', 'sort', 2),
        jsonb_build_object('start', '08:00', 'end', '11:00', 'label', '8–11 AM', 'sort', 3),
        jsonb_build_object('start', '11:00', 'end', '14:00', 'label', '11 AM–2 PM', 'sort', 4),
        jsonb_build_object('start', '14:00', 'end', '18:00', 'label', '2–6 PM', 'sort', 5),
        jsonb_build_object('start', '18:00', 'end', '22:00', 'label', '6–10 PM', 'sort', 6),
        jsonb_build_object('start', '22:00', 'end', '24:00', 'label', '10 PM–12 AM', 'sort', 7)
      )
    ),
    updated_at = now()
where key = 'pickup_windows';

-- Every route can be booked any day. The first weekday stays routes.service_day.
update public.app_settings
set value = coalesce((
      select jsonb_agg(jsonb_build_object('route', r.id, 'weekday', d) order by r.id, d)
      from public.routes r
      cross join generate_series(0, 6) d
      where d is distinct from r.service_day
        and exists (select 1 from public.service_area_zips z where z.route_id = r.id and z.active)
    ), '[]'::jsonb),
    updated_at = now()
where key = 'pickup_weekdays';

alter table public.on_demand_areas alter column opens set default '00:00';
alter table public.on_demand_areas alter column closes set default '24:00';
update public.on_demand_areas set opens = '00:00', closes = '24:00';

create or replace function public.quote_pickup_coverage(
  p_zip text,
  p_at timestamptz default now()
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_zip text;
  v_city text;
  v_route text;
  v_route_name text;
  v_service_day int;
  v_in_area boolean := false;
  v_area_enabled boolean := false;
  v_opens time;
  v_closes time;
  v_local timestamp;
  v_date date;
  v_closed text;
  v_in_hours boolean := false;
  v_reason text;
  v_next timestamptz;
  v_windows jsonb;
  v_scheduled_windows jsonb := '[]'::jsonb;
  v_limit int := 6;
  v_found int := 0;
  v_cursor date;
  v_return date;
  v_return_closed text;
begin
  v_zip := nullif(btrim(coalesce(p_zip, '')), '');
  if v_zip is null or v_zip !~ '^[0-9]{5}$' then
    raise exception 'ZIP must be five digits' using errcode = '22023';
  end if;

  select z.city, z.route_id, r.name, r.service_day
    into v_city, v_route, v_route_name, v_service_day
  from public.service_area_zips z
  left join public.routes r on r.id = z.route_id
  where z.zip = v_zip and z.active;

  v_in_area := v_route is not null;

  select a.enabled, a.opens, a.closes
    into v_area_enabled, v_opens, v_closes
  from public.on_demand_areas a
  where a.zip = v_zip;

  v_local := p_at at time zone 'America/Los_Angeles';
  v_date := v_local::date;
  v_closed := public.closed_date_name(v_date);

  if v_opens is not null and v_closes is not null then
    v_in_hours := case
      when v_opens < v_closes then v_local::time >= v_opens and v_local::time < v_closes
      else v_local::time >= v_opens or v_local::time < v_closes
    end;
  end if;

  v_reason := case
    when not v_in_area or not coalesce(v_area_enabled, false) then 'area'
    when v_closed is not null then 'closed_date'
    when not v_in_hours then 'hours'
    else 'open' end;

  if v_reason in ('closed_date', 'hours') and v_in_area and coalesce(v_area_enabled, false) then
    select min(g) into v_next
    from generate_series(date_trunc('hour', p_at), p_at + interval '14 days', interval '30 minutes') g
    where g > p_at
      and public.closed_date_name((g at time zone 'America/Los_Angeles')::date) is null
      and exists (
        select 1 from public.on_demand_areas a
        where a.zip = v_zip and a.enabled
          and case
            when a.opens < a.closes then (g at time zone 'America/Los_Angeles')::time >= a.opens
              and (g at time zone 'America/Los_Angeles')::time < a.closes
            else (g at time zone 'America/Los_Angeles')::time >= a.opens
              or (g at time zone 'America/Los_Angeles')::time < a.closes
          end
      );
  end if;

  select value -> 'windows' into v_windows
  from public.app_settings
  where key = 'pickup_windows';

  if v_in_area and v_service_day is not null and v_windows is not null then
    v_cursor := v_date;
    while v_found < v_limit and v_cursor < v_date + 90 loop
      v_cursor := v_cursor + 1;
      if not public.is_service_day(v_cursor)
         or (extract(dow from v_cursor)::int is distinct from v_service_day
             and not public.is_extra_pickup_day(v_route, v_cursor)) then
        continue;
      end if;

      v_return := public.next_service_day(v_cursor);
      select string_agg(public.closed_date_name(d::date), ' and ' order by d) into v_return_closed
      from generate_series(v_cursor + 1, v_return - 1, interval '1 day') d
      where public.closed_date_name(d::date) is not null;

      v_scheduled_windows := v_scheduled_windows || coalesce((
        select jsonb_agg(jsonb_build_object(
          'serviceDate', v_cursor,
          'label', w.label,
          'startsAt', ((v_cursor + w.window_start) at time zone 'America/Los_Angeles'),
          'endsAt', ((v_cursor + w.window_end) at time zone 'America/Los_Angeles'),
          'routeId', v_route,
          'routeName', v_route_name,
          'returnDate', v_return,
          'returnClosed', v_return_closed
        ) order by w.sort, w.window_start)
        from (
          select
            elem ->> 'label' as label,
            (elem ->> 'start')::time as window_start,
            (elem ->> 'end')::time as window_end,
            coalesce((elem ->> 'sort')::int, 0) as sort
          from jsonb_array_elements(v_windows) elem
        ) w
      ), '[]'::jsonb);

      v_found := v_found + 1;
    end loop;
  end if;

  return jsonb_build_object(
    'zip', v_zip,
    'inPilotArea', v_in_area,
    'city', v_city,
    'closedFor', v_closed,
    'onDemand', jsonb_build_object(
      'areaOpen', v_reason = 'open',
      'reason', v_reason,
      'opensAt', v_next,
      'closedFor', case when v_reason = 'closed_date' then v_closed end,
      'opens', coalesce(to_char(v_opens, 'HH24:MI'), '00:00'),
      'closes', coalesce(to_char(v_closes, 'HH24:MI'), '24:00')
    ),
    'scheduled', jsonb_build_object(
      'days', coalesce((
        select s.value -> 'days' from public.app_settings s where s.key = 'pickup_windows'
      ), '[0,1,2,3,4,5,6]'::jsonb),
      'start', coalesce((select min(elem ->> 'start') from jsonb_array_elements(v_windows) elem), '00:00'),
      'end', coalesce((select max(elem ->> 'end') from jsonb_array_elements(v_windows) elem), '24:00'),
      'windows', v_scheduled_windows
    )
  );
end;
$$;

comment on function public.quote_pickup_coverage(text, timestamptz) is
  'ZIP coverage for the 21 pilot ZIPs, on-demand hours, closed dates, and scheduled windows from app_settings. Does not invent an ETA.';

-- Every day is bookable, so 14 pickup days is only two weeks. Weekly pickups
-- and a pause of up to 12 weeks need a longer list. The app still asks for the
-- days it shows.
do $$
declare
  src text;
begin
  src := pg_get_functiondef('public.available_pickup_days(uuid, integer)'::regprocedure);
  -- Running twice leaves the longer list in place.
  if position('1), 90)' in src) > 0 then
    null;
  elsif position('1), 14)' in src) = 0 then
    raise exception 'available_pickup_days is not the version this migration knows';
  else
    execute replace(src, 'least(greatest(coalesce(p_count, 6), 1), 14)', 'least(greatest(coalesce(p_count, 6), 1), 90)');
  end if;
  src := pg_get_functiondef('private.autopilot_slots(uuid)'::regprocedure);
  execute replace(src, 'available_pickup_days(a.address_id, 14)', 'available_pickup_days(a.address_id, 90)');
  src := pg_get_functiondef('public.save_autopilot(uuid, timestamptz, integer, text, text, boolean)'::regprocedure);
  execute replace(replace(src, 'available_pickup_days(p_address, 14)', 'available_pickup_days(p_address, 90)'), 'available_pickup_days(p_address, 14)', 'available_pickup_days(p_address, 90)');
end $$;
