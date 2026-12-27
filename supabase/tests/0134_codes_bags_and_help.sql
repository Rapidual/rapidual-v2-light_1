-- pgTAP for migration 0134. Local database only.
begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.sw(p_key text, p_on boolean default true) returns void language sql security definer as $$ update public.app_settings set value = value || jsonb_build_object('enabled', p_on) where key = p_key $$;
create function public.rq(p int) returns uuid language sql immutable as $$ select ('c1340000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.now_with(p_code text, p_bags int, p_request uuid, p_user int default 1, p_off int default 0) returns public.jobs language sql as $$
  select jsonb_populate_record(null::public.jobs, public.open_job_with_code(public.t_user(p_user), (select a.id from public.addresses a where a.user_id = public.t_user(p_user) limit 1), p_bags, (public.quote_laundry_charge(p_bags) ->> 'amount_cents')::int - p_off,
    (public.quote_laundry_charge(p_bags) ->> 'amount_cents')::int - p_off + 1499 + (public.on_demand_status((select a.id from public.addresses a where a.user_id = public.t_user(p_user) limit 1)) ->> 'night_fee_cents')::int, p_request, p_code)) $$;
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values ('a5500000-0000-4000-8000-0000000000bb', public.t_user(2), 'Home', '2 Demand St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
select public.sw('on_demand'); select public.sw('partner_codes');
select is((select string_agg(key || value::text, ' ' order by key) from public.app_settings where key in ('bag_checks', 'order_help')), 'bag_checks{"enabled": false, "testers": []} order_help{"enabled": false, "testers": []}', 'both ship off');

-- ── A code on "Pick up now" ──
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.check_pickup_code(auth.uid(), 'COAST') $$, '42501', null, 'the app asks through the function, not the database');
select throws_ok($$ select public.make_code_with_delivery('X', 'Mine', 'building', 50, null, false, null, null, 100) $$, '42501', null, 'and can''t make one');
reset role;
select public.t_as(3); set local role authenticated;
select lives_ok($$ select public.make_code_with_delivery('coast', 'Coast Tower', 'building', 15, null, true, 2, null, 100) $$, 'an admin makes one that covers delivery too');
select public.make_code_with_delivery('HALF', 'Half Desk', 'concierge', null, 500, false, null, null, 50);
select public.make_partner_code('WASH', 'Laundry only', 'campaign', 10, null, false, null, null);
select throws_ok($$ select public.make_code_with_delivery('MUCH', 'Too much', 'building', 15, null, true, 2, null, 101) $$, '22023', null, 'no more than all of it');
reset role; select public.t_server();
select is(public.check_pickup_code(public.t_user(1), ' coast '), '{"priced": "P15-COAST"}', 'the word they typed becomes the code with its terms');
select is(public.check_pickup_code(public.t_user(1), 'P50-COAST') ->> 'say', 'That code isn''t valid.', 'nobody writes their own terms');
select is(public.check_pickup_code(public.t_user(1), 'NOPE') ->> 'say', 'That code isn''t valid.', 'or makes one up');
select is(public.check_pickup_code(public.t_user(1), 'CR500-ABCDEF') ->> 'say', 'That code isn''t valid.', 'or uses someone else''s credit');
select is(public.check_pickup_code(public.t_user(1), 'welcome15'), '{"priced": "WELCOME15"}', 'the ones we already had work too');
select throws_ok($$ select public.now_with('COAST', 2, public.rq(1)) $$, 'P0001', 'The price changed', 'a price that isn''t what the code comes to is refused');
create temporary table j1 as select * from public.now_with('coast', 2, public.rq(1), 1, 195);
select is((select promo_code || ' ' || bag_cents || ' ' || trip_fee_cents from j1), 'P15-COAST 1105 1499', '15% off two bags, and nothing off the trip');
select is((select id from public.now_with('coast', 2, public.rq(1), 1, 195)), (select id from j1), 'a second tap is the same pickup');
select is((public.start_job_hold((select id from j1))).amount_cents, (select bag_cents + trip_fee_cents + night_fee_cents from j1), 'the card holds the price they saw');
select is(public.check_pickup_code(public.t_user(1), 'COAST') ->> 'say', 'You already used that code.', 'it''s taken while the pickup is on its way');
select is(private.code_uses('COAST', 'P15-COAST', null, null), 1, 'and counts toward the limit');
select public.t_as(1); set local role authenticated;
select throws_ok($$ insert into public.orders (user_id, address_id, bag_count, scheduled_for, promo_code) select auth.uid(), public.t_address(), 2, d.starts_at, 'COAST' from public.available_pickup_days(public.t_address(), 14) d limit 1 $$, 'P0001', 'You already used that code.', 'a scheduled pickup can''t use it at the same time');
reset role;

-- A driver says yes after the code ran out. The price they were promised stands.
select public.t_server();
select public.attach_job_charge((select id from public.job_charges where job_id = (select id from j1)), 'pi_code');
select public.job_hold_placed('pi_code', (select amount_cents from public.job_charges where stripe_payment_intent_id = 'pi_code'), 'pm_a');
update private.partner_codes set active = false, max_uses = 1 where code = 'COAST';
create temporary table o1 as select private.order_for_job((select id from j1), public.t_user(4)) as id;
update public.jobs set order_id = (select id from o1), driver_id = public.t_user(4), state = 'accepted' where id = (select id from j1);
select is((select promo_code from public.orders where id = (select id from o1)), 'P15-COAST', 'the order has the code');
select is(private.code_uses('COAST', 'P15-COAST', null, null), 1, 'counted once, not twice');
select is((select count(*)::int from private.partner_uses where order_id = (select id from o1) and first_order), 1, 'and as a first pickup');
update private.partner_codes set active = true, max_uses = 2 where code = 'COAST';

-- WashHQ counts three. Three bags are $18.00, less 15%.
create temporary table c1 as select public.next_job_charge((select id from o1), 3, (public.quote_laundry_charge(3, 'P15-COAST') ->> 'amount_cents')::int, 6.5) as v;
select is((select amount_cents from public.orders where id = (select id from o1)), (select 1530 + trip_fee_cents + night_fee_cents from j1), 'the count is charged with the code');
select is((select v ->> 'action' from c1), 'capture', 'from the hold first');

update public.orders set paid = true, payment_status = 'paid' where id = (select id from o1);

-- The last use, at the same moment. The row is locked, so one waits for the other and then hears no.
create temporary table j2 as select * from public.now_with('coast', 2, public.rq(2), 2, 195);
select is(private.code_uses('COAST', 'P15-COAST', null, null), 2, 'the second one takes the last');
insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng) values (public.t_user(7), 'Home', '7 Demand St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
select throws_ok($$ select public.now_with('coast', 2, public.rq(3), 7, 195) $$, 'P0001', 'That code has been used up.', 'a third hears no');
select public.cancel_job((select id from j2), 'customer', public.t_user(2), 0, 'changed my mind');
select is(private.code_uses('COAST', 'P15-COAST', null, null), 1, 'canceling gives it back');
select is(public.check_pickup_code(public.t_user(2), 'COAST') ->> 'priced', 'P15-COAST', 'to them too');

-- One we book for them goes ahead without a code that's in use.
create temporary table j3 as select * from public.now_with('welcome15', 2, public.rq(4), 2, 195);
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for, promo_code) select 'b1340000-0000-4000-8000-000000000009', public.t_user(2), 'a5500000-0000-4000-8000-0000000000bb', 'scheduled', 2, o.scheduled_for, 'WELCOME15' from (select (min(d::date) + time '10:00') at time zone 'America/Los_Angeles' as scheduled_for from generate_series(current_date + 1, current_date + 8, interval '1 day') d where extract(dow from d) = (select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660')) o;
select is((select promo_code from public.orders where id = 'b1340000-0000-4000-8000-000000000009'), null, 'booked, at the usual price');
delete from public.orders where id = 'b1340000-0000-4000-8000-000000000009';

-- ── A code on store delivery ──
update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key in ('shop', 'pickup_windows');
update public.app_settings set value = value || '{"enabled": true, "order_from": "00:00", "cutoff": "23:59:59", "minimum_cents": 100}' where key = 'same_day';
insert into public.chain_items (id, chain_id, sku, name, price_cents, product_url, image_path, status, image_source) select public.rq(8), 'target', '134', 'Test mug', 2000, 'https://example.test/1', 'items/target/134.png', 'live', 'https://example.test/1.png';
update public.chains set status = 'live' where id = 'target';
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values (public.rq(9), 'target', 'Target', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live', now());
insert into public.store_hours (store_id, weekday, opens, closes) select public.rq(9), d, '00:00', '23:59:59' from generate_series(0, 6) d;
create function public.cart() returns jsonb language sql immutable as $$ select jsonb_build_array(jsonb_build_object('item_id', public.rq(8), 'qty', 1)) $$;
create function public.near() returns jsonb language sql immutable as $$ select jsonb_build_object('target', public.rq(9)) $$;
create temporary table q0 as select public.quote_same_day(public.t_user(1), public.t_address(), public.cart(), false, public.near()) as q;
select is((select q ->> 'problem' from q0), null, 'a cart that can be ordered');
create temporary table q1 as select public.quote_same_day_with_code(public.t_user(1), public.t_address(), public.cart(), false, public.near(), 'coast') as q;
select is((select q1.q ->> 'delivery_cents' || ' ' || (q1.q ->> 'code') || ' ' || ((q0.q ->> 'total_cents')::int - (q1.q ->> 'total_cents')::int = (q0.q ->> 'delivery_cents')::int) || ' ' || (q1.q ->> 'items_cents' = q0.q ->> 'items_cents' and q1.q ->> 'tax_cents' = q0.q ->> 'tax_cents') from q0, q1), '0 COAST true true', 'free delivery, and the items and tax don''t move');
select is(public.quote_same_day_with_code(public.t_user(1), public.t_address(), public.cart(), false, public.near(), 'half') ->> 'delivery_off_cents', (select round((q ->> 'delivery_cents')::int / 2.0)::int::text from q0), 'or half of it');
select is(public.quote_same_day_with_code(public.t_user(1), public.t_address(), public.cart(), false, public.near(), 'wash') ->> 'code_say', 'That code is for laundry.', 'one that''s only for laundry says so');
select is(public.quote_same_day_with_code(public.t_user(1), public.t_address(), public.cart(), false, public.near(), 'wash') ->> 'total_cents', (select q ->> 'total_cents' from q0), 'and the price is the usual one');
select throws_ok($$ select public.open_same_day_order_with_code(public.t_user(1), public.t_address(), public.cart(), (select (q ->> 'hold_cents')::int from q0), public.rq(5), false, public.near(), 'coast') $$, 'P0001', 'The price changed', 'the hold has to be what the code comes to');
create temporary table s1 as select public.open_same_day_order_with_code(public.t_user(1), public.t_address(), public.cart(), (select (q ->> 'hold_cents')::int from q1), public.rq(5), false, public.near(), 'coast') as r;
select is((select o.delivery_cents || ' ' || o.promo_code || ' ' || (p.held_cents = private.shop_due(o)) || ' ' || (p.held_cents = (s1.r ->> 'held_cents')::int) from s1 join public.shop_orders o on o.id = (s1.r ->> 'order_id')::uuid join private.shop_payments p on p.order_id = o.id), '0 P15-COAST true true', 'the order, the hold, and the answer agree');
select is(public.open_same_day_order_with_code(public.t_user(1), public.t_address(), public.cart(), (select (q ->> 'hold_cents')::int from q1), public.rq(5), false, public.near(), 'coast') ->> 'order_id', (select r ->> 'order_id' from s1), 'a second tap is the same order');
select is(public.quote_same_day_with_code(public.t_user(1), public.t_address(), public.cart(), false, public.near(), 'coast') ->> 'code_say', 'You already used that code.', 'once each');
select is(private.code_uses('COAST', 'P15-COAST', null, null), 2, 'and it counts toward the same limit');
update public.shop_orders set state = 'canceled', end_reason = 'customer', closed_at = now() where id = (select (r ->> 'order_id')::uuid from s1);
select is(private.code_uses('COAST', 'P15-COAST', null, null), 1, 'until it''s canceled');
select public.t_as(3); set local role authenticated;
select is((select (c ->> 'uses') || ' ' || (c ->> 'store_uses') || ' ' || (c ->> 'delivery_percent') from jsonb_array_elements(public.partner_report() -> 'codes') c where c ->> 'code' = 'COAST'), '1 0 100', 'the report has both kinds');
reset role;

-- ── Every bag, at every hand-off ──
select public.t_server();
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) select ('b1340000-0000-4000-8000-00000000000' || n)::uuid, public.t_user(n), case n when 1 then public.t_address() else 'a5500000-0000-4000-8000-0000000000bb' end, 'scheduled', 2, o.at from generate_series(1, 2) n, (select (min(d::date) + time '10:00') at time zone 'America/Los_Angeles' as at from generate_series(current_date + 1, current_date + 8, interval '1 day') d where extract(dow from d) = (select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660')) o;
create function public.ord(p int) returns uuid language sql immutable as $$ select ('b1340000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.tag(p int, n int) returns text language sql stable security definer as $$ select b.tag_id from public.bags b where b.order_id = public.ord(p) and b.seq = n $$;
create function public.st(p int, k text) returns uuid language sql stable security definer as $$ select s.id from public.stops s where s.order_id = public.ord(p) and s.kind = k::public.stop_kind $$;
update public.stops set assigned_driver_id = public.t_user(4), accepted_at = now(), service_date = (now() at time zone 'America/Los_Angeles')::date, seq = right(order_id::text, 1)::int * 2 + (kind = 'laundry_return')::int + 100 where order_id in (public.ord(1), public.ord(2));
select public.t_as(4); set local role authenticated;
select throws_ok($$ update public.bags set custody = 'picked_up' where tag_id = public.tag(1, 1) $$, 'P0001', 'Scan the bag at its stop.', 'a driver can''t say they have a bag without scanning it');
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_pickup'), public.tag(2, 1)) $$, 'P0001', 'That bag is not on this order', 'the neighbor''s bag is refused at the door');
insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_pickup'), public.tag(1, 1));
select throws_ok($$ update public.stops set status = 'completed' where id = public.st(1, 'laundry_pickup') $$, 'P0001', null, 'and one bag of two doesn''t finish a pickup');
insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_pickup'), public.tag(1, 2)), (public.st(2, 'laundry_pickup'), public.tag(2, 1)), (public.st(2, 'laundry_pickup'), public.tag(2, 2));
update public.stops set status = 'completed' where id in (public.st(1, 'laundry_pickup'), public.st(2, 'laundry_pickup'));
select throws_ok($$ update public.bags set custody = 'at_washhq' where tag_id = public.tag(1, 1) $$, 'P0001', null, 'WashHQ scans it in, not the driver');
select throws_ok($$ select public.load_bag(public.tag(1, 1)) $$, 'P0001', 'That bag isn''t clean yet. Ask WashHQ.', 'a bag that isn''t washed doesn''t go back');
reset role; select public.t_server();
do $$ declare c text; begin foreach c in array array['at_washhq', 'counted', 'washing', 'ready'] loop update public.bags set custody = c::public.bag_custody where order_id in (public.ord(1), public.ord(2)); end loop; end $$;
select public.sw('bag_checks');
select public.t_as(4); set local role authenticated;
select throws_ok($$ update public.stops set status = 'enroute' where id = public.st(1, 'laundry_return') $$, 'P0001', 'Scan every bag for this stop into your car first.', 'a driver doesn''t leave for a door without its bags');
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_return'), public.tag(1, 1)) $$, 'P0001', 'Scan every bag for this stop into your car first.', 'or scan at the door what was never loaded');
select is((select (v ->> 'name') || ' ' || (v ->> 'loaded') || '/' || (v ->> 'total') || ' ' || (v ->> 'stop_id' = public.st(1, 'laundry_return')::text) from (select public.load_bag(lower(public.tag(1, 1))) as v) x), 'Person 1 1/2 true', 'each scan says whose it is');
select is(public.load_bag(public.tag(1, 1)) ->> 'loaded', '1', 'twice is once');
select throws_ok($$ update public.stops set status = 'enroute' where id = public.st(1, 'laundry_return') $$, 'P0001', null, 'one of two isn''t all');
select public.load_bag(public.tag(1, 2));
select lives_ok($$ update public.stops set status = 'enroute' where id = public.st(1, 'laundry_return') $$, 'both are');
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_return'), public.tag(2, 1)) $$, 'P0001', 'That bag is not on this order', 'at the door, the neighbor''s bag is still refused');
select is(jsonb_array_length(public.my_loads() -> 'loads') || ' ' || (public.my_loads() ->> 'on'), '2 true', 'the phone can show what''s in the car');
reset role;
select public.t_as(5); set local role authenticated;
select throws_ok($$ select public.load_bag(public.tag(2, 1)) $$, 'P0001', 'That bag isn''t on your route. Leave it at WashHQ.', 'another driver can''t take it');
select is(jsonb_array_length(public.my_loads() -> 'loads'), 0, 'or see what this one has');
reset role;
-- Moved to another driver after loading. They have to put it in their own car.
select public.t_as(4); set local role authenticated; select public.load_bag(public.tag(2, 1)), public.load_bag(public.tag(2, 2)); reset role; select public.t_server();
update public.stops set assigned_driver_id = public.t_user(5), accepted_at = now() where id = public.st(2, 'laundry_return');
select public.t_as(5); set local role authenticated;
select throws_ok($$ update public.stops set status = 'enroute' where id = public.st(2, 'laundry_return') $$, 'P0001', 'Scan every bag for this stop into your car first.', 'a new driver loads them again');
select lives_ok($$ update public.stops set status = 'exception', exception = 'wrong_bag_count' where id = public.st(2, 'laundry_return') $$, 'or says what''s wrong, which is never blocked');
reset role;

-- ── Help that knows the order ──
select public.t_as(1); set local role authenticated;
select is(public.my_switches(), '{"order_help": false, "partner_codes": true}', 'the app knows what''s on');
select is(public.order_help(public.ord(1)), '{"on": false}', 'off');
select throws_ok($$ select public.ask_order_help(public.ord(1), 'laundry', 'Is my shirt in there?', public.rq(6)) $$, 'P0001', 'This isn''t open yet. Call us.', 'and nothing goes through');
reset role; select public.sw('order_help');
select public.t_as(1); set local role authenticated;
select is((public.order_help(public.ord(1)) ->> 'gate') || ' ' || (public.order_help(public.ord(1)) ->> 'items'), 'true false', 'a driver is still to come, and there''s nothing from a store');
select is(public.order_help(public.ord(2)) ->> 'found', 'false', 'someone else''s order isn''t there');
select throws_ok($$ select public.ask_order_help(public.ord(2), 'laundry', 'Whose is this?', public.rq(6)) $$, '42501', null, 'or theirs to ask about');
create temporary table h1 as select public.ask_order_help(public.ord(1), 'laundry', '  Is my shirt in there?  ', public.rq(6)) as id;
select is(public.ask_order_help(public.ord(1), 'laundry', 'Is my shirt in there?', public.rq(6)), (select id from h1), 'sent twice is asked once');
select lives_ok($$ select public.change_order_gate(public.ord(1), ' 88 99 ') $$, 'a new gate code');
select throws_ok($$ select public.change_order_gate(public.ord(2), '1') $$, '42501', null, 'not for the neighbor');
select throws_ok($$ select public.answer_order_help((select id from h1), 'Yes') $$, '42501', null, 'only we answer');
select throws_ok($$ select public.room_context() $$, '42501', null, 'and only we see the rest');
reset role;
select is((select string_agg(coalesce(notes, '-'), '|') from public.stops where id = public.st(1, 'laundry_return')), 'Gate code 88 99', 'the stop still to come has it');
select is((select notes from public.stops where id = public.st(1, 'laundry_pickup')), null, 'the finished one doesn''t');
select is((select count(*)::int from public.notifications where user_id = public.t_user(4) and title = 'A new gate code' and body !~ '88'), 1, 'the driver hears, without the code on a lock screen');
select is((select topic || ' ' || status || ' ' || (details !~ '88') from public.claims where topic = 'gate'), 'gate resolved true', 'we have a record, without the code');
select is((select count(*)::int from private.report_emails e join public.claims c on c.id = e.claim_id where c.topic = 'gate'), 0, 'and no email about it');
select is((select count(*)::int from public.notifications where user_id = public.t_user(3) and url = '/room' and title = 'A question about laundry'), 1, 'the war room hears about the question');
grant select on h1 to authenticated;
select public.t_as(3); set local role authenticated;
select is((select (c ->> 'topic') || ' ' || (c ->> 'bags') || ' ' || jsonb_array_length(c -> 'stops') || ' ' || (c ->> 'address') || ' ' || (c::text !~ '88 99') from jsonb_array_elements(public.room_context()) c where c ->> 'id' = (select id::text from h1)), 'laundry 2 2 1 Demand St, 92660 true', 'with the order beside it, and no gate code');
select lives_ok($$ select public.answer_order_help((select id from h1), 'Yes, it is.') $$, 'we answer');
select throws_ok($$ select public.answer_order_help((select id from h1), 'Me too') $$, 'P0001', 'Someone already answered this one.', 'once');
reset role;
select is((select body || ' ' || url from public.notifications where user_id = public.t_user(1) and title = 'We answered your question'), 'Yes, it is. /help/' || public.ord(1), 'and it goes to their phone');
select public.t_as(1); set local role authenticated;
select is(public.order_help(public.ord(1)) #>> '{asked,1,answer}', 'Yes, it is.', 'and stays with the order');
reset role;

-- ── Undo and redo ──
delete from public.claims where topic is not null;
\ir 0134_rollback_body.sqlinc
select hasnt_function('public', 'load_bag', 'undone');
select hasnt_column('public', 'jobs', 'promo_code', 'and its columns');
select has_function('private', 'partner_code_check', array['text', 'uuid', 'uuid', 'boolean'], 'the codes from before still work');
\ir 0134_apply_body.sqlinc
\ir 0134_apply_body.sqlinc
select has_function('public', 'load_bag', 'and done twice');
select * from finish();
rollback;
