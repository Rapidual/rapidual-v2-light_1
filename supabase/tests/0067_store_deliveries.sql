-- pgTAP for migration 0067. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.st(p int) returns uuid language sql immutable as $$ select ('b6700000-0000-4000-8000-00000000000' || p)::uuid $$;
insert into public.partners (id, name, contact_name, phone, status) values (public.t_user(2), 'Test Partner', 'Tess', '9495550100', 'approved');
insert into public.partner_members (partner_id, user_id) values (public.t_user(2), public.t_user(2));
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values
  (public.st(1), public.t_user(2), 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live'),
  (public.st(2), public.t_user(2), 'Test Party', 'party', '2 Test Way', 'Costa Mesa', '92627', 33.640, -117.920, 'live');
-- Two stores confirmed, the third had nothing.
create function public.t_shop(p int) returns uuid language plpgsql as $$
declare v uuid := ('d670000' || p || '-0000-4000-8000-000000000001')::uuid;
begin
  insert into public.shop_orders (id, user_id, client_request_id, line1, line2, city, zip, lat, lng, instructions, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, closed_at, final_items_cents, final_tax_cents)
  values (v, public.t_user(1), gen_random_uuid(), '1 Demand St', '#12', 'Newport Beach', '92660', 33.62, -117.87, 'Side gate', 3000, 599, 775, 233, 'confirmed', now(), now(), 3000, 233);
  insert into public.shop_order_stores (order_id, store_id, store_name, state) values (v, public.st(1), 'Test Gifts', 'confirmed'), (v, public.st(2), 'Test Party', 'confirmed');
  insert into public.shop_order_items (order_id, store_id, name, price_cents, qty, confirmed_qty) values (v, public.st(1), 'Mug', 2000, 1, 1), (v, public.st(2), 'Balloons', 1000, 1, 1);
  insert into private.shop_payments (order_id, status, held_cents, stripe_payment_intent_id) values (v, 'held', 3832, 'pi_67_' || p);
  return v;
end $$;
create temporary table o as select public.t_shop(1) as id;
grant select on o to authenticated;
select is((select count(*)::int from public.stops where shop_order_id is not null), 0, 'no stops until it''s paid');
update private.shop_payments set status = 'captured', captured_cents = 3832;
select is((select string_agg(kind::text, ',' order by kind) from public.stops where shop_order_id = (select id from o)), 'retail_store_pickup,retail_store_pickup,retail_dropoff', 'then a stop at each store and one at the door');
select is((select address_line || '|' || parcel_count || '|' || notes from public.stops where shop_order_id = (select id from o) and kind = 'retail_dropoff'), E'1 Demand St #12, Newport Beach|2|2 bags. Each says D67000\nSide gate', 'the driver knows how many bags, their code, and the customer''s note');
select is((select count(*)::int from public.notifications where url = '/dispatch' and user_id = public.t_user(3)), 1, 'the admin is told');
select private.make_shop_stops((select id from o));
select is((select count(*)::int from public.stops where shop_order_id = (select id from o)), 3, 'never twice');
select throws_ok($$ insert into public.stops (service_date, seq, kind, address_line) values (current_date, 1, 'retail_dropoff', 'x') $$, '23514', null, 'a store stop still belongs to exactly one order');

-- Who fits
create function public.t_shift(n int, p_lat float8, p_lng float8) returns void language sql as $$
  insert into public.driver_shifts (driver_id) values (public.t_user(n));
  insert into public.driver_locations (driver_id, spot, lat, lng) select public.t_user(n), extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography, p_lat, p_lng where p_lat is not null $$;
select is((select count(*)::int from private.rank_shop_drivers((select id from o))), 0, 'nobody is working');
select public.t_shift(4, 33.75, -117.80), public.t_shift(5, 33.641, -117.921), public.t_shift(6, null, null);
select is((select array_agg(driver_id order by ord) from private.rank_shop_drivers((select id from o)) with ordinality r(driver_id, online, stops_left, added_minutes, ord)), array[public.t_user(5), public.t_user(4), public.t_user(6)], 'nearest first, and one we can''t see last');
select is((select added_minutes from private.rank_shop_drivers((select id from o)) where driver_id = public.t_user(5)), 25, '4.5 miles at 22 an hour, and 4 minutes at each of 3 places');
-- Driver 4 is far away but already coming to a house next door, past the stores.
create temporary table far as select added_minutes as m from private.rank_shop_drivers((select id from o)) where driver_id = public.t_user(4);
select public.t_scheduled('e6700000-0000-4000-8000-000000000001');
update public.stops set assigned_driver_id = public.t_user(4), service_date = (now() at time zone 'America/Los_Angeles')::date, lat = 33.621, lng = -117.871 where order_id = 'e6700000-0000-4000-8000-000000000001' and kind = 'laundry_pickup';
select ok((select added_minutes < (select m from far) from private.rank_shop_drivers((select id from o)) where driver_id = public.t_user(4)), 'a driver already headed that way adds less');
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select * from public.suggest_drivers((select id from o)) $$, '42501', null, 'only an admin asks');
reset role;

