-- Same-day orders wait until the branch is open, and the driver sees what to pick up.
-- 0142 through 0145 are held by other open pull requests.

-- Branches that could fill this order on that day, nearest the door first. Routing picks one for each retailer.
-- A branch that hasn't opened yet is left out, the same way one that's about to close is.
create or replace function public.same_day_branches(p_user uuid, p_address uuid, p_items jsonb, p_bundle boolean)
returns table (chain_id text, store_id uuid, lat double precision, lng double precision, opens time, closes time, door_lat double precision, door_lng double precision, day date)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_day date := private.oc_now()::date;
begin
  perform private.server_only();
  if p_bundle then v_day := coalesce((private.next_laundry_stop(p_user)).service_date, v_day); end if;
  return query
  select q.chain_id, q.id, q.lat, q.lng, q.opens, q.closes, q.a_lat, q.a_lng, v_day from (
    select s.chain_id, s.id, s.lat, s.lng, h.opens, h.closes, a.lat as a_lat, a.lng as a_lng,
      row_number() over (partition by s.chain_id order by private.flat_miles(a.lat, a.lng, s.lat, s.lng), s.id) as n
    from public.addresses a join public.stores s on s.status = 'live' and s.chain_id in
      (select i.chain_id from jsonb_to_recordset(p_items) x(item_id uuid) join public.chain_items i on i.id = x.item_id)
    join public.store_hours h on h.store_id = s.id and h.weekday = extract(dow from v_day)
    where a.id = p_address and a.user_id = p_user and a.lat is not null
      and not exists (select 1 from public.store_closed_days d where d.store_id = s.id and d.day = v_day)
      -- Open now, and an hour to get there before it shuts.
      and (v_day > private.oc_now()::date or (private.oc_now()::time >= h.opens and private.oc_now()::time < h.closes - interval '1 hour'))) q
  where q.n <= 4 order by q.chain_id, q.n;
end;
$$;

-- Once everything's ready and the charge went through. Rides with their laundry's driver when there is one.
-- Pickup notes keep the number and the name first, then what to collect.
create or replace function private.make_same_day_stops(p_order uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders;
  v_day date;
  v_driver uuid;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if o.state <> 'confirmed' or exists (select 1 from public.stops s where s.shop_order_id = p_order)
    or not exists (select 1 from private.shop_payments p where p.order_id = p_order and p.status = 'captured')
    or exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.state = 'confirmed' and t.ready_at is null) then
    return;
  end if;
  v_day := greatest(o.deliver_on, private.oc_now()::date);
  insert into public.stops (service_date, seq, kind, shop_order_id, store_id, customer_name, partner, address_line, lat, lng, coord_source, zip, parcel_count, notes)
  select v_day, 1, 'retail_store_pickup', p_order, s.id, t.store_name, t.store_name, s.line1 || ', ' || s.city, s.lat, s.lng, 'geocoder', s.zip, 1,
    concat_ws(E'\n', 'Pickup number ' || t.pickup_number, 'Name: ' || t.pickup_name, coalesce(s.pickup_notes, c.pickup_help),
      (select string_agg(greatest(coalesce(i.confirmed_qty, i.qty) - i.refunded_qty, 0) || ' × ' || i.name, E'\n' order by i.name)
         from public.shop_order_items i
        where i.order_id = p_order and i.store_id = t.store_id and greatest(coalesce(i.confirmed_qty, i.qty) - i.refunded_qty, 0) > 0))
  from public.shop_order_stores t join public.stores s on s.id = t.store_id join public.chains c on c.id = s.chain_id where t.order_id = p_order and t.state = 'confirmed';
  insert into public.stops (service_date, seq, kind, shop_order_id, customer_name, partner, address_line, lat, lng, coord_source, zip, parcel_count, notes)
  select v_day, 2, 'retail_dropoff', p_order, coalesce((select p.full_name from public.profiles p where p.id = o.user_id), 'Customer'), string_agg(t.store_name, ' and ' order by t.store_name),
    concat_ws(', ', nullif(concat_ws(' ', o.line1, o.line2), ''), o.city), o.lat, o.lng, 'geocoder', o.zip, count(*)::integer,
    concat_ws(E'\n', 'From ' || string_agg(t.store_name, ' and ' order by t.store_name), case o.handoff when 'doorman' then 'Leave with the doorman or front desk' when 'hand' then 'Hand it to them' else 'Leave at the door' end, 'Gate code ' || o.gate_code, o.instructions)
  from public.shop_order_stores t where t.order_id = p_order and t.state = 'confirmed';
  update public.shop_orders set delivery = 'waiting' where id = p_order;
  select s.assigned_driver_id into v_driver from public.stops s where s.order_id = o.laundry_order_id and s.service_date = v_day and s.status in ('pending', 'enroute') and s.assigned_driver_id is not null limit 1;
  if v_driver is not null then
    update public.stops s set assigned_driver_id = v_driver, seq = private.next_seq_on(v_driver, s.service_date) where s.id = (select x.id from public.stops x where x.shop_order_id = p_order and x.kind = 'retail_store_pickup' order by x.id limit 1);
  else
    perform private.tell(p.id, 'A store order needs a driver', private.shop_code(p_order) || ' is paid for and ready at the store.', '/dispatch', 'shop-driver-' || p_order || '-' || p.id) from public.profiles p where p.is_admin;
  end if;
end;
$$;

revoke all on function public.same_day_branches(uuid, uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.same_day_branches(uuid, uuid, jsonb, boolean) to service_role;
revoke all on function private.make_same_day_stops(uuid) from public, anon, authenticated;
