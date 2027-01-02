-- pgTAP for migration 0123. Local database only, with made-up orders and routes.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.x() returns jsonb language sql as $$ select public.same_day_export('2027-03-01', '2027-03-31') $$;

select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.x() $$, '42501', null, 'a customer can''t have it');
reset role;
select public.t_as(4);
set local role authenticated;
select throws_ok($$ select public.x() $$, '42501', null, 'or a driver');
reset role;
select is(has_function_privilege('anon', 'public.same_day_export(date, date)', 'execute'), false, 'or someone signed out');

select public.t_server();
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values ('c1230000-0000-4000-8000-000000000001', 'target', 'Target Test', 'other', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.87, 'live', now());
-- 1 delivered. 2 bought and still on its way. 3 canceled. 4 delivered in April. 5 delivered, with the other kind of money.
insert into public.shop_orders (id, user_id, client_request_id, line1, zip, items_cents, delivery_cents, tax_bps, tax_cents, final_items_cents, final_tax_cents, buffer_cents, kind, state, delivery, delivered_at, deliver_on, placed_at, closed_at, rating, instructions)
select ('d1230000-0000-4000-8000-00000000000' || n)::uuid, public.t_user(1), gen_random_uuid(), '1 Secret St', '92660', 2000, 599, 775, 155, 1900, 147, 500, 'same_day', case n when 3 then 'canceled' else 'confirmed' end, case when n in (1, 4, 5) then 'delivered' when n = 2 then 'on_the_way' end,
  case when n in (1, 4, 5) then timestamptz '2027-03-03 14:00-08' end, case n when 4 then date '2027-04-02' else date '2027-03-03' end, timestamptz '2027-03-03 10:00-08', timestamptz '2027-03-03 10:30-08', case n when 1 then 5 end, 'Gate 99' from generate_series(1, 5) n;
insert into private.shop_payments (order_id, status, held_cents, captured_cents, live_money) select id, case when state = 'canceled' then 'released' else 'captured' end, 3254, case when state <> 'canceled' then 2646 else 0 end, right(id::text, 1) = '5' from public.shop_orders where id::text like 'd123%' and right(id::text, 1) <> '5';
insert into public.shop_order_stores (order_id, store_id, store_name, state, commission_bps) select id, 'c1230000-0000-4000-8000-000000000001', 'Target', 'confirmed', 0 from public.shop_orders where id::text like 'd123%';
insert into public.shop_order_items (order_id, store_id, name, price_cents, qty, confirmed_qty, line_cents) select 'd1230000-0000-4000-8000-000000000001', 'c1230000-0000-4000-8000-000000000001', n, 1000, 1, q, q * 1900 from (values ('Mug', 1), ('Bowl', 0)) v(n, q);
insert into public.route_sustainability (driver_key, driver_id, service_date, depot_placeholder, matrix_source, combined_m, laundry_only_m, retail_only_m, saved_m, combined_miles, laundry_only_miles, retail_only_miles, miles_saved, co2_kg) values
  ('a', public.t_user(4), '2027-03-03', false, 'mapbox', 32187, 28968, 16093, 12874, 20, 18, 10, 8, 8), ('b', public.t_user(5), '2027-03-03', true, 'mapbox', 1609, 1609, 0, 0, 1, 1, 0, 0, 1), ('c', public.t_user(6), '2027-03-03', false, 'fallback', 1609, 1609, 0, 0, 1, 1, 0, 0, 1);
insert into public.stops (service_date, seq, kind, status, assigned_driver_id, shop_order_id, store_id, customer_name, address_line, completed_at) select '2027-03-03', n, 'retail_store_pickup', 'completed', public.t_user(4), ('d1230000-0000-4000-8000-00000000000' || n)::uuid, 'c1230000-0000-4000-8000-000000000001', 'x', 'x', now() from generate_series(1, 2) n;

select public.t_as(3);
set local role authenticated;
select is(jsonb_array_length(public.x() -> 'orders'), 1, 'one line: delivered, charged, and in the range');
select is((public.x() -> 'orders' -> 0) - 'order', '{"money":"test","date":"2027-03-03","stores":"Target","zip":"92660","with_laundry":false,"items":2,"items_out":1,"swaps":0,"items_cents":1900,"tax_cents":147,"delivery_cents":599,"charged_cents":2646,"refunded_cents":0,"held_cents":3254,"minutes_to_buy":30,"minutes_order_to_door":240,"stars":5}'::jsonb, 'with what really happened, and it says the money was test money');
select is(public.x() -> 'routes', '[{"date":"2027-03-03","route":1,"miles":20.00,"miles_apart":28.00,"miles_saved":8.00,"store_miles_added":2.00,"stops":2,"store_stops":2,"miles_per_store_stop":1.00,"stops_per_mile":0.10,"empty_miles":null,"co2_kg":8}]'::jsonb, 'one route: not the one from the placeholder address, and not the one Mapbox didn''t measure');
select doesnt_match(public.x()::text, '(Secret|Gate 99|Person 1|a5500000)', 'nobody''s name, address, or id is in it');
reset role;
insert into private.shop_payments (order_id, status, held_cents, captured_cents, live_money) values ('d1230000-0000-4000-8000-000000000005', 'captured', 3254, 2646, true);
set local role authenticated;
select is((select string_agg(o ->> 'money', ' ') from jsonb_array_elements(public.x() -> 'orders') o), 'real', 'once there''s a real one, test orders are gone from the file');
select throws_ok($$ select public.same_day_export('2025-01-01', '2027-01-01') $$, '22023', null, 'a year at most');
reset role;

\ir 0147_rollback_body.sqlinc
\ir 0146_rollback_body.sqlinc
\ir 0137_rollback_body.sqlinc
\ir 0136_rollback_body.sqlinc
\ir 0135_rollback_body.sqlinc
\ir 0134_rollback_body.sqlinc
\ir 0133_rollback_body.sqlinc
\ir 0132_rollback_body.sqlinc
\ir 0131_rollback_body.sqlinc
\ir 0130_rollback_body.sqlinc
\ir 0129_rollback_body.sqlinc
\ir 0128_rollback_body.sqlinc
\ir 0127_rollback_body.sqlinc
\ir 0126_rollback_body.sqlinc
\ir 0125_rollback_body.sqlinc
\ir 0124_rollback_body.sqlinc
\ir 0123_rollback_body.sqlinc
select hasnt_function('public', 'same_day_export', 'the rollback takes it out');
\ir 0123_apply_body.sqlinc
\ir 0123_apply_body.sqlinc
select has_function('public', 'same_day_export', 'and it goes back on');
select * from finish();
rollback;
