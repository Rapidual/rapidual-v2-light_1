-- pgTAP for migration 0058. Local database only. The Stripe side is in
-- packages/utils/src/jobCharge.test.ts and qa/on-demand/payments-e2e.mjs.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
select pg_advisory_xact_lock(hashtextextended('dispatch_tick', 0));
update public.app_settings set value = value || '{"enabled": true, "driver_offers": "live"}' where key = 'on_demand';
create function public.t_total(p_job uuid) returns int language sql as $$ select bag_cents + trip_fee_cents + night_fee_cents from public.jobs where id = p_job $$;

create temporary table j as select (public.t_open()).id;
grant select on j to authenticated;
create temporary table h as select * from public.start_job_hold((select id from j));
select is((select amount_cents from h), (select public.t_total(id) from j), 'the hold is the whole price');
select is((public.start_job_hold((select id from j))).id, (select id from h), 'one hold for each job');
select public.attach_job_charge((select id from h), 'pi_a');
select lives_ok($$ select public.attach_job_charge((select id from h), 'pi_a') $$, 'the same payment twice is fine');
select throws_ok($$ select public.attach_job_charge((select id from h), 'pi_b') $$, 'P0001', 'That charge already has a payment', 'a second payment for one hold is not');
select throws_ok($$ select public.job_hold_placed('pi_a', 100, 'pm_a') $$, 'P0001', 'The hold is for a different amount', 'a hold for the wrong amount starts nothing');
select throws_ok($$ select public.job_hold_placed('pi_zzz', 100, 'pm_a') $$, '22023', 'No job has that hold', 'nor does one we don''t know');
select is((public.job_hold_placed('pi_a', (select amount_cents from h), 'pm_a')).state, 'offering', 'the right one starts the search');
select ok((select capture_before > now() + interval '5 days' from public.job_charges where id = (select id from h)), 'with a deadline, even if Stripe hasn''t said');
select public.job_hold_placed('pi_a', (select amount_cents from h), 'pm_a', now() + interval '30 hours');
select ok((select capture_before < now() + interval '31 hours' from public.job_charges where id = (select id from h)), 'which Stripe''s own date replaces');

-- Nobody signed in can touch any of it.
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select * from public.job_charges $$, '42501', null, 'a customer can''t read Stripe ids');
select is((select count(*)::int from public.job_receipt((select id from j))), 1, 'but can read their receipt');
select throws_ok($$ select public.job_charge_captured('pi_a', 1) $$, '42501', null, 'can''t say they paid');
select throws_ok($$ select public.next_job_charge(gen_random_uuid()) $$, '42501', null, 'or run a charge');
select throws_ok($$ select public.claim_job_holds() $$, '42501', null, 'or release a hold');
reset role;
select public.t_as(2);
set local role authenticated;
select is((select count(*)::int from public.job_receipt((select id from j))), 0, 'and nobody reads someone else''s');
reset role;

-- A driver takes it, through the real tap.
select public.t_as(4);
select public.go_online();
select public.heartbeat(33.622, -117.87);
select public.t_server();
select public.dispatch_tick();
select public.t_as(4);
select ok((public.accept_offer((select id from public.job_offers where job_id = (select id from j) and state = 'open')) ->> 'ok')::boolean, 'a driver accepts');
select public.t_server();
create temporary table o as select order_id as id from public.jobs where id = (select id from j);
select is((select payment_status || ' ' || stripe_payment_method_id from public.orders where id = (select id from o)), 'method_saved pm_a', 'and the customer''s card is on the order, though it was the driver who tapped');
select throws_ok($$ insert into public.payments (order_id, status) values ((select id from o), 'processing') $$, 'P0001', 'An on-demand order is charged through its hold', 'the other ledger is closed to it');
select is(public.next_job_charge((select id from o)) ->> 'action', 'not_counted', 'nothing is due before the count');

-- Counted: 3 bags instead of 2.
select is(public.next_job_charge((select id from o), 3, 1800, 6) ->> 'action', 'capture', 'first the hold');
select is((public.next_job_charge((select id from o), 3, 1800, 6) ->> 'amount_cents')::int, (select amount_cents from h), 'for all of it');
select throws_ok($$ select public.job_charge_captured('pi_a', 999999) $$, 'P0001', 'Stripe took an amount we never asked for', 'more than was held is never written down as normal');
select is(public.job_charge_captured('pi_a', (select amount_cents from h)) ->> 'became_paid', 'false', 'the hold alone doesn''t pay for 3');
select is(public.job_charge_captured('pi_a', (select amount_cents from h)) ->> 'became_paid', 'false', 'and hearing it twice changes nothing');
create temporary table d as select public.next_job_charge((select id from o), 3, 1800, 6) as v;
select is((select v ->> 'action' || ' ' || (v ->> 'amount_cents') from d), 'charge 500', 'then only the $5.00');
select is(public.next_job_charge((select id from o), 3, 1800, 6) ->> 'charge_id', (select v ->> 'charge_id' from d), 'asked again, it''s the same charge');
select public.attach_job_charge((select (v ->> 'charge_id')::uuid from d), 'pi_d');
select public.job_difference_failed((select (v ->> 'charge_id')::uuid from d), 'card_declined');
select is((select payment_status from public.orders where id = (select id from o)), 'payment_needed', 'declined: payment needed');
select isnt(public.next_job_charge((select id from o)) ->> 'charge_id', (select v ->> 'charge_id' from d), 'the next try is a new charge');
select is((public.next_job_charge((select id from o)) ->> 'amount_cents')::int, 500, 'for the same $5.00');

