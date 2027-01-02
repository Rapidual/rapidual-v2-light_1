-- pgTAP for migration 0122. Local database only, with made-up people and orders.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.details(p jsonb default '{}') returns void language sql as $$ select public.save_delivery_profile(public.t_address(), '{"entry":"guard","gate_code":"#4411","handoff":"door","spot":"Bench by the  side door","note":"Dog is friendly","detergent":"scent_free","water":"cold","hang_dry":true}'::jsonb || p) $$;

-- ── Off ──
select public.t_as(1);
set local role authenticated;
select is(public.saved_details(), false, 'it ships off');
select throws_ok($$ select public.details() $$, '42501', 'That isn''t open yet.', 'and nothing can be saved');
reset role;
update public.app_settings set value = jsonb_build_object('enabled', false, 'testers', jsonb_build_array(public.t_user(1))) where key = 'saved_details';
set local role authenticated;
select is(public.saved_details(), true, 'a tester can be let in alone');

-- ── One address's details ──
reset role;
select public.t_server();
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values ('a5500000-0000-4000-8000-0000000000bb', public.t_user(2), 'Home', '2 Other St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
select public.t_scheduled('b1220000-0000-4000-8000-000000000001');
select is((select notes from public.stops where order_id = 'b1220000-0000-4000-8000-000000000001' and kind = 'laundry_pickup'), null, 'a pickup booked with nothing saved says nothing extra');
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.save_delivery_profile('a5500000-0000-4000-8000-0000000000bb', '{}') $$, '42501', null, 'nobody writes on someone else''s address');
select throws_ok($$ select public.details('{"gate_code":"12345678901234567890123456789012345678901"}') $$, '22023', 'Keep the gate code under 41 letters.', 'a long code is refused, in words');
select throws_ok($$ select public.details('{"detergent":"bleach"}') $$, '23514', null, 'and a choice we don''t have');
select lives_ok($$ select public.details() $$, 'the owner can save');
select is((select count(*)::int from public.delivery_profiles), 1, 'and read it back');
reset role;
select is((select string_agg(distinct notes, '|') from public.stops where order_id = 'b1220000-0000-4000-8000-000000000001'), E'Guard at the gate. Say you''re with Rapidual\nGate code #4411\nSpot: Bench by the side door\nDog is friendly', 'the pickup already booked tells its driver, both ways');
select is((select preferences ->> 'detergent' || ' ' || (preferences ->> 'waterTemp') || ' ' || (preferences ->> 'fold') from public.orders where id = 'b1220000-0000-4000-8000-000000000001'), 'scent_free cold hang_dry', 'and WashHQ');
set local role authenticated;
select public.details('{"gate_code":"#9","note":""}');
reset role;
select is((select string_agg(distinct notes, '|') from public.stops where order_id = 'b1220000-0000-4000-8000-000000000001'), E'Guard at the gate. Say you''re with Rapidual\nGate code #9\nSpot: Bench by the side door', 'a new code replaces the old one, once');
update public.stops set notes = notes || E'\nCall on the way' where order_id = 'b1220000-0000-4000-8000-000000000001' and kind = 'laundry_return';
set local role authenticated;
select public.details('{"entry":"","gate_code":"","spot":"","note":""}');
reset role;
select is((select notes from public.stops where order_id = 'b1220000-0000-4000-8000-000000000001' and kind = 'laundry_pickup'), null, 'clearing them clears the stop');
select is((select notes from public.stops where order_id = 'b1220000-0000-4000-8000-000000000001' and kind = 'laundry_return'), 'Call on the way', 'and leaves what someone else wrote');
set local role authenticated;
select public.details();
reset role;
select public.t_server();
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for, preferences) select 'b1220000-0000-4000-8000-000000000002', user_id, address_id, 'scheduled', 1, scheduled_for, '{"detergent":"standard","fold":"standard","waterTemp":"warm","starchShirts":false,"separateDelicates":false,"notes":"One sock is missing"}' from public.orders where id = 'b1220000-0000-4000-8000-000000000001';
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for, preferences) select 'b1220000-0000-4000-8000-000000000003', user_id, address_id, 'scheduled', 1, scheduled_for, '{"detergent":"eco","fold":"standard","waterTemp":"hot"}' from public.orders where id = 'b1220000-0000-4000-8000-000000000001';
select is((select preferences ->> 'waterTemp' || ' ' || (preferences ->> 'notes') from public.orders where id = 'b1220000-0000-4000-8000-000000000002'), 'cold One sock is missing', 'a new order starts with them, and keeps its own note');
select is((select preferences ->> 'waterTemp' || ' ' || (preferences ->> 'detergent') from public.orders where id = 'b1220000-0000-4000-8000-000000000003'), 'hot eco', 'a choice made for one order stands');
select matches((select notes from public.stops where order_id = 'b1220000-0000-4000-8000-000000000002' and kind = 'laundry_pickup'), 'Gate code #4411', 'its driver gets the code');
insert into public.stop_scans (stop_id, bag_id, tag_id) select s.id, b.id, b.tag_id from public.stops s join public.bags b on b.order_id = s.order_id where s.order_id = 'b1220000-0000-4000-8000-000000000002' and s.kind = 'laundry_pickup';
update public.stops set status = 'completed', completed_at = now() where order_id = 'b1220000-0000-4000-8000-000000000002' and kind = 'laundry_pickup';
select is((select notes from public.stops where order_id = 'b1220000-0000-4000-8000-000000000002' and kind = 'laundry_pickup'), E'Guard at the gate. Say you''re with Rapidual\nSpot: Bench by the side door\nDog is friendly', 'and loses it when the stop is done');
select matches((select notes from public.stops where order_id = 'b1220000-0000-4000-8000-000000000002' and kind = 'laundry_return'), 'Gate code #4411', 'the return still has it');
select public.t_as(2);
set local role authenticated;
select is((select count(*)::int from public.delivery_profiles), 0, 'a stranger sees none of it');
select throws_ok($$ insert into public.delivery_profiles (address_id, user_id) values ('a5500000-0000-4000-8000-0000000000bb', auth.uid()) $$, '42501', null, 'and nobody writes the table directly');
reset role;
select public.t_as(4);
set local role authenticated;
select is((select count(*)::int from public.delivery_profiles), 0, 'nor does a driver, except on a stop');
reset role;
insert into private.removed_addresses (address_id) values (public.t_address());
select is((select count(*)::int from public.delivery_profiles), 0, 'removing the address forgets them');
delete from private.removed_addresses;

