-- pgTAP for migration 0132. Local database only, with made-up people, orders, and pay.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.tod() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
create function public.d(n int default 0) returns date language sql stable security definer as $$ select private.pay_period_start(public.tod()) - 14 + n $$;
create function public.t(n int, at time) returns timestamptz language sql stable as $$ select (public.d(n) + at) at time zone 'America/Los_Angeles' $$;
create function public.a() returns uuid language sql immutable as $$ select 'b1320000-0000-4000-8000-000000000001'::uuid $$;
create function public.s() returns uuid language sql immutable as $$ select 'd1320000-0000-4000-8000-000000000001'::uuid $$;
create function public.p(p_id uuid) returns jsonb language sql stable security definer as $$ select to_jsonb(q) from private.order_profit(public.d(), public.tod()) q where q.order_id = p_id $$;
create function public.bal(p_account text) returns bigint language sql stable security definer as $$ select coalesce(sum(debit - credit), 0)::bigint from private.book_lines(public.d(), public.tod()) where account = p_account $$;

-- ── Off, and who can see it ──
select is((select value from public.app_settings where key = 'books'), '{"starts": null, "enabled": false, "testers": []}'::jsonb, 'it ships off, and everything is test money');
select public.t_as(4); set local role authenticated;
select throws_ok($$ select public.money_board(public.tod()) $$, '42501', null, 'a driver doesn''t see the books');
select throws_ok($$ select public.money_export(public.tod(), 'orders') $$, '42501', null, 'or take a file');
select throws_ok($$ select public.driver_tax_year(2026) $$, '42501', null, 'or read what others were paid');
select throws_ok($$ select public.save_costs(public.tod(), 1, null, null, 'x y') $$, '42501', null, 'or set a cost');
select throws_ok($$ select public.start_books(public.tod()) $$, '42501', null, 'or say when it began');
select throws_ok($$ select * from private.stripe_facts $$, '42501', null, 'and Stripe''s facts stay on the server');
reset role;

-- ── A wash, and a store order that came home with it ──
select public.t_server();
insert into private.driver_pay_rules (effective_from, laundry_stop_cents, store_stop_cents, bundled_store_cents, mile_cents) values (public.d(), 400, 400, 300, 38);
update public.app_settings set value = value || '{"enabled": true}' where key = 'driver_pay';
select public.t_scheduled(public.a());
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status) values ('c1320000-0000-4000-8000-000000000001', 'target', 'Target Test', 'other', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.87, 'draft');
set local session_replication_role = replica;
delete from public.stops where order_id = public.a();
update public.orders set stage = 'delivered', bag_count = 2, counted_at = public.t(1, '15:00'), amount_cents = 1105, promo_code = 'WELCOME15', paid = true, payment_status = 'charged', tip_cents = 500, tip_status = 'charged', tip_charged_at = public.t(3, '18:00'), stripe_payment_intent_id = 'pi_wash', stripe_tip_payment_intent_id = 'pi_tip' where id = public.a();
insert into public.payments (order_id, stripe_payment_intent_id, status, amount_cents, finished_at) values (public.a(), 'pi_wash', 'succeeded', 1105, public.t(1, '15:01')), (public.a(), 'pi_no', 'failed', 1105, public.t(1, '15:00'));
insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, final_items_cents, final_tax_cents, kind, state, delivery, placed_at, closed_at, delivered_at, laundry_order_id) values
  (public.s(), public.t_user(1), gen_random_uuid(), '92660', 4100, 399, 775, 318, 4000, 310, 'same_day', 'confirmed', 'delivered', public.t(3, '9:00'), public.t(3, '10:00'), public.t(3, '17:00'), public.a());
