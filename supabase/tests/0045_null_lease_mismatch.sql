-- P45-19. A null lease cannot complete(mismatch) a processing event.
-- The lease that owns the claim still can. Event ids are unique per run.

begin;
select plan(3);

select set_config('qa60.nm', 'evt_test_' || gen_random_uuid()::text, true);

select public.claim_stripe_event(current_setting('qa60.nm'), 'payment_intent.succeeded');
select public.record_stripe_mismatch(
  current_setting('qa60.nm'), 'payment_intent.succeeded', 'pi_nm', 'ord_nm', 'bags',
  'Charge amount does not match the order', 1800, 1552, 1552, 'usd', 'cus_owner',
  (select lease from public.stripe_events where id = current_setting('qa60.nm')));
select is(public.complete_stripe_event(current_setting('qa60.nm'), null, 'mismatch'), false, 'N1 a null lease cannot complete(mismatch) a processing event');
select is((select status from public.stripe_events where id = current_setting('qa60.nm')), 'processing', 'N2 the event stays processing');
select is(public.complete_stripe_event(current_setting('qa60.nm'), (select lease from public.stripe_events where id = current_setting('qa60.nm')), 'mismatch'), true, 'N3 the owning lease still completes it as a mismatch');

select * from finish();
rollback;
