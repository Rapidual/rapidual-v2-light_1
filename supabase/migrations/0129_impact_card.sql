-- 0129: Home's impact card, from finished stops and measured routes only, and the rows behind it for Ops.
--
-- * Nothing here is an estimate. A trip counts once its stops are done. Miles count once that day's route was measured
--   both ways (0042), and never while WashHQ's address is a stand-in.
-- * Everyone's total shows once five households are in it, so it can't be read back to one customer.
-- * Fixes 0006: a store order bought through us (shop_orders) belongs to the customer who placed it. Its stops counted toward
--   the route and not toward them, so their share of the miles came out low.
-- Off: app_settings 'impact_card'.

insert into public.app_settings (key, value) values ('impact_card', '{"enabled": false, "testers": [], "households": 5}'::jsonb) on conflict (key) do nothing;

do $$
declare
  v_src text := pg_get_functiondef('public.impact_metrics(uuid, uuid, date, date)'::regprocedure);
begin
  if position('shop_orders' in v_src) = 0 then
    if position('coalesce(o.user_id, ro.user_id) as owner_id' in v_src) = 0 or position('left join public.retail_orders ro on ro.id = s.retail_order_id' in v_src) = 0 then raise exception 'impact_metrics is not the version this migration knows'; end if;
    v_src := replace(v_src, 'coalesce(o.user_id, ro.user_id) as owner_id', 'coalesce(o.user_id, ro.user_id, so.user_id) as owner_id');
    execute replace(v_src, 'left join public.retail_orders ro on ro.id = s.retail_order_id', E'left join public.retail_orders ro on ro.id = s.retail_order_id\n    left join public.shop_orders so on so.id = s.shop_order_id');
  end if;
end;
$$;

/* One row for each day a driver finished laundry and store stops together: the same days impact_metrics counts. */
create or replace function private.shared_trips(p_from date default null, p_to date default null, p_user uuid default null)
returns table (driver_id uuid, day date, laundry integer, stores integer, stops integer, mine integer, homes uuid[], state text, saved_m integer, combined_m integer, laundry_only_m integer, retail_only_m integer, computed_at timestamptz, error text, orders jsonb)
language sql stable security definer set search_path = public
as $$
  with done as (
    select s.assigned_driver_id as d, s.service_date as on_day, s.kind, coalesce(o.user_id, ro.user_id, so.user_id) as who, s.order_id, coalesce(s.shop_order_id, s.retail_order_id) as store_order
    from public.stops s left join public.orders o on o.id = s.order_id left join public.retail_orders ro on ro.id = s.retail_order_id left join public.shop_orders so on so.id = s.shop_order_id
    where s.status = 'completed' and s.assigned_driver_id is not null and (p_from is null or s.service_date >= p_from) and (p_to is null or s.service_date <= p_to)
  ), days as (
    select x.d, x.on_day, count(*) filter (where x.kind in ('laundry_pickup', 'laundry_return'))::integer as laundry, count(*) filter (where x.kind = 'retail_store_pickup')::integer as stores, count(*)::integer as stops,
      count(*) filter (where x.who = p_user)::integer as mine, coalesce(array_agg(distinct x.who) filter (where x.who is not null), '{}') as homes,
      coalesce(jsonb_agg(distinct case when x.order_id is not null then 'Laundry ' || upper(right(x.order_id::text, 4)) else 'Store ' || upper(right(x.store_order::text, 4)) end), '[]') as orders
    from done x group by x.d, x.on_day
    having count(*) filter (where x.kind in ('laundry_pickup', 'laundry_return')) > 0 and count(*) filter (where x.kind in ('retail_store_pickup', 'retail_dropoff')) > 0
  )
  select t.d, t.on_day, t.laundry, t.stores, t.stops, t.mine, t.homes,
    case when not public.washhq_confirmed() then 'no_address' when r.status = 'ok' then 'measured' when r.status is null then 'waiting' else r.status end,
    public.impact_day_saved_m(t.d, t.on_day), r.combined_m, r.laundry_only_m, r.retail_only_m, r.computed_at, r.error, t.orders
  from days t left join public.route_day_distances r on r.driver_id = t.d and r.service_date = t.on_day
  where p_user is null or t.mine > 0;
