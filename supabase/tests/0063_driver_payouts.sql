-- pgTAP for migration 0063. Local database only. The Stripe side is in
-- packages/utils/src/driverPayouts.test.ts and qa/on-demand/payments-e2e.mjs.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
select pg_advisory_xact_lock(hashtextextended('dispatch_tick', 0));
update public.app_settings set value = value || '{"enabled": true, "driver_offers": "live"}' where key = 'on_demand';
update public.app_settings set value = '{"mode": "off"}' where key = 'driver_payouts';
delete from public.driver_locations;

select is(private.pay_week_start('2027-01-10 23:59-08'), '2027-01-04 00:00-08'::timestamptz, 'Sunday night is still last Monday''s week');
select is(private.pay_week_start('2027-01-11 00:00-08'), '2027-01-11 00:00-08'::timestamptz, 'Monday starts a new one');
select is(private.pay_week_start('2027-03-15 12:00-07'), '2027-03-15 00:00-07'::timestamptz, 'on California time after the clocks change');

-- ── A trip earns when its stop is finished ─────────────────
create temporary table j as select (public.t_open()).id;
create temporary table h as select * from public.start_job_hold((select id from j));
select public.attach_job_charge((select id from h), 'pi_63');
select public.job_hold_placed('pi_63', (select amount_cents from h), 'pm_a');
select public.t_as(4);
select public.go_online();
select public.heartbeat(33.622, -117.87);
select public.t_server();
select public.dispatch_tick();
select public.t_as(4);
select ok((public.accept_offer((select id from public.job_offers where job_id = (select id from j) and state = 'open')) ->> 'ok')::boolean, 'a driver takes a trip');
set local role authenticated;
select is(public.my_pay() ->> 'owed_cents', '0', 'nothing is earned for saying yes');
reset role;
select public.t_server();
create temporary table o as select order_id as id from public.jobs where id = (select id from j);
grant select on o, j to authenticated;
update public.bags set custody = 'picked_up' where order_id = (select id from o);
update public.stops set status = 'completed' where order_id = (select id from o) and kind = 'laundry_pickup';
create temporary table pay as select pay_cents as cents from public.job_offers where job_id = (select id from j) and state = 'accepted';
grant select on pay to authenticated;
select public.t_as(4);
set local role authenticated;
select is((public.my_pay() ->> 'owed_cents')::int, (select cents from pay), 'finishing the stop earns the trip');
select is((public.my_pay() ->> 'owed_cents')::int, (select cents from pay), 'once, however often they look');
select is((public.my_pay() ->> 'due_cents')::int, 0, 'this week''s pay goes out after Monday');
select is((select cents::int || ' ' || trips from public.my_trip_pay(private_today, private_today)) , (select cents || ' 1' from pay), 'and it shows under today')
  from (select (now() at time zone 'America/Los_Angeles')::date as private_today) d;
select throws_ok($$ select * from private.driver_ledger $$, '42501', null, 'the ledger is read only through their own screen');
select throws_ok($$ select * from public.claim_driver_payouts(false) $$, '42501', null, 'nobody pays themselves');
select throws_ok($$ select public.finish_driver_payout(gen_random_uuid(), 1, 'tr') $$, '42501', null, 'or says they were');
select throws_ok($$ select public.save_payout_account(auth.uid(), true, 'acct_mine', true, false) $$, '42501', null, 'or points pay somewhere');
select throws_ok($$ select public.owed_to_drivers_cents() $$, '42501', null, 'the total is for admins');
reset role;
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.my_pay() $$, 'Only drivers have pay', 'a customer has no pay screen');
reset role;

-- ── Tips and cancel fees ───────────────────────────────────
select public.t_server();
insert into public.orders (id, user_id, stage, bag_count, scheduled_for, tip_cents, tip_status, tip_charged_at) values
  ('b6300000-0000-4000-8000-000000000001', public.t_user(2), 'delivered', 1, now(), 500, 'charged', now() - interval '20 days'),
  ('b6300000-0000-4000-8000-000000000002', public.t_user(2), 'delivered', 1, now(), 0, 'pending', null);
update public.orders set pending_tip_cents = 700 where id = 'b6300000-0000-4000-8000-000000000002';
update public.stops set assigned_driver_id = public.t_user(5), status = 'completed', completed_at = now() - interval '21 days', seq = 90 + right(order_id::text, 1)::int where order_id::text like 'b6300000-%' and kind = 'laundry_return';
insert into public.jobs (id, mode, state, user_id, driver_id, zip, lat, lng, bags, bag_cents, client_request_id, cancel_fee_cents, ended_at) values
  ('d6300000-0000-4000-8000-000000000001', 'on_demand', 'canceled', public.t_user(2), public.t_user(5), '92660', 33.62, -117.87, 2, 1300, gen_random_uuid(), 600, now() - interval '20 days'),
  ('d6300000-0000-4000-8000-000000000002', 'on_demand', 'canceled', public.t_user(2), public.t_user(5), '92660', 33.62, -117.87, 2, 1300, gen_random_uuid(), 600, now() - interval '20 days');