insert into public.shop_order_stores (order_id, store_id, store_name, state, commission_bps, receipt_cents, receipt_tax_cents) values (public.s(), 'c1320000-0000-4000-8000-000000000001', 'Target', 'confirmed', 0, 4000, 310);
insert into public.shop_order_items (order_id, store_id, name, price_cents, qty, confirmed_qty, line_cents) values (public.s(), 'c1320000-0000-4000-8000-000000000001', 'Mug', 2000, 2, 2, 4000);
insert into private.shop_payments (order_id, status, held_cents, captured_cents, stripe_payment_intent_id) values (public.s(), 'captured', 5500, 4709, 'pi_store');
insert into public.stops (id, service_date, seq, kind, status, assigned_driver_id, order_id, shop_order_id, address_line, lat, lng, accepted_at, completed_at) values
  ('e1320000-0000-4000-8000-000000000001', public.d(1), 1, 'laundry_pickup', 'completed', public.t_user(4), public.a(), null, 'a', 33.62, -117.87, public.t(1, '9:00'), public.t(1, '10:00')),
  ('e1320000-0000-4000-8000-000000000002', public.d(3), 1, 'retail_store_pickup', 'completed', public.t_user(4), null, public.s(), 'b', 33.62, -117.87, public.t(3, '15:00'), public.t(3, '15:30')),
  ('e1320000-0000-4000-8000-000000000003', public.d(3), 2, 'laundry_return', 'completed', public.t_user(4), public.a(), null, 'a', 33.62, -117.87, public.t(3, '15:00'), public.t(3, '17:00')),
  ('e1320000-0000-4000-8000-000000000004', public.d(3), 3, 'retail_dropoff', 'completed', public.t_user(4), null, public.s(), 'a', 33.62, -117.87, public.t(3, '15:00'), public.t(3, '17:00'));
insert into public.driver_shifts (driver_id, started_at, ended_at) values (public.t_user(4), public.t(1, '8:30'), public.t(1, '14:00')), (public.t_user(4), public.t(3, '14:30'), public.t(3, '18:00'));
insert into private.driver_miles values (public.t_user(4), public.t(1, '9:30'), 5), (public.t_user(4), public.t(3, '15:30'), 10);
set local session_replication_role = origin;
select private.post_earnings();

select is(public.p(public.a()) -> 'missing', '["wash_cost", "stripe_fee"]'::jsonb, 'what we don''t know is named');
select is(public.p(public.a()) ->> 'margin_cents', null, 'and there''s no profit made up around it');
select is(public.p(public.s()) -> 'missing', '["stripe_fee"]'::jsonb, 'a store order has nothing to wash');

select public.t_as(3); set local role authenticated;
select throws_ok($$ select public.save_costs(public.tod(), 100, 290, null, 'Stripe') $$, '22023', 'Check Stripe''s rate. It''s a percent and a few cents.', 'half a rate isn''t one');
select throws_ok($$ select public.save_costs(public.tod(), 100, 290, 30, '') $$, '22023', 'Say where the numbers came from.', 'a cost says where it came from');
select lives_ok($$ select public.save_costs(public.d(), 210, 290, 30, 'Test invoice') $$, 'an admin sets what a wash costs, and Stripe''s rate');
reset role;

insert into public.economics_cost_assumptions (effective_on, notes) values (public.d(1), 'A later row with nothing in it');
select is((select wash_cost_per_bag_cents || ' ' || stripe_fee_bps from private.cost_on(public.tod())), '210 290', 'a later row that leaves one blank doesn''t erase it');

-- 2 bags is $13.00, less $1.95. Stripe keeps $0.62 of the wash and $0.45 of the tip.
select is((select jsonb_object_agg(key, value) from jsonb_each(public.p(public.a())) where key in ('laundry_cents', 'discount_cents', 'discount_kind', 'service_cents', 'charged_cents', 'tip_cents', 'store_items_cents', 'stripe_cents', 'stripe_exact', 'wash_cents', 'stops', 'missing')),
  '{"laundry_cents": 1300, "discount_cents": 195, "discount_kind": "promo", "service_cents": 1105, "charged_cents": 1105, "tip_cents": 500, "store_items_cents": 0, "stripe_cents": 107, "stripe_exact": false, "wash_cents": 420, "stops": 2, "missing": []}'::jsonb, 'the wash, line by line. A tip isn''t ours, but its fee is');