-- Assigned together
select public.t_as(3);
set local role authenticated;
select is((select count(*)::int from public.suggest_drivers((select id from o))), 3, 'an admin can');
update public.stops set assigned_driver_id = public.t_user(5), seq = 1 where shop_order_id = (select id from o) and kind = 'retail_dropoff';
reset role;
select is((select count(*)::int from public.stops where shop_order_id = (select id from o) and assigned_driver_id = public.t_user(5)), 3, 'assign one stop, and the whole order rides together');
select is((select kind::text from public.stops where shop_order_id = (select id from o) order by seq desc limit 1), 'retail_dropoff', 'with the door last');
set local role authenticated;
update public.stops set assigned_driver_id = public.t_user(6), seq = 1 where id = (select id from public.stops where shop_order_id = (select id from o) and kind = 'retail_store_pickup' limit 1);
reset role;
select is((select count(*)::int from public.stops where shop_order_id = (select id from o) and assigned_driver_id = public.t_user(6)), 3, 'changing the driver moves all of it');

-- The driver
select public.t_as(6);
set local role authenticated;
select is((select count(*)::int from public.stops), 3, 'the driver sees the stops');
select throws_ok($$ update public.stops set status = 'completed' where kind = 'retail_dropoff' $$, 'P0001', 'Pick up from the stores first', 'the door comes after the stores');
update public.stops set status = 'completed' where store_id = public.st(1);
reset role;
select is((select delivery from public.shop_orders), 'waiting', 'one store down');
select public.t_as(2);
select is((select count(picked_up_at)::int from public.store_orders(public.st(1))), 1, 'that store sees it was picked up');
select is((select count(picked_up_at)::int from public.store_orders(public.st(2))), 0, 'the other one doesn''t');
select public.t_as(6);
set local role authenticated;
update public.stops set status = 'completed' where store_id = public.st(2);
reset role;
select is((select delivery from public.shop_orders), 'on_the_way', 'both');
select isnt(public.account_deletion_block_reason(public.t_user(1)), null, 'they can''t leave while it''s coming') from (select public.t_server()) x;

-- Nobody could take it at the door
select public.t_as(6);
set local role authenticated;
update public.stops set status = 'exception', exception = 'no_show' where kind = 'retail_dropoff';
select throws_ok($$ select public.resolve_shop_delivery((select id from o), true) $$, '42501', null, 'a driver can''t settle it');
reset role;
select is((select delivery from public.shop_orders), 'problem', 'someone has to look');
select is((select count(*)::int from public.notifications where user_id = public.t_user(3) and title = 'A store order has a problem'), 1, 'and is told');
select public.t_as(3);
select public.resolve_shop_delivery((select id from o), true);
select is((select delivery || ' ' || (select status || coalesce(assigned_driver_id::text, ' nobody') from public.stops where shop_order_id = (select id from o) and kind = 'retail_dropoff') from public.shop_orders), 'on_the_way pending nobody', 'trying again needs a driver');
select is(auth.uid(), public.t_user(3), 'and the admin is still the admin');
select throws_ok($$ select public.resolve_shop_delivery((select id from o), true) $$, 'P0001', null, 'only a problem can be settled');
update public.stops set assigned_driver_id = public.t_user(5), seq = 50 where shop_order_id = (select id from o) and kind = 'retail_dropoff';
select public.t_as(5);
set local role authenticated;
update public.stops set status = 'completed' where kind = 'retail_dropoff';
reset role;
select ok((select delivery = 'delivered' and delivered_at is not null from public.shop_orders), 'delivered');
select is((select string_agg(title, ',' order by title) from public.notifications where user_id = public.t_user(1) and url like '/shop/order/%'), 'Your order is here,Your order is on its way', 'the customer heard both, once each');