-- ── Saved items ──
insert into public.chain_items (id, chain_id, sku, name, category, price_cents, product_url, image_path, status) values
  ('a1220000-0000-4000-8000-000000000001', 'target', 'T1', 'Mug', 'Home', 900, 'https://example.test/1', 'items/target/1.png', 'live'), ('a1220000-0000-4000-8000-000000000002', 'target', 'T2', 'Bowl', 'Home', 900, 'https://example.test/2', null, 'draft');
insert into public.stores (chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values ('target', 'Target Test', 'other', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.87, 'live', now());
update public.chains set status = 'live' where id = 'target';
update public.app_settings set value = value || '{"enabled": true}' where key = 'same_day';
select public.t_as(1);
set local role authenticated;
select public.save_item('a1220000-0000-4000-8000-000000000001', true), public.save_item('a1220000-0000-4000-8000-000000000001', true);
select is((select count(*)::int from public.saved_items), 1, 'saving twice is once');
select throws_ok($$ select public.save_item('a1220000-0000-4000-8000-000000000002', true) $$, 'P0001', null, 'only something for sale');
select public.save_item('a1220000-0000-4000-8000-000000000001', false);
select is((select count(*)::int from public.saved_items), 0, 'and it comes off');

-- ── How a store order went ──
reset role;
select public.t_server();
insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, kind, state, gate_code, delivery, delivered_at) values
  ('d1220000-0000-4000-8000-000000000001', public.t_user(1), gen_random_uuid(), '92660', 1800, 399, 775, 140, 'same_day', 'confirmed', '#77', 'delivered', now());