select is((select jsonb_object_agg(key, value) from jsonb_each(public.p(public.s())) where key in ('service_cents', 'delivery_cents', 'store_items_cents', 'store_tax_cents', 'receipts_cents', 'charged_cents', 'stripe_cents', 'wash_cents', 'riding', 'missing')),
  '{"service_cents": 399, "delivery_cents": 399, "store_items_cents": 4000, "store_tax_cents": 310, "receipts_cents": 4310, "charged_cents": 4709, "stripe_cents": 167, "wash_cents": 0, "riding": true, "missing": []}'::jsonb, 'of a $47.09 charge, $3.99 is ours. The rest is the store''s');
select is((select sum(driver_cents + prop22_cents)::bigint from private.order_profit(public.d(), public.tod())), (select sum(amount_cents)::bigint from private.driver_ledger where kind <> 'tip'), 'every cent a driver earned is on an order, once');
select is((public.p(public.a()) ->> 'margin_cents')::int, 1105 - 107 - 420 - (public.p(public.a()) ->> 'driver_cents')::int - (public.p(public.a()) ->> 'prop22_cents')::int, 'and the profit is what''s left');
select cmp_ok((public.p(public.a()) ->> 'prop22_cents')::int, '>', 0, 'the guarantee is a cost of the orders that caused it');
select is((select sum(driver_cents)::bigint from private.route_profit(public.d(), public.tod())), (select sum(amount_cents)::bigint from private.driver_ledger where kind <> 'tip'), 'the routes add up to the same pay');
select is((select string_agg((day - public.d()) || ':' || stops || ':' || dual, ' ' order by day) from private.route_profit(public.d(), public.tod())), '1:1:false 3:3:true', 'the second day carried both');
select ok((select abs((select sum(margin_cents) from private.route_profit(public.d(), public.tod())) - (select sum(margin_cents) from private.order_profit(public.d(), public.tod()))) <= 2), 'and what the routes made is what the orders made');

-- Stripe's own number replaces the rate.
insert into private.stripe_facts (intent_id, status, amount_cents, received_cents, fee_cents, live) values ('pi_wash', 'succeeded', 1105, 1105, 65, false), ('pi_tip', 'succeeded', 500, 500, 47, false), ('pi_store', 'succeeded', 5500, 4709, 170, false);
select is((public.p(public.a()) ->> 'stripe_cents') || ' ' || (public.p(public.a()) ->> 'stripe_exact'), '112 true', 'to the cent, once Stripe has said');

-- What goes wrong shows.
update public.shop_order_stores set receipt_cents = 4200 where order_id = public.s();
select is((public.p(public.s()) ->> 'margin_cents')::int, 399 - 170 - 200 - (public.p(public.s()) ->> 'driver_cents')::int - (public.p(public.s()) ->> 'prop22_cents')::int, 'paying a store more than we charged is ours to lose');
update public.shop_order_stores set receipt_cents = null, receipt_tax_cents = null where order_id = public.s();
select is(public.p(public.s()) -> 'missing', '["receipt"]'::jsonb, 'no receipt, no profit');
update public.shop_order_stores set receipt_cents = 4000, receipt_tax_cents = 310 where order_id = public.s();
update public.app_settings set value = value || '{"enabled": false}' where key = 'driver_pay';
select ok(public.p(public.a()) -> 'missing' = '[]'::jsonb, 'pay already written down stays, with the switch off');
set local session_replication_role = replica;
delete from private.driver_ledger where source = 'stop:e1320000-0000-4000-8000-000000000001';
set local session_replication_role = origin;
select is(public.p(public.a()) -> 'missing', '["driver_pay"]'::jsonb, 'a stop nobody was paid for is a gap, not free');
update public.app_settings set value = value || '{"enabled": true}' where key = 'driver_pay';
select private.post_earnings();

