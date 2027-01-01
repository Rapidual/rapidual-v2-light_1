-- A customer sees an arrival time only when it came from Mapbox's drive times.
--
-- Without a Mapbox token, or past its monthly limit, the routing engine falls back to straight lines. That's fine for
-- putting stops in order. It isn't a time to give someone waiting at a door, so they get how many stops are first instead.
-- Track, store orders, and the messages on the way all read these two functions.

create or replace function private.stop_plan(p_stop uuid, out eta_min numeric, out ahead integer)
language plpgsql stable security definer set search_path = public
as $$
declare
  d public.stops;
  v_now integer := extract(hour from now() at time zone 'America/Los_Angeles') * 60 + extract(minute from now() at time zone 'America/Los_Angeles');
begin
  select * into d from public.stops where id = p_stop;
  if d.assigned_driver_id is null then return; end if;
  if to_regclass('public.route_plans') is not null and to_regclass('public.route_plan_stops') is not null then
    execute $q$ select case when p.matrix_source = 'mapbox' then s.eta_min + coalesce(s.wait_min, 0) end, (select count(*) from public.route_plan_stops b join public.stops x on x.id = b.stop_id
          where b.plan_id = p.id and b.seq < s.seq and x.status in ('pending', 'enroute'))
      from public.route_plan_stops s join public.route_plans p on p.id = s.plan_id
      where s.stop_id = $1 and p.driver_id = $2 and p.service_date = $3 and p.computed_at > now() - interval '45 minutes' and s.eta_min + coalesce(s.wait_min, 0) >= $4 - 10 $q$
    into eta_min, ahead using d.id, d.assigned_driver_id, d.service_date, v_now;
  end if;
  ahead := case when d.status = 'enroute' then 0 else coalesce(ahead, (select count(*) from public.stops x where x.assigned_driver_id = d.assigned_driver_id and x.service_date = d.service_date
    and x.status in ('pending', 'enroute') and x.id <> d.id and (x.status = 'enroute' or x.seq < d.seq))) end;
end;
$$;

create or replace function public.shop_tracking(p_order uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  o public.shop_orders;
  d public.stops;
  v_ahead integer;
  v_eta numeric;
  v_now integer := extract(hour from now() at time zone 'America/Los_Angeles') * 60 + extract(minute from now() at time zone 'America/Los_Angeles');
  v jsonb;
begin
  select * into o from public.shop_orders where id = p_order and user_id = auth.uid();
  if o.id is null then raise exception 'That order is gone' using errcode = 'P0002'; end if;
  if not public.shop_plus() or o.state <> 'confirmed' or o.delivery not in ('waiting', 'on_the_way') then return null; end if;
  select * into d from public.stops where shop_order_id = o.id and kind = 'retail_dropoff' and status in ('pending', 'enroute');
  if d.assigned_driver_id is null or d.accepted_at is null then return null; end if;
  if to_regclass('public.route_plans') is not null and to_regclass('public.route_plan_stops') is not null then
    -- An arrival time that has come and gone, or a plan from this morning, isn''t one.
    execute $q$ select case when p.matrix_source = 'mapbox' then s.eta_min + coalesce(s.wait_min, 0) end, (select count(*) from public.route_plan_stops b join public.stops x on x.id = b.stop_id
          where b.plan_id = p.id and b.seq < s.seq and x.status in ('pending', 'enroute'))
      from public.route_plan_stops s join public.route_plans p on p.id = s.plan_id
      where s.stop_id = $1 and p.driver_id = $2 and p.service_date = $3 and p.computed_at > now() - interval '45 minutes' and s.eta_min + coalesce(s.wait_min, 0) >= $4 - 10 $q$
    into v_eta, v_ahead using d.id, d.assigned_driver_id, d.service_date, v_now;
  end if;
  v_ahead := coalesce(v_ahead, (select count(*) from public.stops x where x.assigned_driver_id = d.assigned_driver_id and x.service_date = d.service_date and x.status in ('pending', 'enroute') and x.id <> d.id
    and (x.status = 'enroute' or x.seq < d.seq)));
  select jsonb_build_object('driver', split_part(btrim(coalesce(a.legal_name, p.full_name, 'Your driver')), ' ', 1),
      'vehicle', nullif(concat_ws(' ', a.vehicle_color, a.vehicle_make, a.vehicle_model), ''), 'plate', a.vehicle_plate,
      'picked_up', not exists (select 1 from public.stops k where k.shop_order_id = o.id and k.kind = 'retail_store_pickup' and k.status not in ('completed', 'exception')),
      'stops_ahead', case when d.status = 'enroute' then 0 else v_ahead end, 'eta_min', v_eta, 'door', case when o.lat is not null then jsonb_build_object('lat', o.lat, 'lng', o.lng) end,
      'at', case when (d.status = 'enroute' or v_ahead = 0) and l.driver_id is not null then jsonb_build_object('lat', l.lat, 'lng', l.lng) end)
    into v
  from public.profiles p left join public.driver_applications a on a.user_id = p.id and a.status = 'approved'
  left join public.driver_locations l on l.driver_id = p.id and l.seen_at > now() - interval '90 seconds'
  where p.id = d.assigned_driver_id;
  return v;
end;
$$;