$$;

/* Theirs, and everyone's once enough households are in it. */
create or replace function public.impact_story()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_homes integer;
  v_need integer := greatest(5, coalesce((select (s.value ->> 'households')::integer from public.app_settings s where s.key = 'impact_card'), 5));
  v_all jsonb;
begin
  if auth.uid() is null or not private.switch_on('impact_card', auth.uid()) then return jsonb_build_object('on', false); end if;
  select count(distinct h.who) into v_homes from private.shared_trips() t cross join lateral unnest(t.homes) as h(who);
  if v_homes >= v_need then v_all := public.impact_metrics(null, null, null, null); end if;
  return jsonb_build_object('on', true, 'mine', public.impact_metrics(auth.uid(), null, null, null),
    'trips', coalesce((select jsonb_agg(jsonb_build_object('day', q.day, 'stores', q.stores, 'state', case when q.state in ('failed', 'partial') then 'unmeasured' else q.state end,
        -- Their stops' share of what the day saved. The same split as the total above.
        'miles', case when q.saved_m is not null then round(q.saved_m::numeric * q.mine / q.stops / 1609.344, 2) end) order by q.day desc)
      from (select * from private.shared_trips(null, null, auth.uid()) t order by t.day desc limit 20) q), '[]'),
    'everyone', case when v_all is not null then jsonb_build_object('trips', v_all -> 'dual_days', 'waiting', v_all -> 'dual_days_pending_distance', 'miles', v_all -> 'miles_saved', 'co2_kg', v_all -> 'co2_kg', 'since', (select min(t.day) from private.shared_trips() t)) end,
    'needs', v_need);
end;
$$;
/* Every row behind it. The totals come from the same function customers read, and 'adds_up' checks the rows against them. */
create or replace function public.impact_proof(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_total jsonb;
  v_meters bigint;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Choose up to a year.' using errcode = '22023', hint = 'said'; end if;
  v_total := public.impact_metrics(null, null, p_from, p_to);
  select sum(t.saved_m) into v_meters from private.shared_trips(p_from, p_to) t;
  return jsonb_build_object('on', coalesce((select (s.value ->> 'enabled')::boolean from public.app_settings s where s.key = 'impact_card'), false), 'total', v_total,
    'washhq', (select d.address_line from public.depots d where d.id = 'washhq'),
    'adds_up', (select count(*) = (v_total ->> 'dual_days')::integer and count(*) filter (where t.saved_m is not null) = (v_total ->> 'dual_days')::integer - (v_total ->> 'dual_days_pending_distance')::integer from private.shared_trips(p_from, p_to) t)
      and coalesce(round(v_meters / 1609.344, 2), 0) = coalesce((v_total ->> 'miles_saved')::numeric, 0),
    'homes', (select count(distinct h.who) from private.shared_trips() t cross join lateral unnest(t.homes) as h(who)), 'needs', greatest(5, coalesce((select (s.value ->> 'households')::integer from public.app_settings s where s.key = 'impact_card'), 5)),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('day', t.day, 'driver', coalesce(p.full_name, 'Former driver'), 'laundry', t.laundry, 'stores', t.stores, 'stops', t.stops, 'state', t.state, 'orders', t.orders, 'error', t.error, 'measured_at', t.computed_at,
        'combined_miles', round(t.combined_m / 1609.344, 2), 'laundry_miles', round(t.laundry_only_m / 1609.344, 2), 'store_miles', round(t.retail_only_m / 1609.344, 2), 'saved_miles', round(t.saved_m / 1609.344, 2)) order by t.day desc, p.full_name)
      from private.shared_trips(p_from, p_to) t left join public.profiles p on p.id = t.driver_id), '[]'));
end;
$$;

revoke all on function private.shared_trips(date, date, uuid) from public, anon, authenticated;
revoke all on function public.impact_story(), public.impact_proof(date, date) from public, anon, authenticated;
grant execute on function public.impact_story(), public.impact_proof(date, date) to authenticated;