-- ── The books ──
select is((select count(*)::int from (select event from private.book_lines(public.d(), public.tod()) group by event having sum(debit) <> sum(credit)) q), 0, 'every event''s debits are its credits');
select is(public.bal('Laundry revenue') || ' ' || public.bal('Discounts: promo codes') || ' ' || public.bal('Delivery fees') || ' ' || public.bal('Needs a look'), '-1300 195 -399 0', 'revenue is laundry and delivery');
select is(public.bal('Customer store purchases') || ' ' || public.bal('Purchases card'), '0 -4310', 'what we bought for them cancels out');
select is(public.bal('Tips owed to drivers'), 0::bigint, 'and so does a tip, once it''s the driver''s');
select is(public.bal('Stripe fees'), 282::bigint, 'with Stripe''s real fees');
select is(-public.bal('Owed to drivers'), (select sum(amount_cents)::bigint from private.driver_ledger), 'and all of it owed to the driver');
insert into private.shop_refunds (order_id, cents, note, status, reason, stripe_refund_id, created_at) values (public.s(), 200, 'broken mug', 'succeeded', 'damage', 're_1', public.t(4, '9:00')), (public.s(), 100, 'did not go', 'failed', 'late', null, public.t(4, '9:00'));
select is(public.bal('Refunds: store orders'), 200::bigint, 'a refund that went is in, and one that didn''t isn''t');
update public.shop_orders set amount_refunded = 500 where id = public.s();
select is(public.bal('Refunds: store orders'), 500::bigint, 'one made in Stripe itself is in too');
select is((public.p(public.s()) ->> 'refund_cents')::int, 500, 'and comes off the order');
set local session_replication_role = replica;
update public.orders set amount_cents = 1205 where id = public.a();
set local session_replication_role = origin;
select is(public.p(public.a()) ->> 'service_cents', '1205', 'an order says what it says');
update private.shop_payments set captured_cents = 4800 where order_id = public.s();
select is(public.bal('Needs a look'), -91::bigint, 'a charge that isn''t the sum of its parts is set apart');
select is(public.p(public.s()) -> 'missing', '["price"]'::jsonb, 'and that order shows no profit');
select is((select count(*)::int from (select event from private.book_lines(public.d(), public.tod()) group by event having sum(debit) <> sum(credit)) q), 0, 'the books still balance');
update private.shop_payments set captured_cents = 4709 where order_id = public.s();

-- A pickup now: the hold, then the difference.
insert into public.jobs (id, mode, state, user_id, address_id, zip, lat, lng, bags, handoff, preferences, return_mode, bag_cents, trip_fee_cents, night_fee_cents, client_request_id, order_id) values ('f1320000-0000-4000-8000-000000000001', 'on_demand', 'delivered', public.t_user(2), null, '92660', 33.6, -117.8, 1, 'leave_at_door', '{}', 'scheduled', 700, 1499, 0, gen_random_uuid(), null);
set local session_replication_role = replica;
insert into public.orders (id, user_id, stage, bag_count, scheduled_for, counted_at, amount_cents, paid, payment_status, updated_at) values ('b1320000-0000-4000-8000-000000000002', public.t_user(2), 'delivered', 2, public.t(5, '9:00'), public.t(5, '12:00'), 2799, true, 'charged', public.t(6, '12:00'));
update public.jobs set order_id = 'b1320000-0000-4000-8000-000000000002' where id = 'f1320000-0000-4000-8000-000000000001';
insert into public.job_charges (job_id, kind, status, amount_cents, captured_cents, stripe_payment_intent_id, updated_at) values ('f1320000-0000-4000-8000-000000000001', 'hold', 'captured', 2199, 2199, 'pi_hold', public.t(5, '12:00')), ('f1320000-0000-4000-8000-000000000001', 'difference', 'captured', 600, 600, 'pi_more', public.t(5, '12:01'));
set local session_replication_role = origin;
select is((select jsonb_object_agg(key, value) from jsonb_each(public.p('b1320000-0000-4000-8000-000000000002')) where key in ('laundry_cents', 'trip_cents', 'discount_cents', 'service_cents', 'missing')), '{"laundry_cents": 1300, "trip_cents": 1499, "discount_cents": 0, "service_cents": 2799, "missing": ["driver_pay"]}'::jsonb, 'trips are ours, and are apart from the wash');
select is(public.bal('Trip and night fees') || ' ' || public.bal('Laundry still to collect') || ' ' || public.bal('Needs a look'), '-1499 0 0', 'two charges are one sale');

