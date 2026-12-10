-- Rollback for supabase/migrations/0012_driver_tips.sql.
-- Not applied by supabase db reset. Run by hand to reverse that migration.
--
-- Restores the payment lock and the stop-provision functions from migrations
-- 0004 and 0005, then drops the charged-tip view, the RPC, and tip_charged_at.

begin;

create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
begin
  -- End-user JWTs cannot write payment columns. service_role (edge functions)
  -- and direct SQL (no JWT) can. auth.role() is null outside an API request.
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.paid := false;
    new.amount_cents := null;
    new.stripe_payment_intent_id := null;
    new.stripe_payment_method_id := null;
    new.stripe_tip_payment_intent_id := null;
    new.pending_tip_cents := 0;
    new.tip_cents := 0;
    new.payment_status := 'unpaid';
    new.counted_at := null;
    return new;
  end if;

  new.paid := old.paid;
  new.amount_cents := old.amount_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.stripe_payment_method_id := old.stripe_payment_method_id;
  new.stripe_tip_payment_intent_id := old.stripe_tip_payment_intent_id;
  new.pending_tip_cents := old.pending_tip_cents;
  new.tip_cents := old.tip_cents;
  new.payment_status := old.payment_status;
  new.counted_at := old.counted_at;
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

create or replace function public.create_laundry_custody(p_order uuid) returns void
language plpgsql
security definer
set search_path = public as $$
declare
  v_order orders;
  v_line text;
  v_lat double precision;
  v_lng double precision;
  v_name text;
  v_date date;
  v_return date;
  v_count int;
  v_custody bag_custody;
  v_pickup stop_status;
  v_return_status stop_status;
  i int;
begin
  select * into v_order from orders where id = p_order;
  if v_order.id is null then
    return;
  end if;
  if exists (select 1 from bags b where b.order_id = p_order) then
    return;
  end if;

  v_count := greatest(1, least(40, coalesce(v_order.estimated_bag_count, v_order.bag_count, 1)));
  v_custody := public.custody_for_stage(v_order.stage);

  for i in 1..v_count loop
    insert into bags (order_id, tag_id, seq, custody)
    values (p_order, public.bag_tag_id(p_order, i), i, v_custody);
  end loop;

  if exists (select 1 from stops s where s.order_id = p_order) then
    return;
  end if;

  select a.line1, a.lat, a.lng into v_line, v_lat, v_lng
  from addresses a where a.id = v_order.address_id;

  select coalesce(p.full_name, 'Customer') into v_name
  from profiles p where p.id = v_order.user_id;
  v_name := coalesce(v_name, 'Customer');
  v_line := coalesce(v_line, 'Pickup address');
  v_lat := coalesce(v_lat, 33.73);
  v_lng := coalesce(v_lng, -117.87);
  v_date := (v_order.scheduled_for at time zone 'America/Los_Angeles')::date;
  v_return := case when v_order.rush then v_date else v_date + 1 end;

  v_pickup := case v_order.stage
    when 'driver_enroute_pickup' then 'enroute'::stop_status
    when 'scheduled' then 'pending'::stop_status
    else 'completed'::stop_status
  end;
  v_return_status := case v_order.stage
    when 'driver_enroute_delivery' then 'enroute'::stop_status
    when 'delivered' then 'completed'::stop_status
    else 'pending'::stop_status
  end;

  insert into stops (
    service_date, seq, kind, status, order_id, customer_name, address_line, lat, lng,
    expected_bag_count, route_id, completed_at
  ) values (
    v_date, 1, 'laundry_pickup', v_pickup, p_order, v_name, v_line, v_lat, v_lng,
    v_count, v_order.route_id,
    case when v_pickup = 'completed' then now() else null end
  ), (
    v_return, 1, 'laundry_return', v_return_status, p_order, v_name, v_line, v_lat, v_lng,
    v_count, v_order.route_id,
    case when v_return_status = 'completed' then now() else null end
  );
end;
$$;

create or replace function public.create_retail_stops(p_retail uuid) returns void
language plpgsql
security definer
set search_path = public as $$
declare
  v_order retail_orders;
  v_date date;
  v_cust text;
  v_addr text;
  v_alat double precision;
  v_alng double precision;
  v_total int;
  rec record;
begin
  select * into v_order from retail_orders where id = p_retail;
  if v_order.id is null or v_order.status <> 'paid' then
    return;
  end if;
  if exists (select 1 from stops s where s.retail_order_id = p_retail) then
    return;
  end if;

  v_date := (coalesce(v_order.created_at, now()) at time zone 'America/Los_Angeles')::date;
  select coalesce(sum(qty), 1) into v_total from retail_order_items where retail_order_id = p_retail;

  select a.line1, a.lat, a.lng, coalesce(p.full_name, 'Customer')
    into v_addr, v_alat, v_alng, v_cust
  from profiles p
  left join lateral (
    select line1, lat, lng from addresses where user_id = p.id order by created_at asc limit 1
  ) a on true
  where p.id = v_order.user_id;

  for rec in
    select i.retailer_id, sum(i.qty)::int as qty
    from retail_order_items i
    where i.retail_order_id = p_retail
    group by i.retailer_id
  loop
    insert into stops (
      service_date, seq, kind, status, retail_order_id, retailer_id, customer_name,
      address_line, lat, lng, parcel_count, partner, route_id
    )
    select
      v_date,
      1,
      'retail_store_pickup',
      'pending',
      p_retail,
      rec.retailer_id,
      coalesce(l.name, initcap(replace(rec.retailer_id, '_', ' '))),
      coalesce(l.line1 || ', ' || l.city, 'Retail store'),
      coalesce(l.lat, 33.73),
      coalesce(l.lng, -117.87),
      rec.qty,
      coalesce(l.name, rec.retailer_id),
      v_order.route_id
    from (select 1) filler
    left join retailer_locations l on l.retailer_id = rec.retailer_id;
  end loop;

  insert into stops (
    service_date, seq, kind, status, retail_order_id, customer_name,
    address_line, lat, lng, parcel_count, partner, route_id
  ) values (
    v_date,
    2,
    'retail_dropoff',
    'pending',
    p_retail,
    coalesce(v_cust, 'Customer'),
    coalesce(v_addr, 'Delivery address'),
    coalesce(v_alat, 33.73),
    coalesce(v_alng, -117.87),
    greatest(coalesce(v_total, 1), 1),
    'Retail',
    v_order.route_id
  );
end;
$$;

drop view if exists public.driver_charged_tips;
drop function if exists public.driver_earnings(date, date);
drop function if exists public.driver_attributed_tips(date, date);
drop function if exists public.driver_tip_earnings();
drop function if exists public.earnings_week_start(date);
drop function if exists public.tip_attribution();
alter table public.orders drop column if exists tip_charged_at;

commit;