insert into public.job_charges (job_id, kind, status, amount_cents, captured_cents, stripe_payment_intent_id) values
  ('d6300000-0000-4000-8000-000000000001', 'hold', 'captured', 2799, 600, 'pi_631'),
  ('d6300000-0000-4000-8000-000000000002', 'hold', 'released', 2799, 0, 'pi_632');
select private.post_earnings();
select results_eq($$ select kind, amount_cents from private.driver_ledger where driver_id = public.t_user(5) order by 1 $$, $$ values ('cancel_fee', 600), ('tip', 500) $$,
  'all of a paid tip and a paid cancel fee. Not a tip still waiting, or a fee the card never paid');

-- ── Paying ─────────────────────────────────────────────────
select is_empty($$ select * from public.claim_driver_payouts(false) $$, 'off means nobody is paid');
update public.app_settings set value = '{"mode": "test"}' where key = 'driver_payouts';
select is_empty($$ select * from public.claim_driver_payouts(true) $$, 'a live key can''t run the test switch');
select is_empty($$ select * from public.claim_driver_payouts(false) $$, 'and nobody is paid without a Stripe account');
select is(public.save_payout_account(public.t_user(5), false, 'acct_5', false, true), 'acct_5', 'a driver starts setup');
select is(public.save_payout_account(public.t_user(5), false, 'acct_other', true, false), 'acct_5', 'a second account at the same moment doesn''t replace it');
select is_empty($$ select * from public.claim_driver_payouts(false) $$, 'or before Stripe says it''s ready');
select is(public.driver_payouts_tick(), 'not set up', 'the morning job says when it has no address');
select public.save_payout_account(public.t_user(5), false, 'acct_5', true, false);
select public.save_payout_account(public.t_user(4), false, 'acct_4', true, false);
create temporary table p as select * from public.claim_driver_payouts(false);
select results_eq($$ select account, cents, attempt from p $$, $$ values ('acct_5', 1100, 1) $$, 'one payout for all of it. This week''s trip waits');
select is_empty($$ select * from public.claim_driver_payouts(false) $$, 'asking again at the same time gets nothing');
select throws_ok($$ update private.driver_ledger set amount_cents = 1 $$, '42501', null, 'an amount never changes');
select throws_ok($$ delete from private.driver_ledger $$, '42501', null, 'or disappears');

select public.finish_driver_payout((select payout_id from p), 1, null, 'Insufficient funds');
select is((select status || ' ' || failure from private.driver_payouts where id = (select payout_id from p)), 'failed Insufficient funds', 'a failed one says why');
select is((select count(*)::int from private.backend_errors where source = 'driver-payout' and context ->> 'payout' = (select payout_id::text from p)), 1, 'and tells someone');
select results_eq($$ select payout_id, attempt from public.claim_driver_payouts(false) $$, $$ select payout_id, 2 from p $$, 'the next day it''s the same payout, as a new try');
select public.finish_driver_payout((select payout_id from p), 1, null, 'old news');
select is((select status from private.driver_payouts where id = (select payout_id from p)), 'new', 'late news about the first try changes nothing');
select public.finish_driver_payout((select payout_id from p), 2, 'tr_1');
select public.finish_driver_payout((select payout_id from p), 2, 'tr_1');
select is((select status || ' ' || stripe_transfer_id from private.driver_payouts where id = (select payout_id from p)), 'sent tr_1', 'then it goes');
select is((select count(*) || ' ' || max(title) from public.notifications where user_id = public.t_user(5)), '1 You''ve been paid $11.00', 'and they hear once');
select is_empty($$ select * from public.claim_driver_payouts(false) $$, 'a sent one is finished');
select is(public.driver_payouts_tick(), 'nothing due', 'so the morning job calls nobody');

select public.t_as(5);
set local role authenticated;
select is((select jsonb_build_object('owed', x -> 'owed_cents', 'mode', x -> 'mode', 'ready', x -> 'account' -> 'ready', 'n', jsonb_array_length(x -> 'payouts'), 'c', x -> 'payouts' -> 0 -> 'cents', 'i', x -> 'payouts' -> 0 -> 'items') from public.my_pay() x),
  '{"owed": 0, "mode": "test", "ready": true, "n": 1, "c": 1100, "i": 2}'::jsonb, 'the driver sees it all');
reset role;
select public.t_as(3);
set local role authenticated;
select cmp_ok(public.owed_to_drivers_cents(), '>=', (select cents::bigint from pay), 'an admin sees what''s still owed');
reset role;

-- ── Leaving ────────────────────────────────────────────────
select public.t_server();
update public.orders set tip_cents = 300, tip_status = 'charged', tip_charged_at = now() where id = 'b6300000-0000-4000-8000-000000000002';
delete from public.profiles where id = public.t_user(5);
select is((select sum(amount_cents)::int from private.driver_ledger where driver_id = public.t_user(5) and payout_id is null), 300, 'a driver who leaves is still owed what they earned');
select is((select stripe_account_id from private.driver_payout_accounts where driver_id = public.t_user(5)), 'acct_5', 'and it still has somewhere to go');

select * from finish();
rollback;