-- WashHQ corrects a wrong count.
select is(public.next_job_charge((select id from o), 1, 700, 7) ->> 'action', 'refund_first', 'a lower count than what was taken needs a person');
select is((select bag_count from public.orders where id = (select id from o)), 3, 'and doesn''t change the order');
select is(public.next_job_charge((select id from o), 2, 1300, 6.5) ->> 'action', 'done', 'back to 2: nothing more is due');
select is((select paid::text || ' ' || payment_status from public.orders where id = (select id from o)), 'true charged', 'so it''s paid');
select is(public.next_job_charge((select id from o), 3, 1800, 6) ->> 'action', 'done', 'and stays that way');

-- ── Holds on pickups that ended ────────────────────────────
insert into public.jobs (id, mode, state, user_id, zip, lat, lng, bags, bag_cents, client_request_id, cancel_fee_cents) values
  ('d5800000-0000-4000-8000-000000000001', 'on_demand', 'canceled', public.t_user(2), '92660', 33.62, -117.87, 2, 1300, gen_random_uuid(), 600),
  ('d5800000-0000-4000-8000-000000000002', 'on_demand', 'expired', public.t_user(2), '92660', 33.62, -117.87, 2, 1300, gen_random_uuid(), null),
  ('d5800000-0000-4000-8000-000000000003', 'on_demand', 'expired', public.t_user(2), '92660', 33.62, -117.87, 2, 1300, gen_random_uuid(), null),
  ('d5800000-0000-4000-8000-000000000004', 'on_demand', 'at_washhq', public.t_user(2), '92660', 33.62, -117.87, 2, 1300, gen_random_uuid(), null);
insert into public.job_charges (job_id, kind, status, amount_cents, stripe_payment_intent_id, capture_before, created_at) values
  ('d5800000-0000-4000-8000-000000000001', 'hold', 'held', 2799, 'pi_1', now() + interval '6 days', now()),
  ('d5800000-0000-4000-8000-000000000002', 'hold', 'new', 2799, 'pi_2', null, now()),
  ('d5800000-0000-4000-8000-000000000003', 'hold', 'new', 2799, null, null, now() - interval '1 hour'),
  ('d5800000-0000-4000-8000-000000000004', 'hold', 'held', 2799, 'pi_4', now() + interval '6 days', now());
select results_eq($$ select intent_id, fee_cents from public.claim_job_holds() order by 1 $$, $$ values ('pi_1'::text, 600), ('pi_2'::text, 0) $$, 'the canceled one keeps its fee, the other gives it all back');
select is((select count(*)::int from public.claim_job_holds()), 0, 'a second run at the same time gets nothing');
select is((select status from public.job_charges where job_id = 'd5800000-0000-4000-8000-000000000003'), 'released', 'one that never reached Stripe is closed');
select is((select status from public.job_charges where job_id = 'd5800000-0000-4000-8000-000000000004'), 'held', 'and one with bags at WashHQ is left alone');
update public.job_charges set leased_until = null;
update private.backend_errors set acknowledged_at = now() where acknowledged_at is null;
select is(public.job_holds_tick(), 'not_configured', 'without its address and secret, the minute job says so');
select is((select count(*)::int from private.backend_errors where source = 'job-holds' and acknowledged_at is null), 1, 'where someone will see it');
select public.job_hold_released(id) from public.job_charges where job_id in ('d5800000-0000-4000-8000-000000000001', 'd5800000-0000-4000-8000-000000000002');
select is(public.job_holds_tick(), 'nothing', 'nothing to give back, nothing to call');
update private.backend_errors set acknowledged_at = now() where acknowledged_at is null;
update public.job_charges set capture_before = now() + interval '20 hours' where stripe_payment_intent_id = 'pi_4';
select public.job_holds_tick();
select ok((select message like '%runs out within 48 hours%' from private.backend_errors where source = 'job-holds' and acknowledged_at is null), 'a hold about to run out raises a flag');

select * from finish();
rollback;
