-- pgTAP for migration 0106. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

select is(public.payment_guard(), false, 'the switch starts off');
select is(public.check_payment_guard(public.t_user(1), 'promo', 'WELCOME15') ->> 'code', 'off', 'a promo check does nothing while the switch is off');
select is(public.card_failures_blocked(public.t_user(1)), false, 'card failures are not blocked while the switch is off');
select is(public.stale_holds_tick(), 'off', 'the stale-hold timer does nothing while the switch is off');
select is((select count(*)::int from public.claim_stale_holds(5)), 0, 'nothing is claimed while the switch is off');

update public.app_settings set value = value || '{"enabled": true, "promo_attempts": 2, "duplicate_seconds": 20, "card_failures": 2, "stale_hold_minutes": 30}' where key = 'payment_guard';
select is(public.payment_guard(), true, 'the switch can be turned on');

select is(public.check_payment_guard(public.t_user(1), 'promo', 'AAAA') ->> 'code', 'ok', 'the first promo try is allowed');
select is(public.check_payment_guard(public.t_user(1), 'promo', 'AAAA') ->> 'code', 'repeat', 'the same promo try is not a new attempt');
select is(public.check_payment_guard(public.t_user(1), 'promo', 'BBBB') ->> 'code', 'ok', 'the second promo try is allowed');
select is(public.check_payment_guard(public.t_user(1), 'promo', 'CCCC') ->> 'code', 'promo_velocity', 'the next promo try is refused');

select is(public.check_payment_guard(public.t_user(1), 'order', 'req-1') ->> 'code', 'ok', 'the first order is allowed');
select is(public.check_payment_guard(public.t_user(1), 'order', 'req-1') ->> 'code', 'repeat', 'the same order retry is allowed');
select is(public.check_payment_guard(public.t_user(1), 'order', 'req-2') ->> 'code', 'duplicate_order', 'a second order inside the window is refused');

select public.record_card_failure(public.t_user(1), 'pi_one');
select public.record_card_failure(public.t_user(1), 'pi_one');
select is(public.card_failures_blocked(public.t_user(1)), false, 'one card failure, recorded twice, is still one');
select public.record_card_failure(public.t_user(1), 'pi_two');
select is(public.card_failures_blocked(public.t_user(1)), true, 'the configured number of card failures blocks the next charge');

select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.check_payment_guard(public.t_user(1), 'promo', 'ZZZZ') $$, '42501', null, 'a customer cannot run the server check');
select throws_ok($$ select * from public.claim_stale_holds(1) $$, '42501', null, 'or claim a hold');
select is(public.note_promo_attempt('DDDD') ->> 'code', 'promo_velocity', 'a signed-in promo check uses the same limit');
reset role;

-- A stale unconfirmed hold is claimed once, then finished once.
-- The promo check above left the session signed in. Address and job writes need the server.
select public.t_server();
update public.app_settings set value = value || '{"enabled": true, "driver_offers": "live"}' where key = 'on_demand';
update public.on_demand_areas set opens = '00:00', closes = '24:00' where zip = '92660';
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng)
  values ('a5500000-0000-4000-8000-0000000000ab', public.t_user(2), 'Home', '2 Demand St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
create temporary table stale_job as select (public.open_job(public.t_user(2), 'a5500000-0000-4000-8000-0000000000ab', 2, 1300,
  1300 + 1499 + (public.on_demand_status('a5500000-0000-4000-8000-0000000000ab') ->> 'night_fee_cents')::int,
  'c5500000-0000-4000-8000-000000000106', 'leave_at_door', 'Buzz 12', 'scheduled')).id;
create temporary table stale_hold as select * from public.start_job_hold((select id from stale_job));
select public.attach_job_charge((select id from stale_hold), 'pi_stale_106');
update public.jobs set created_at = now() - interval '2 hours' where id = (select id from stale_job);
select is((select count(*)::int from public.claim_stale_holds(5)), 1, 'an abandoned hold is claimed');
select is((select count(*)::int from public.claim_stale_holds(5)), 0, 'the same hold is not claimed again while the lease is open');
select is(public.finish_stale_hold('pi_stale_106', 'cancel'), 'released', 'finishing releases the hold');
select is((select status from public.job_charges where id = (select id from stale_hold)), 'released', 'the hold row is released');
select is(public.finish_stale_hold('pi_stale_106', 'cancel'), 'duplicate', 'finishing again does nothing');

select public.t_as(2);
set local role authenticated;
select is(public.note_promo_attempt('EEEE') ->> 'code', 'ok', 'another customer has their own promo count');
reset role;

select * from finish();
rollback;
