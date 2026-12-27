-- pgTAP for migration 0135. Local database only.
begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.tod() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
create function public.sw(p_on boolean) returns void language sql security definer as $$ update public.app_settings set value = value || jsonb_build_object('enabled', p_on) where key = 'building_portal' $$;
select is((select value from public.app_settings where key = 'building_portal'), '{"enabled": false, "testers": []}'::jsonb, 'ships off');

-- ── One door, however it's written ──
select is(private.door_key('1000 Coast Highway, Apt 4', '92660'), private.door_key('1000 coast hwy.', '92660'), 'the same building');
select isnt(private.door_key('1000 Coast Hwy', '92660'), private.door_key('1002 Coast Hwy', '92660'), 'the one next door isn''t');
select isnt(private.door_key('1000 Coast Hwy', '92660'), private.door_key('1000 Coast Hwy', '92625'), 'nor the same number in another town');
select is(private.unit_of('12 Unity St #12B', null) || private.unit_of('12 Unity St', 'Apt. 4C') || coalesce(private.unit_of('12 Unity St', null), '-'), '12B4C-', 'and a unit wherever they put it, or none');

-- 1, 2 and 6 live there. 5 works at the desk. 7 works at another building. 4 drives.
update public.profiles set full_name = 'Quill Feather', phone = '9495550199' where id = public.t_user(1);
insert into public.addresses (id, user_id, label, line1, line2, city, state, zip, lat, lng) values
  ('a1350000-0000-4000-8000-000000000001', public.t_user(1), 'Home', '1000 Coast Highway', 'Unit 12B', 'Newport Beach', 'CA', '92660', 33.62, -117.87),
  ('a1350000-0000-4000-8000-000000000002', public.t_user(2), 'Home', '1000 coast hwy #3A', null, 'Newport Beach', 'CA', '92660', 33.62, -117.87),
  ('a1350000-0000-4000-8000-000000000006', public.t_user(6), 'Home', '1000 Coast Hwy', '9C', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
insert into public.delivery_profiles (address_id, user_id, handoff, entry, gate_code) values ('a1350000-0000-4000-8000-000000000001', public.t_user(1), 'doorman', 'concierge', '4471'), ('a1350000-0000-4000-8000-000000000002', public.t_user(2), 'door', 'concierge', null), ('a1350000-0000-4000-8000-000000000006', public.t_user(6), 'doorman', 'valet', null);

-- ── Ops sets one up ──
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.save_building(null, '{"name":"Mine","line1":"1000 Coast Hwy","city":"Newport Beach","zip":"92660"}') $$, '42501', null, 'only we make a building');
select throws_ok($$ select public.admin_buildings() $$, '42501', null, 'or list them');
select throws_ok($$ select public.set_building_person(gen_random_uuid(), 'od-1@rapidual.test', true) $$, '42501', null, 'or say who works there');
select throws_ok($$ select * from private.building_members $$, '42501', null, 'and nobody reads the tables');
reset role;
select public.t_as(3); set local role authenticated;
select throws_ok($$ select public.save_building(null, '{"name":"Coast Tower","line1":"1000 Coast Hwy","city":"Reno","zip":"89501"}') $$, '22023', 'We don''t serve that ZIP yet.', 'only where we go');
select throws_ok($$ select public.save_building(null, '{"name":"Coast Tower","line1":"1000 Coast Hwy","city":"Newport Beach","zip":"92660","code":"NOPE"}') $$, '22023', null, 'with a code that''s real');
create temp table b as select public.save_building(null, '{"name":"Coast Tower","line1":"1000 Coast Hwy","city":"Newport Beach","zip":"92660","units":120,"driver_note":"Check in at the valet"}') as id, public.save_building(null, '{"name":"Other Tower","line1":"5 Other St","city":"Newport Beach","zip":"92660"}') as other;
select throws_ok($$ select public.save_building(null, '{"name":"Again","line1":"1000 coast highway","city":"Newport Beach","zip":"92660"}') $$, '22023', 'That address is already a building.', 'one for each door');
select throws_ok($$ select public.set_building_person((select id from b), 'nobody@rapidual.test', true) $$, 'P0001', null, 'they need an account');
select public.set_building_person((select id from b), ' OD-5@rapidual.test ', true), public.set_building_person((select other from b), 'od-7@rapidual.test', true);
reset role; grant select on b to authenticated; select public.t_server();

