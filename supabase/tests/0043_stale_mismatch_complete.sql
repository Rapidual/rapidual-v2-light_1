-- P45-19, mismatch half. A stale complete(mismatch) must not move a requeued
-- event from failed back to mismatch, and must not complete an event the next
-- delivery has re-claimed. Event ids are unique per run.

begin;
select plan(8);

select set_config('qa60.mm', 'evt_test_' || gen_random_uuid()::text, true);

select public.claim_stripe_event(current_setting('qa60.mm'), 'payment_intent.succeeded');
select public.record_stripe_mismatch(
  current_setting('qa60.mm'), 'payment_intent.succeeded', 'pi_mm', 'ord_mm', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_owner',
  (select lease from public.stripe_events where id = current_setting('qa60.mm')));
select is(public.complete_stripe_event(current_setting('qa60.mm'), (select lease from public.stripe_events where id = current_setting('qa60.mm')), 'mismatch'),
  true, 'A1 the delivery is stored as a mismatch');
select set_config('qa60.lease', (select lease::text from public.stripe_events where id = current_setting('qa60.mm')), true);
select is(public.requeue_stripe_event(current_setting('qa60.mm'), 'qa'), true, 'A2 the mismatch is requeued');
select is((select status from public.stripe_events where id = current_setting('qa60.mm')), 'failed', 'A3 the requeued event is failed');
select is(public.complete_stripe_event(current_setting('qa60.mm'), current_setting('qa60.lease')::uuid, 'mismatch'),
  false, 'A4 the old lease cannot complete(mismatch) the event after requeue');
select is((select status from public.stripe_events where id = current_setting('qa60.mm')),
  'failed', 'A5 the requeued event stays failed after a stale complete(mismatch)');

select is((public.claim_stripe_event(current_setting('qa60.mm'), 'payment_intent.succeeded')->>'outcome'), 'claimed', 'B1 the redelivery claims the requeued event');
select is(public.complete_stripe_event(current_setting('qa60.mm'), current_setting('qa60.lease')::uuid, 'mismatch'),
  false, 'B2 the old lease cannot complete(mismatch) an event owned by the new lease');
select is((select status from public.stripe_events where id = current_setting('qa60.mm')), 'processing', 'B3 the re-claimed event stays processing');

select * from finish();
rollback;