-- ── Files ──
select public.t_as(3); set local role authenticated;
select is(public.money_board(public.d(3)) ->> 'test', 'true', 'the board says it''s test money');
select is(public.money_board(public.tod()) ->> 'on', 'false', 'and that it''s off');
select ok(jsonb_array_length(public.money_export(public.d(3), 'journal') -> 'rows') > 5 and (select sum((r ->> 'debit_cents')::int) = sum((r ->> 'credit_cents')::int) from jsonb_array_elements(public.money_export(public.d(3), 'journal') -> 'rows') r), 'the journal balances');
select ok(public.money_export(public.d(3), 'orders')::text !~ 'Person|Demand|a5500000|b1320000', 'the order file has nobody in it');
select ok(public.money_export(public.d(3), 'entries')::text !~ 'Person|Demand', 'nor does the entries file');
select throws_ok($$ select public.money_export(public.tod(), 'everything') $$, '22023', null, 'only the files there are');
select throws_ok($$ select public.money_board(public.tod() + 40) $$, '22023', 'Pick a month that''s started.', 'not a month that hasn''t come');
select lives_ok($$ select public.start_books('2026-12-01') $$, 'an admin says when real money began');
select is(public.money_board(public.tod()) ->> 'test', 'false', 'and it isn''t test money after that');
reset role;

-- ── The year ──
select public.t_server();
insert into private.driver_payouts (id, driver_id, live, amount_cents, status, sent_at) values ('a1320000-0000-4000-8000-000000000001', public.t_user(4), true, 199999, 'sent', '2026-12-15 12:00 America/Los_Angeles'), ('a1320000-0000-4000-8000-000000000002', public.t_user(5), true, 200000, 'sent', '2026-12-31 23:59 America/Los_Angeles'),
  ('a1320000-0000-4000-8000-000000000003', public.t_user(5), true, 5000, 'sent', '2027-01-01 00:01 America/Los_Angeles'), ('a1320000-0000-4000-8000-000000000004', public.t_user(4), false, 7000, 'sent', '2026-12-16 12:00 America/Los_Angeles'), ('a1320000-0000-4000-8000-000000000005', public.t_user(4), true, 9000, 'failed', null);
insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at, payout_id) values (public.t_user(5), 'laundry', 170000, 'x:1', '2026-12-20', 'a1320000-0000-4000-8000-000000000002'), (public.t_user(5), 'tip', 30000, 'x:2', '2026-12-20', 'a1320000-0000-4000-8000-000000000002'), (public.t_user(4), 'laundry', 199999, 'x:3', '2026-12-10', 'a1320000-0000-4000-8000-000000000001');
create function public.yr(n int, k text) returns text language sql as $$ select x ->> k from jsonb_array_elements(public.driver_tax_year(2026) -> 'drivers') x where x ->> 'driver_id' = public.t_user(n)::text $$;
select public.t_as(3); set local role authenticated;
select is((public.driver_tax_year(2026) ->> 'limit_cents') || ' ' || (public.driver_tax_year(2026) ->> 'limit_known'), '200000 true', 'the limit for 2026 is $2,000');
select is(public.yr(4, 'needs_form') || ' ' || public.yr(5, 'needs_form'), 'false true', 'a cent under doesn''t need one, and at it does');
select is(public.yr(5, 'paid_cents') || ' ' || public.yr(5, 'tips_cents') || ' ' || public.yr(5, 'pay_cents'), '200000 30000 170000', 'by the day it was paid here, with tips apart');
select is(public.yr(4, 'test_cents'), '7000', 'test money isn''t on it');
select throws_ok($$ select public.driver_tax_year(2031) $$, '22023', null, 'nor is a year that hasn''t come');
reset role;

-- ── Undo and do again ──
\ir 0132_rollback_body.sqlinc
select hasnt_function('public', 'money_board', 'undone');
select hasnt_table('private', 'stripe_facts', 'with its table');
\ir 0132_apply_body.sqlinc
\ir 0132_apply_body.sqlinc
select has_function('public', 'money_board', 'and back, twice');
select is((select value ->> 'enabled' from public.app_settings where key = 'books'), 'false', 'off again');
select * from finish();
rollback;