-- On its own
select public.t_server();
update public.app_settings set value = value || '{"auto_assign": true}' where key = 'shop';
create temporary table o2 as select public.t_shop(2) as id;
update private.shop_payments set status = 'captured', captured_cents = 3832 where status = 'held';
select is((select array_agg(distinct assigned_driver_id) from public.stops where shop_order_id = (select id from o2)), array[public.t_user(5)], 'auto-assign gives it all to the best fit');
update public.app_settings set value = value || '{"auto_assign_minutes": 1}' where key = 'shop';
create temporary table o3 as select public.t_shop(3) as id;
update private.shop_payments set status = 'captured', captured_cents = 3832 where status = 'held';
select is((select count(assigned_driver_id)::int from public.stops where shop_order_id = (select id from o3)), 0, 'and to nobody when everyone is too far');

-- When it can be ordered
update public.app_settings set value = 'true' where key = 'marketplace_open';
update public.app_settings set value = value || '{"enabled": true, "tax_bps": {"92660": 775}}' where key = 'shop';
insert into public.products (id, store_id, external_id, name, price_cents, status) values (public.st(9), public.st(1), '9', 'Mug', 3000, 'live');
insert into public.store_hours select public.st(1), d, '00:00', '24:00' from generate_series(0, 6) d;
create function public.t_problem() returns text language sql as $$ select private.price_shop_order(public.t_user(1), public.t_address(), jsonb_build_array(jsonb_build_object('product_id', public.st(9), 'qty', 1))) ->> 'problem' $$;
update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key = 'pickup_windows';
update public.app_settings set value = value || '{"order_from": "00:00", "order_until": "24:00"}' where key = 'shop';
select ok(public.t_problem() is null or public.t_problem() = 'store_closed', 'open');
update public.app_settings set value = value || '{"order_until": "00:00"}' where key = 'shop';
select is(public.t_problem(), 'hours', 'too late for today');
update public.app_settings set value = value || '{"days": []}' where key in ('pickup_windows', 'shop');
select is(public.t_problem(), 'closed', 'a day nobody drives');

-- Someone leaves
update public.shop_orders set delivery = 'closed';
select public.t_server();
update public.shop_orders set user_id = null;
select is((select count(*)::int from public.stops where shop_order_id is not null and kind = 'retail_dropoff' and (address_line <> 'Removed' or lat is not null or notes is not null)), 0, 'their address is gone from the stops too');

-- 0119 changed two of its functions.
\ir 0119_rollback_body.sqlinc
savepoint out_there;
update public.shop_orders set delivery = 'waiting' where id = (select id from o3);
\set ON_ERROR_STOP off
\ir 0067_rollback_body.sqlinc
\set ON_ERROR_STOP on
rollback to savepoint out_there;
select has_column('public', 'stops', 'shop_order_id', 'rollback refuses while one is out');
-- 0104 lets a customer read their own store-order stop. That policy has to go before the column can.
drop policy if exists "customer reads own shop stops" on public.stops;
\ir 0067_rollback_body.sqlinc
select hasnt_column('public', 'stops', 'shop_order_id', 'and works when none is');
select isnt(public.t_problem(), 'hours', 'ordering is as it was');
\ir 0067_apply_body.sqlinc
select has_column('public', 'stops', 'shop_order_id', 'and it applies again');
select * from finish();
rollback;