insert into public.shop_order_stores (order_id, store_id, store_name, state) select 'd1220000-0000-4000-8000-000000000001', id, 'Target', 'confirmed' from public.stores where name = 'Target Test';
insert into public.shop_order_items (id, order_id, store_id, name, price_cents, qty) select 'e1220000-0000-4000-8000-000000000001', 'd1220000-0000-4000-8000-000000000001', id, 'Mug', 900, 2 from public.stores where name = 'Target Test';
select public.t_as(2);
set local role authenticated;
select throws_ok($$ select public.rate_shop_order('d1220000-0000-4000-8000-000000000001', 5) $$, 'P0001', null, 'only their own order');
select throws_ok($$ select public.report_shop_order('d1220000-0000-4000-8000-000000000001', 'missing') $$, '42501', null, 'to rate or to report');
reset role;
select public.t_as(1);
set local role authenticated;
select public.rate_shop_order('d1220000-0000-4000-8000-000000000001', 5);
reset role;
select is((select count(*)::int from public.ops_alerts), 0, 'five stars bothers nobody');
set local role authenticated;
select public.rate_shop_order('d1220000-0000-4000-8000-000000000001', 2, 'Left it in the rain');
reset role;
select is((select kind || ' ' || details from public.ops_alerts), 'low_rating 2 stars on store order ' || private.shop_code('d1220000-0000-4000-8000-000000000001') || '. Left it in the rain', 'two stars goes on the Reports list');
select is((select count(*)::int from public.notifications where dedupe_key like 'low-rating-%'), 1, 'and an admin hears once');
select public.t_server();
select public.refresh_ops_alerts(now());
select is((select status from public.ops_alerts where kind = 'low_rating'), 'open', 'the regular scan doesn''t close it');
insert into public.ratings (order_id, user_id, timeliness, quality) values ('b1220000-0000-4000-8000-000000000001', public.t_user(1), 5, 5), ('b1220000-0000-4000-8000-000000000002', public.t_user(1), 1, 1);
select is((select count(*)::int from public.ops_alerts where kind = 'low_rating'), 2, 'a low laundry rating does the same, and a good one doesn''t');

-- ── A problem with one ──
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.report_shop_order('d1220000-0000-4000-8000-000000000001', 'boring') $$, '22023', null, 'it has to be one of the choices');
select isnt(public.report_shop_order('d1220000-0000-4000-8000-000000000001', 'missing', 'Only one came', public.t_user(1) || '/x/report-1.jpg', array['e1220000-0000-4000-8000-000000000001']::uuid[]), null, 'they can report it');
reset role;
select public.t_as(3);
set local role authenticated;
select is((select issue || '|' || regexp_replace(details, 'order \w+', 'order X') || '|' || (photo_path is not null) || '|' || customer_name from public.problem_reports() where issue = 'missing'), E'missing|Store order X: Mug, Target\nOnly one came|true|Person 1', 'and it''s on the Reports list with the item, the photo, and who');
reset role;
select is((select count(*)::int from public.notifications where dedupe_key like 'shop-report-%'), 1, 'an admin''s phone hears about it');
insert into public.stops (service_date, seq, kind, status, shop_order_id, customer_name, address_line, notes) values (current_date, 1, 'retail_dropoff', 'pending', 'd1220000-0000-4000-8000-000000000001', 'P', '1 Demand St', E'From Target\nGate code #77');
update public.stops set status = 'completed', completed_at = now() where shop_order_id = 'd1220000-0000-4000-8000-000000000001';
select is((select s.notes || '|' || coalesce(o.gate_code, 'gone') from public.stops s join public.shop_orders o on o.id = s.shop_order_id), 'From Target|gone', 'a store delivery forgets its code when it''s done');

-- ── Undo, and again ──
select lives_ok($$ select 1 $$, 'ready to roll back');
\ir 0150_rollback_body.sqlinc
\ir 0148_rollback_body.sqlinc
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
\ir 0122_rollback_body.sqlinc
select hasnt_table('public', 'delivery_profiles', 'the rollback takes it all out');
select hasnt_column('public', 'claims', 'shop_order_id', 'the link too');
select is((select count(*)::int from public.claims), 1, 'and keeps the reports');
select doesnt_match(pg_get_functiondef('public.refresh_ops_alerts(timestamptz)'::regprocedure), 'low_rating', 'the scan is as it was');
\ir 0122_apply_body.sqlinc
\ir 0122_apply_body.sqlinc
select has_table('public', 'saved_items', 'it goes back on, twice is fine');
select * from finish();
rollback;
