-- pgTAP for migration 0129. Local database only. Every route and distance here is made up for the test.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.sw(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'impact_card' $$;
create function public.story() returns jsonb language sql as $$ select public.impact_story() $$;

select is((select value ->> 'enabled' from public.app_settings where key = 'impact_card'), 'false', 'it ships off');
select public.t_as(1); set local role authenticated;
select is(public.story(), '{"on": false}'::jsonb, 'and says nothing');
select throws_ok($$ select public.impact_proof('2026-06-01', '2026-06-30') $$, '42501', null, 'the rows are for Ops');
reset role;
select public.sw('{"enabled": true}');

-- ── Nothing has happened yet ──
select public.t_as(1); set local role authenticated;
select is((public.story() #>> '{mine,dual_days}') || ' ' || (public.story() -> 'trips')::text || ' ' || (public.story() ->> 'everyone' is null), '0 [] true', 'a new customer has no trips, and no total is made up for them');
reset role;

-- ── One driver, one day: two laundry stops, a store, and its door ──
select public.t_server();
set local session_replication_role = replica;
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for, counted_at) values ('b1290000-0000-4000-8000-000000000001', public.t_user(1), public.t_address(), 'delivered', 2, '2026-06-01 16:00Z', '2026-06-01 20:00Z'), ('b1290000-0000-4000-8000-000000000002', public.t_user(2), public.t_address(), 'delivered', 1, '2026-06-01 16:00Z', '2026-06-01 20:00Z');
insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, kind) values ('d1290000-0000-4000-8000-000000000001', public.t_user(1), gen_random_uuid(), '92660', 2000, 399, 775, 155, 'same_day');
insert into public.stops (service_date, seq, kind, status, assigned_driver_id, order_id, shop_order_id, address_line, completed_at) values
  ('2026-06-01', 1, 'laundry_pickup', 'completed', public.t_user(4), 'b1290000-0000-4000-8000-000000000001', null, 'a', '2026-06-01 17:00Z'),
  ('2026-06-01', 2, 'laundry_pickup', 'completed', public.t_user(4), 'b1290000-0000-4000-8000-000000000002', null, 'b', '2026-06-01 17:10Z'),
  ('2026-06-01', 3, 'retail_store_pickup', 'completed', public.t_user(4), null, 'd1290000-0000-4000-8000-000000000001', 'c', '2026-06-01 17:20Z'),
  ('2026-06-01', 4, 'retail_dropoff', 'completed', public.t_user(4), null, 'd1290000-0000-4000-8000-000000000001', 'a', '2026-06-01 17:30Z'),
  -- Laundry by itself, and a store order that never got there. Neither is a shared trip.
  ('2026-06-02', 1, 'laundry_return', 'completed', public.t_user(4), 'b1290000-0000-4000-8000-000000000001', null, 'a', '2026-06-02 17:00Z'),
  ('2026-06-02', 2, 'retail_store_pickup', 'pending', public.t_user(4), null, 'd1290000-0000-4000-8000-000000000001', 'c', null);
set local session_replication_role = origin;
insert into public.route_day_distances (driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total) values (public.t_user(4), '2026-06-01', 16093, 14484, 9656, 4, 4);
select public.t_as(1); set local role authenticated;
select is((public.story() #>> '{mine,dual_days}') || ' ' || coalesce(public.story() #>> '{mine,miles_saved}', 'none') || ' ' || (public.story() #>> '{trips,0,state}'), '1 none no_address', 'a finished trip counts, and its miles don''t until WashHQ has a real address');
reset role;
update public.depots set is_placeholder = false where id = 'washhq';
select public.t_as(1); set local role authenticated;
-- 14,484 + 9,656 - 16,093 = 8,047 m, five miles. Three of the four stops are theirs, the store order's too.
select is(public.story() #>> '{mine,miles_saved}', '3.75', 'their share counts the store order they placed');
select is(public.story() #>> '{trips,0,miles}', '3.75', 'and the trip says the same');
select is(public.story() #>> '{mine,co2_kg}', '1.50', 'CO₂ is those miles times the EPA''s 400 grams');
select is(public.story() -> 'everyone', 'null'::jsonb, 'two households is too few to show everyone''s');
select is(jsonb_array_length(public.story() -> 'trips'), 1, 'laundry alone isn''t a shared trip');
select public.t_as(2);
select is(public.story() #>> '{mine,miles_saved}', '1.25', 'the neighbor''s share is the rest');
select public.t_as(5);
select is((public.story() #>> '{mine,dual_days}') || ' ' || (public.story() #>> '{mine,miles_saved}'), '0 0', 'someone who wasn''t on it has none');
reset role;

-- ── A day that couldn't be measured, and enough households ──
select public.t_server();
set local session_replication_role = replica;
insert into public.orders (id, user_id, stage, bag_count, scheduled_for, counted_at) select ('b1290000-0000-4000-8000-00000000001' || n)::uuid, public.t_user(n), 'delivered', 1, '2026-06-03 16:00Z', '2026-06-03 20:00Z' from unnest(array[5, 6, 7]) n;
insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, kind) values ('d1290000-0000-4000-8000-000000000002', public.t_user(5), gen_random_uuid(), '92660', 2000, 399, 775, 155, 'same_day');
insert into public.stops (service_date, seq, kind, status, assigned_driver_id, order_id, shop_order_id, address_line, completed_at) select '2026-06-03', n, 'laundry_pickup', 'completed', public.t_user(4), ('b1290000-0000-4000-8000-00000000001' || n)::uuid, null, 'x', '2026-06-03 17:00Z' from unnest(array[5, 6, 7]) n;
insert into public.stops (service_date, seq, kind, status, assigned_driver_id, order_id, shop_order_id, address_line, completed_at) values ('2026-06-03', 9, 'retail_store_pickup', 'completed', public.t_user(4), null, 'd1290000-0000-4000-8000-000000000002', 'c', '2026-06-03 17:30Z');
set local session_replication_role = origin;
insert into public.route_day_distances (driver_id, service_date, stops_with_coords, stops_total, status, error) values (public.t_user(4), '2026-06-03', 0, 4, 'failed', 'no_route');
select public.t_as(6); set local role authenticated;
select is(public.story() -> 'everyone', '{"miles": 5.00, "trips": 2, "since": "2026-06-01", "co2_kg": 2.00, "waiting": 1}'::jsonb, 'five households: everyone''s trips, and only the measured miles');
select is((public.story() #>> '{trips,0,state}') || ' ' || coalesce(public.story() #>> '{trips,0,miles}', 'none'), 'unmeasured none', 'a trip we couldn''t measure says so. It isn''t zero');
reset role; select public.sw('{"households": 1}');
select public.t_as(6); set local role authenticated;
select is(public.story() ->> 'needs', '5', 'a setting can ask for more households, never fewer than five');
reset role;

-- ── What Ops checks it against ──
select public.t_as(3); set local role authenticated;
create temporary table proof as select public.impact_proof('2026-06-01', '2026-06-30') as p;
select is((select p ->> 'adds_up' from proof), 'true', 'the rows add up to what customers see');
select is((select jsonb_array_length(p -> 'rows') from proof), 2, 'one row for each trip');
select is((select (p #>> '{rows,1,combined_miles}') || ' ' || (p #>> '{rows,1,laundry_miles}') || ' ' || (p #>> '{rows,1,store_miles}') || ' ' || (p #>> '{rows,1,saved_miles}') from proof), '10.00 9.00 6.00 5.00', 'driven together, and each apart');
select is((select p #>> '{rows,1,orders}' from proof), '["Laundry 0001", "Laundry 0002", "Store 0001"]', 'and which orders were on it');
select is((select (p #>> '{rows,0,state}') || ' ' || (p #>> '{rows,0,error}') from proof), 'failed no_route', 'one that wasn''t measured says why');
select is((select (p ->> 'homes') || ' of ' || (p ->> 'needs') from proof), '5 of 5', 'how close everyone''s total is to showing');
select throws_ok($$ select public.impact_proof('2020-01-01', '2026-06-30') $$, '22023', 'Choose up to a year.', 'a year at a time');
reset role;
update public.route_day_distances set combined_m = 30000 where status = 'ok';
select public.t_as(1); set local role authenticated;
select cmp_ok((public.story() #>> '{mine,miles_saved}')::numeric, '<', 0::numeric, 'a longer trip counts against them. It isn''t hidden');
reset role;

-- ── Undo, and again ──
\ir 0129_rollback_body.sqlinc
select hasnt_function('public', 'impact_story', 'the rollback takes it out');
select doesnt_match(pg_get_functiondef('public.impact_metrics(uuid, uuid, date, date)'::regprocedure), 'shop_orders', 'and the totals are as they were');
\ir 0129_apply_body.sqlinc
\ir 0129_apply_body.sqlinc
select has_function('public', 'impact_proof', 'it goes back on, twice is fine');
select * from finish();
rollback;
