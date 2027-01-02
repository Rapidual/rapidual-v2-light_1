-- pgTAP for migration 0124. Local database only, with made-up people, orders, and a made-up store.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key in ('shop', 'pickup_windows');
update public.app_settings set value = '[]' where key = 'closed_dates';
update public.profiles set is_washhq = true, is_driver = false where id = public.t_user(7);
create function public.sw(p_key text, p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = p_key $$;
-- Moves every bag, one step at a time, up to where it should be.
create function public.to_custody(p_order uuid, p_to text) returns void language plpgsql security definer as $$
declare s text; begin
  foreach s in array array['picked_up', 'at_washhq', 'counted', 'washing', 'ready', 'out_for_delivery', 'delivered'] loop
    update public.bags set custody = s::public.bag_custody where order_id = p_order and custody < s::public.bag_custody;
    exit when s = p_to;
  end loop;
end $$;
select public.t_scheduled('b1240000-0000-4000-8000-000000000001');
select public.t_scheduled('b1240000-0000-4000-8000-000000000002');
update public.orders set preferences = '{"detergent":"scent_free","waterTemp":"cold","fold":"hang_dry","notes":"Shirts on hangers"}' where id = 'b1240000-0000-4000-8000-000000000001';
select public.to_custody('b1240000-0000-4000-8000-000000000001', 'at_washhq');

-- ── Off ──
select public.t_as(7);
set local role authenticated;
select is(public.plant_board() ->> 'on', 'false', 'it ships off');
select throws_ok($$ select public.flag_order('b1240000-0000-4000-8000-000000000001', 'stain') $$, '42501', 'Only WashHQ can flag a bag.', 'and nothing can be flagged');
reset role;
select is((select string_agg(value ->> 'enabled', ' ') from public.app_settings where key in ('plant_station', 'laundry_add_on')), 'false false', 'both switches are off');
select public.sw('plant_station', jsonb_build_object('testers', jsonb_build_array(public.t_user(7), public.t_user(1))));

-- ── The bench ──
select public.t_as(1);
set local role authenticated;
select is(public.plant_board() ->> 'on', 'false', 'a customer never has the bench, even on the list');
select throws_ok($$ select public.flag_order('b1240000-0000-4000-8000-000000000001', 'stain') $$, '42501', null, 'or flags a bag');
select throws_ok($$ insert into public.plant_flags (order_id, kind) values ('b1240000-0000-4000-8000-000000000001', 'stain') $$, '42501', null, 'by any road');
select throws_ok($$ select * from public.ready_returns(current_date) $$, '42501', null, 'or reads what''s ready');
reset role;
select public.t_as(7);
set local role authenticated;
select is(jsonb_array_length(public.plant_board() -> 'orders'), 1, 'only what''s here or on its way in');
select is((select concat_ws(' ', o ->> 'detergent', o ->> 'water', o ->> 'hang_dry', o ->> 'note') from jsonb_array_elements(public.plant_board() -> 'orders') o), 'scent_free cold true Shirts on hangers', 'with exactly how they like it');
reset role;
update public.orders set preferences = '{}' where id = 'b1240000-0000-4000-8000-000000000002';
select public.t_server();
select public.to_custody('b1240000-0000-4000-8000-000000000002', 'picked_up');
select public.t_as(7);
set local role authenticated;
select is((select concat_ws(' ', o ->> 'detergent', o ->> 'water', o ->> 'hang_dry') from jsonb_array_elements(public.plant_board() -> 'orders') o where o ->> 'order_id' like '%2'), 'standard warm false', 'and the usual when they never said');
select throws_ok($$ select public.flag_order('b1240000-0000-4000-8000-000000000002', 'stain') $$, 'P0001', 'That order isn''t at WashHQ.', 'a bag still on the van can''t be flagged');

-- ── A flag ──
select throws_ok($$ select public.flag_order('b1240000-0000-4000-8000-000000000001', 'smelly') $$, '22023', null, 'only the things we know');
select throws_ok($$ select public.flag_order('b1240000-0000-4000-8000-000000000001', 'stain', null, public.t_user(2) || '/plant/x.jpg') $$, '42501', null, 'not someone else''s photo');
select throws_ok($$ select public.flag_order('b1240000-0000-4000-8000-000000000001', 'stain', null, null, (select id from public.bags where order_id = 'b1240000-0000-4000-8000-000000000002' limit 1)) $$, '22023', null, 'not a bag from another order');
select lives_ok($$ select public.flag_order('b1240000-0000-4000-8000-000000000001', 'stain', ' Ink on the collar ', public.t_user(7) || '/plant/ink.jpg', (select id from public.bags where order_id = 'b1240000-0000-4000-8000-000000000001' order by seq limit 1)) $$, 'one tap, with a photo');
select is((select jsonb_array_length(o -> 'flags') from jsonb_array_elements(public.plant_board() -> 'orders') o where o ->> 'order_id' like '%1'), 1, 'it''s on the bench');
reset role;
select is((select count(*)::int from public.notifications where user_id = public.t_user(3) and dedupe_key like 'plant-%'), 1, 'an admin''s phone hears right away');
select is((select count(*)::int from public.notifications where user_id = public.t_user(1) and dedupe_key like 'plant-%'), 0, 'and the customer hears from us, not from an alert');
select public.t_as(3);
set local role authenticated;
select matches((select details from public.problem_reports() where photo_path = public.t_user(7) || '/plant/ink.jpg'), 'WashHQ found a stain on laundry order #0001, bag .+\. Ink on the collar$', 'it''s on the Reports list with its photo');
reset role;
select public.t_server();
select lives_ok($$ select public.refresh_ops_alerts(now()) $$, 'the regular scan runs');
select is((select status from public.ops_alerts where kind = 'plant_flag'), 'open', 'and leaves it for a person');
select public.t_as(3);
set local role authenticated;
select public.set_report_status((select id from public.problem_reports() where photo_path is not null), true);
reset role;
select isnt((select resolved_at from public.plant_flags), null, 'closing it there clears the bench');

-- ── Ready ──
select public.t_as(7);
select is((select count(*)::int from public.return_handoffs), 0, 'nothing''s ready yet');
select public.to_custody('b1240000-0000-4000-8000-000000000001', 'washing');
update public.bags set custody = 'ready' where id = (select id from public.bags where order_id = 'b1240000-0000-4000-8000-000000000001' order by seq limit 1);
select is((select count(*)::int from public.return_handoffs), 0, 'one of two bags isn''t the order');
update public.bags set custody = 'ready' where order_id = 'b1240000-0000-4000-8000-000000000001' and custody = 'washing';
select is((select bags || ' ' || (ready_by = public.t_user(7)) from public.return_handoffs), '2 true', 'the last bag says so, once');
select is((select count(*)::int from public.notifications where dedupe_key like 'add-on-%'), 0, 'no offer while offers are off');
select public.t_as(3);
set local role authenticated;
select is((select count(*)::int from public.ready_returns(current_date + 30)), 1, 'dispatch can see it');
select is((select count(*)::int from public.ready_returns(current_date - 1)), 0, 'for the day it goes back, not before');
reset role;
alter table public.stops disable trigger stops_enforce;
update public.stops set status = 'completed', completed_at = now() where order_id = 'b1240000-0000-4000-8000-000000000001';
alter table public.stops enable trigger stops_enforce;
select is((select count(*)::int from public.ready_returns(current_date + 30)), 0, 'and not once it''s gone');

-- ── A store on the same trip ──
select public.t_server();
update public.app_settings set value = value || '{"enabled": true, "order_from": "00:00", "cutoff": "23:59:59"}' where key = 'same_day';
insert into public.stores (chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values ('target', 'Test branch', 'other', '1 Test Way', 'Newport Beach', '92660', 33.6201, -117.8701, 'live', now());
insert into public.chain_items (chain_id, sku, name, price_cents, product_url, image_path, status) values ('target', '1', 'Mug', 2000, 'https://example.test/1', 'items/target/1.png', 'live');
update public.chains set status = 'live', launch = true where id = 'target';
select public.to_custody('b1240000-0000-4000-8000-000000000002', 'washing');
alter table public.stops disable trigger stops_enforce;
update public.stops set status = 'completed', completed_at = now() where order_id = 'b1240000-0000-4000-8000-000000000002' and kind = 'laundry_pickup';
alter table public.stops enable trigger stops_enforce;
update public.stops set service_date = private.oc_now()::date + 1, lat = 33.62, lng = -117.87 where order_id = 'b1240000-0000-4000-8000-000000000002' and kind = 'laundry_return';
select public.t_as(1);
set local role authenticated;
select is(public.my_add_on() ->> 'on', 'false', 'off, on its own switch');
reset role;
select public.sw('laundry_add_on', '{"enabled": true}');
set local role authenticated;
select is(public.my_add_on() ->> 'push', 'false', 'nobody gets an offer by push until they ask');
select is(public.my_add_on() #>> '{offer,order_id}', 'b1240000-0000-4000-8000-000000000002', 'the trip is offered in the app');
select is(public.my_add_on() #>> '{offer,fee_cents}', '399', 'at the price in our settings');
select public.set_offer_push(true);
select is(public.my_add_on() ->> 'push', 'true', 'and they can ask');
select throws_ok($$ insert into public.offer_choices (user_id, push) values (public.t_user(2), true) $$, '42501', null, 'only for themselves');
reset role;
select public.t_as(7);
update public.bags set custody = 'ready' where order_id = 'b1240000-0000-4000-8000-000000000002';
select is((select body from public.notifications where dedupe_key = 'add-on-b1240000-0000-4000-8000-000000000002'), 'Want something from a store with it? Delivery is $3.99 on the same trip.', 'their laundry''s clean, and one offer goes with it');
select public.t_as(1);
set local role authenticated;
select is(public.my_add_on() #>> '{offer,ready}', 'true', 'the app knows it''s ready');
reset role;
select public.t_server();
update public.stops set service_date = private.oc_now()::date + 6 where order_id = 'b1240000-0000-4000-8000-000000000002' and kind = 'laundry_return';
select public.t_as(1);
set local role authenticated;
select is(public.my_add_on() -> 'offer', 'null'::jsonb, 'a trip too far off isn''t offered');
reset role;

-- ── Only what we can do ──
select throws_ok($$ insert into public.delivery_profiles (address_id, user_id, water) values (public.t_address(), public.t_user(1), 'hot') $$, '23514', null, 'no hot wash');
select throws_ok($$ insert into public.delivery_profiles (address_id, user_id, detergent) values (public.t_address(), public.t_user(1), 'hypoallergenic') $$, '23514', null, 'no detergent we don''t have');

-- ── Undo, and again ──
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
select hasnt_table('public', 'plant_flags', 'the rollback takes it all out');
select hasnt_function('public', 'plant_board', 'the bench too');
select doesnt_match(pg_get_functiondef('public.refresh_ops_alerts(timestamptz)'::regprocedure), 'plant_flag', 'the scan is as it was');
select doesnt_match(pg_get_functiondef('public.problem_reports(boolean, integer)'::regprocedure), 'a\.photo_path', 'and the list');
select is((select count(*)::int from public.bags where order_id = 'b1240000-0000-4000-8000-000000000001' and custody = 'ready'), 2, 'no bag moved');
\ir 0124_apply_body.sqlinc
\ir 0124_apply_body.sqlinc
select has_function('public', 'plant_board', 'it goes back on, twice is fine');
select * from finish();
rollback;
