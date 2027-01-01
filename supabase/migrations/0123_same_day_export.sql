-- 0123: the numbers behind the Same-Day Stores panel, a line for each finished order and each measured route,
-- for a spreadsheet. Admins only. Adds one function and changes nothing else.
--
-- Only orders that were delivered and charged, and only routes Mapbox measured from WashHQ's real address.
-- Nothing here is simulated, estimated, or filled in: what wasn't measured is null. No names, addresses, or phones.

create or replace function public.same_day_export(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  -- The same one or the other the panel counts. Real and test money are never in one file.
  v_numbers jsonb := public.same_day_numbers(p_from, p_to);
  v_live boolean := (v_numbers ->> 'real_money')::boolean;
  v_orders jsonb;
  v_routes jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'order', private.shop_code(o.id), 'money', case when v_live then 'real' else 'test' end, 'date', o.deliver_on, 'stores', t.names, 'zip', o.zip, 'with_laundry', o.laundry_order_id is not null,
      'items', i.asked, 'items_out', i.missing, 'swaps', i.swapped, 'items_cents', o.final_items_cents, 'tax_cents', o.final_tax_cents, 'delivery_cents', o.delivery_cents, 'charged_cents', p.captured_cents, 'refunded_cents', o.amount_refunded,
      'held_cents', p.held_cents, 'minutes_to_buy', round(extract(epoch from o.closed_at - o.placed_at) / 60), 'minutes_order_to_door', round(extract(epoch from o.delivered_at - o.placed_at) / 60), 'stars', o.rating) order by o.deliver_on, o.placed_at, o.id), '[]')
  into v_orders
  from public.shop_orders o
  join private.shop_payments p on p.order_id = o.id and p.live_money = v_live and p.status = 'captured'
  cross join lateral (select string_agg(x.store_name, ' + ' order by x.store_name) as names from public.shop_order_stores x where x.order_id = o.id and x.state = 'confirmed') t
  cross join lateral (select count(*) filter (where x.replaces is null) as asked, count(*) filter (where x.replaces is null and x.confirmed_qty = 0) as missing, count(*) filter (where x.replaces is not null and x.confirmed_qty > 0) as swapped from public.shop_order_items x where x.order_id = o.id) i
  where o.kind = 'same_day' and o.delivery = 'delivered' and o.deliver_on between p_from and p_to;

  select coalesce(jsonb_agg(jsonb_build_object(
      'date', r.service_date, 'route', r.n, 'miles', round(r.combined_m / 1609.344, 2), 'miles_apart', round((r.laundry_only_m + r.retail_only_m) / 1609.344, 2), 'miles_saved', round(r.saved_m / 1609.344, 2), 'store_miles_added', round((r.combined_m - r.laundry_only_m) / 1609.344, 2),
      'stops', s.done, 'store_stops', s.stores, 'miles_per_store_stop', case when s.stores > 0 then round((r.combined_m - r.laundry_only_m) / 1609.344 / s.stores, 2) end, 'stops_per_mile', case when r.combined_m > 0 then round(s.done / (r.combined_m / 1609.344), 2) end,
      'empty_miles', l.empty, 'co2_kg', r.co2_kg) order by r.service_date, r.n), '[]')
  into v_routes
  from (select x.*, row_number() over (partition by x.service_date order by x.driver_key) as n from public.route_sustainability x where x.matrix_source = 'mapbox' and not x.depot_placeholder and x.service_date between p_from and p_to) r
  cross join lateral (select count(*) as done, count(*) filter (where s.kind = 'retail_store_pickup') as stores from public.stops s where s.assigned_driver_id = r.driver_id and s.service_date = r.service_date and s.status = 'completed') s
  left join lateral (select round(sum(g.meters) filter (where g.is_empty_leg) / 1609.344, 2) as empty from public.route_day_legs g where g.driver_id = r.driver_id and g.service_date = r.service_date and g.route_kind = 'combined') l on true;

  return jsonb_build_object('from', p_from, 'to', p_to, 'made_at', now(), 'money', case when v_live then 'real' else 'test' end, 'orders', v_orders, 'routes', v_routes, 'totals', v_numbers);
end;
$$;
revoke all on function public.same_day_export(date, date) from public, anon, authenticated;
grant execute on function public.same_day_export(date, date) to authenticated;