-- ── What's booked ──
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) select ('b1350000-0000-4000-8000-00000000000' || n)::uuid, public.t_user(n), ('a1350000-0000-4000-8000-00000000000' || n)::uuid, 'scheduled', 2, (select (min(d::date) + time '10:00') at time zone 'America/Los_Angeles' from generate_series(current_date + 1, current_date + 8, interval '1 day') d where extract(dow from d) = (select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660')) from unnest(array[1, 2, 6]) n;
select is((select count(*)::int from public.stops where notes ~ '(^|\n)Building: Check in at the valet'), 6, 'every stop there tells the driver how to check in');
create function public.st(p int, k text) returns uuid language sql stable security definer as $$ select s.id from public.stops s where s.order_id = ('b1350000-0000-4000-8000-00000000000' || p)::uuid and s.kind = k::public.stop_kind $$;
update public.stops set service_date = public.tod(), assigned_driver_id = public.t_user(4), accepted_at = now(), seq = 100 + right(order_id::text, 1)::int * 2 + (kind = 'laundry_return')::int where order_id::text like 'b1350000%';

-- ── The desk ──
select public.t_as(5); set local role authenticated;
select is(public.my_buildings(), '[]'::jsonb, 'nothing while it''s off');
select throws_ok($$ select public.desk_day((select id from b), public.tod()) $$, '42501', null, 'nothing to open either');
reset role; select public.sw(true);
select public.t_as(5); set local role authenticated;
select is(public.my_buildings() #>> '{0,name}', 'Coast Tower', 'then their building');
create temp table d as select public.desk_day((select id from b), public.tod()) as v;
select is((select string_agg(s ->> 'unit' || ' ' || (s ->> 'kind'), ', ' order by s ->> 'unit', s ->> 'kind') from d, jsonb_array_elements(v -> 'stops') s), '12B pickup, 12B return, 9C pickup, 9C return', 'the units that leave things at the desk, and not one who walks past it to their own door');
select ok((select v::text !~* 'feather|person|gate|coast|5550199|cents|\$|b1350000|a5500000' from d), 'no name, phone, gate code, price, order, or person');
select throws_ok($$ select public.desk_day((select other from b), public.tod()) $$, '42501', null, 'not another building');
select throws_ok($$ select public.desk_day((select id from b), public.tod() + 30) $$, '22023', null, 'or a month ahead');
select throws_ok($$ select public.desk_record((select id from b), public.st(2, 'laundry_pickup'), 'from_home', 2) $$, '42501', 'That one isn''t at your desk.', 'nor touch a stop that goes to someone''s door');
select throws_ok($$ select public.desk_record((select id from b), public.st(1, 'laundry_return'), 'from_home', 2) $$, '22023', null, 'a return comes from a driver');
select throws_ok($$ select public.desk_record((select id from b), public.st(1, 'laundry_pickup'), 'from_home', 0) $$, '22023', null, 'with a count');
select throws_ok($$ select public.desk_record((select id from b), public.st(1, 'laundry_return'), 'from_driver', 2) $$, 'P0001', 'The driver hasn''t set off yet.', 'and not before there is one');
select throws_ok($$ select public.desk_record((select id from b), public.st(1, 'laundry_return'), 'to_home', 2) $$, 'P0001', 'Take it in from the driver first.', 'in before out');
select public.desk_record((select id from b), public.st(1, 'laundry_pickup'), 'from_home', 3);
select public.desk_record((select id from b), public.st(1, 'laundry_pickup'), 'from_home', 2);
select lives_ok($$ select public.desk_spot((select id from b), public.st(1, 'laundry_return'), 'Locker  12', '9081') $$, 'where to leave it');
select is((select s ->> 'spot' || ' ' || (s ->> 'spot_code') from jsonb_array_elements(public.desk_day((select id from b), public.tod()) -> 'stops') s where s ->> 'id' = public.st(1, 'laundry_return')::text), 'Locker 12 9081', 'they see what they put');
select is((select s #>> '{handoffs,from_home,bags}' from jsonb_array_elements(public.desk_day((select id from b), public.tod()) -> 'stops') s where s ->> 'id' = public.st(1, 'laundry_pickup')::text), '2', 'a second count is the right one');
select is((select count(*)::int from public.stops) + (select count(*)::int from public.orders) + (select count(*)::int from public.addresses), 0, 'and no table opens up to them');
reset role;
select is((select notes ~ E'(^|\n)Desk: Locker 12, code 9081' from public.stops where id = public.st(1, 'laundry_return')), true, 'the driver has it on the stop');
select is((select count(*)::int from public.notifications where user_id = public.t_user(4) and title = 'Where to leave it' and body !~ '9081'), 1, 'and hears, without the code');
select public.t_as(7); set local role authenticated;
select throws_ok($$ select public.desk_day((select id from b), public.tod()) $$, '42501', null, 'another building''s desk can''t look');
select throws_ok($$ select public.desk_spot((select other from b), public.st(1, 'laundry_return'), 'Locker 1', '1') $$, '42501', null, 'or send a driver to its own locker');
reset role;
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.building_report((select id from b), public.tod() - 30, public.tod()) $$, '42501', null, 'living there isn''t working there');
reset role; select public.t_server();

-- The driver comes. The desk counts two, and it's right. Then the store's, and it isn't.
update public.stops set status = 'enroute' where id = public.st(1, 'laundry_return');
select public.t_as(5); set local role authenticated;
select public.desk_record((select id from b), public.st(1, 'laundry_return'), 'from_driver', 2);
select throws_ok($$ select public.desk_undo((select other from b), public.st(1, 'laundry_return'), 'from_driver') $$, '42501', null, 'only this desk takes it back');
select public.desk_record((select id from b), public.st(1, 'laundry_return'), 'to_home', 2);
select throws_ok($$ select public.desk_undo((select id from b), public.st(1, 'laundry_return'), 'from_driver') $$, 'P0001', 'Undo giving it to them first.', 'last one first');
select public.desk_undo((select id from b), public.st(1, 'laundry_return'), 'to_home');
reset role;
select is((select title || ' ' || url from public.notifications where user_id = public.t_user(1) and title like '%front desk%'), 'Your laundry is at the front desk /orders/b1350000-0000-4000-8000-000000000001', 'the resident hears it''s there');
select is((select count(*)::int from public.notifications where user_id = public.t_user(3) and title like 'A front desk counted%'), 0, 'two is right, so we don''t');
select public.t_server();
update public.stops set status = 'enroute' where id = public.st(6, 'laundry_return');
select public.t_as(5); set local role authenticated;
select public.desk_record((select id from b), public.st(6, 'laundry_return'), 'from_driver', 1);
reset role;
select is((select title from public.notifications where user_id = public.t_user(3) and title like 'A front desk counted%'), 'A front desk counted 1, and we have 2', 'a wrong count, and we hear right away');
select public.t_as(3); set local role authenticated;
select is((select jsonb_array_length(x -> 'counts') || ' ' || jsonb_array_length(x -> 'people') || ' ' || (x ->> 'addresses') from jsonb_array_elements(public.admin_buildings() -> 'buildings') x where x ->> 'name' = 'Coast Tower'), '1 1 3', 'and see it beside the building');
reset role; select public.t_server();

-- ── The report ──
create function public.rep() returns jsonb language sql security definer as $$ select public.building_report((select id from b), public.tod() - 30, public.tod()) $$;
select public.t_as(5);
select is(public.rep(), jsonb_build_object('name', 'Coast Tower', 'from', public.tod() - 30, 'to', public.tod(), 'few', true, 'needs', 3), 'nobody done yet, so no numbers at all');
select public.t_server();
-- Done, as a driver would have it.
set local session_replication_role = replica;
update public.stops set status = 'completed', completed_at = now(), notes = 'x' where order_id::text like 'b1350000%' and order_id::text not like '%6';
select public.t_as(5);
select is(public.rep() ->> 'few', 'true', 'two homes is still too few');
update public.stops set status = 'completed', completed_at = now() where order_id::text like 'b1350000%';
-- The same driver brought someone else a store order that day.
insert into public.shop_orders (id, user_id, client_request_id, kind, state, zip, line1, items_cents, delivery_cents, tax_bps, tax_cents, final_items_cents, final_tax_cents, delivery, handoff) values ('d1350000-0000-4000-8000-000000000001', public.t_user(7), gen_random_uuid(), 'same_day', 'confirmed', '92660', '77 Elsewhere St', 2000, 599, 775, 155, 2000, 155, 'delivered', 'door');
insert into public.stops (service_date, seq, kind, status, shop_order_id, customer_name, address_line, assigned_driver_id, completed_at) values (public.tod(), 90, 'retail_store_pickup', 'completed', 'd1350000-0000-4000-8000-000000000001', 'Store', 'x', public.t_user(4), now()), (public.tod(), 91, 'retail_dropoff', 'completed', 'd1350000-0000-4000-8000-000000000001', 'Person 7', '77 Elsewhere St', public.t_user(4), now());
set local session_replication_role = origin;
select is(public.rep() - array['name', 'from', 'to'], jsonb_build_object('few', false, 'homes', 3, 'homes_ever', 3, 'units', 120, 'pickups', 3, 'returns', 3, 'stores', 0, 'bags', 6, 'stops', 6, 'visits', 1, 'desk', 3, 'code', null, 'code_uses', null, 'code_paid', null, 'trips', 1, 'trips_waiting', 1, 'miles', null, 'co2_kg', null, 'measured', false), 'three homes, six stops in one visit, one shared trip, and no miles, because none were measured');
-- WashHQ's address is real, and the day was measured: 10 miles saved over 8 stops, 6 of them here.
set local session_replication_role = replica;
update public.depots set is_placeholder = false where id = 'washhq';
insert into public.route_day_distances (driver_id, service_date, status, combined_m, laundry_only_m, retail_only_m, computed_at, stops_with_coords, stops_total) values (public.t_user(4), public.tod(), 'ok', 16093, 16093, 16093, now(), 8, 8);
set local session_replication_role = origin;
select is((select (r ->> 'trips_waiting') || ' ' || (r ->> 'miles') || ' ' || (r ->> 'co2_kg') || ' ' || (r ->> 'measured') from public.rep() r), '0 7.5 3.0 true', 'then the building''s share: six stops of eight, at the EPA''s 400 grams a mile');
select ok(public.rep()::text !~* 'feather|person|12B|9C|3A', 'the report names no one, and no unit');

-- ── Done with a code is done ──
select public.t_server();
set local session_replication_role = replica;
update public.stops set status = 'enroute', completed_at = null, notes = E'Ring twice\nBuilding: Check in at the valet' where id = public.st(1, 'laundry_return');
set local session_replication_role = origin;
select public.t_as(5); set local role authenticated; select public.desk_spot((select id from b), public.st(1, 'laundry_return'), 'Package room', '5566'); reset role; select public.t_server();
update public.bags set custody = 'picked_up' where order_id = 'b1350000-0000-4000-8000-000000000001'; 
do $$ declare c text; begin foreach c in array array['at_washhq', 'counted', 'washing', 'ready', 'out_for_delivery'] loop update public.bags set custody = c::public.bag_custody where order_id = 'b1350000-0000-4000-8000-000000000001'; end loop; end $$;
update public.stops set status = 'completed' where id = public.st(1, 'laundry_return');
select is((select notes from public.stops where id = public.st(1, 'laundry_return')), E'Ring twice\nBuilding: Check in at the valet', 'the code is gone from the stop');
select is((select spot || coalesce(code, ' no code') from private.desk_spots where stop_id = public.st(1, 'laundry_return')), 'Package room no code', 'and from ours');
-- Someone leaves the job.
select public.t_as(3); set local role authenticated; select public.set_building_person((select id from b), 'od-5@rapidual.test', false); reset role;
select public.t_as(5); set local role authenticated;
select is(public.my_buildings(), '[]'::jsonb, 'and sees nothing from then on');
select throws_ok($$ select public.desk_day((select id from b), public.tod()) $$, '42501', null, 'at once');
reset role;

-- ── Undo and redo ──
\ir 0135_rollback_body.sqlinc
select hasnt_table('private', 'buildings', 'undone');
\ir 0135_apply_body.sqlinc
\ir 0135_apply_body.sqlinc
select has_table('private', 'buildings', 'and done twice');
select * from finish();
rollback;
