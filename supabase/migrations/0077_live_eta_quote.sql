-- 0076 must be applied first.
--
-- Pre-checkout coverage and scheduled windows for the live ETA quote.
-- Safe to run twice. Rolling back drops only what this file adds.
--
-- The quote switch stays off. This file does not turn on on-demand, does not
-- create driver offers, and does not store MAPBOX_SERVER_TOKEN.
-- Mapbox Matrix cache and caps stay in 0076.

insert into public.app_settings (key, value)
values (
  'routing_quote',
  jsonb_build_object('enabled', false)
)
on conflict (key) do nothing;

create or replace function public.routing_quote_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select (value ->> 'enabled')::boolean
    from public.app_settings
    where key = 'routing_quote'
  ), false);
$$;

comment on function public.routing_quote_enabled() is
  'True only when routing_quote.enabled is true. Default false. The quote API still answers while the switch is off.';

revoke all on function public.routing_quote_enabled() from public, anon, authenticated;
grant execute on function public.routing_quote_enabled() to service_role;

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
      'opens', coalesce(to_char(v_opens, 'HH24:MI'), '08:00'),
      'closes', coalesce(to_char(v_closes, 'HH24:MI'), '20:00')
    ),
    'scheduled', jsonb_build_object(
      'days', coalesce((
        select s.value -> 'days' from public.app_settings s where s.key = 'pickup_windows'
      ), '[1,2,3,4,5]'::jsonb),
      'start', '08:00',
      'end', '18:00',
      'windows', v_scheduled_windows
    )
  );
end;
$$;

comment on function public.quote_pickup_coverage(text, timestamptz) is
  'ZIP coverage for the 21 pilot ZIPs, on-demand 8 AM-8 PM, closed dates, and Mon-Fri scheduled windows. Does not invent an ETA.';

create or replace function public.quote_pickup_context(
  p_address uuid,
  p_at timestamptz default now()
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_zip text;
  v_lat double precision;
  v_lng double precision;
  v_status jsonb;
  v_coverage jsonb;
  v_windows jsonb;
begin
  if coalesce(auth.role(), '') = 'anon'
     or (coalesce(auth.role(), '') = 'authenticated' and auth.uid() is null) then
    raise exception 'Sign in to quote a pickup' using errcode = '42501';
  end if;

  select a.user_id, a.zip, a.lat, a.lng
    into v_owner, v_zip, v_lat, v_lng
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

  v_coverage := public.quote_pickup_coverage(v_zip, p_at);
  v_status := public.on_demand_status(p_address, p_at);

  select coalesce(jsonb_agg(jsonb_build_object(
    'serviceDate', d.service_date,
    'label', d.window_label,
    'startsAt', d.starts_at,
    'endsAt', d.ends_at,
    'routeId', d.route_id,
    'routeName', d.route_name,
    'returnDate', d.return_date,
    'returnClosed', d.return_closed
  ) order by d.starts_at), '[]'::jsonb)
    into v_windows
  from public.available_pickup_days(p_address, 6) d;

  return v_coverage || jsonb_build_object(
    'addressId', p_address,
    'lat', v_lat,
    'lng', v_lng,
    'enabled', public.routing_quote_enabled(),
    'onDemand', (v_coverage -> 'onDemand') || jsonb_build_object(
      'open', coalesce((v_status ->> 'open')::boolean, false),
      'reason', coalesce(v_status ->> 'reason', 'off'),
      'opensAt', v_status -> 'opens_at',
      'closedFor', v_status -> 'closed_for'
    ),
    'scheduled', (v_coverage -> 'scheduled') || jsonb_build_object('windows', v_windows)
  );
end;
$$;

comment on function public.quote_pickup_context(uuid, timestamptz) is
  'One address quote context: on-demand status, scheduled windows, and the confirmed pin. Does not call Mapbox.';

revoke all on function public.quote_pickup_coverage(text, timestamptz) from public, anon;
revoke all on function public.quote_pickup_context(uuid, timestamptz) from public, anon;
grant execute on function public.quote_pickup_coverage(text, timestamptz) to authenticated, service_role;
grant execute on function public.quote_pickup_context(uuid, timestamptz) to authenticated, service_role;
