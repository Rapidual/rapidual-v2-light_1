-- P45-19 and P45-20. Behavior, not a search of the function text.
-- A stale complete after requeue must not mark the event processed.
-- A null lease must not record or complete a claim that belongs to someone else.
-- Reordering lease = p_lease and status = 'processing' still passes these calls.
-- Event ids are unique per run so a committed row cannot collide with the next run.

begin;
select plan(10);

select set_config('qa45.stale', 'evt_test_' || gen_random_uuid()::text, true);
select set_config('qa45.null_lease', 'evt_test_' || gen_random_uuid()::text, true);

select is(
  (public.claim_stripe_event(current_setting('qa45.stale'), 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'the first delivery is claimed'
);
select is(
  (public.record_stripe_mismatch(
    current_setting('qa45.stale'), 'payment_intent.succeeded', 'pi_stale', 'ord_stale', 'bags',
    'Charge amount does not match the order',
    1800, 1552, 1552, 'usd', 'cus_owner',
    (select lease from public.stripe_events where id = current_setting('qa45.stale'))
  )->>'recorded'),
  'true',
  'the mismatch is recorded for the owning lease'
);
select is(
  public.complete_stripe_event(
    current_setting('qa45.stale'),
    (select lease from public.stripe_events where id = current_setting('qa45.stale')),
    'mismatch'
  ),
  true,
  'the delivery is stored as a mismatch'
);
select is(public.requeue_stripe_event(current_setting('qa45.stale'), 'ada'), true, 'the mismatch is requeued');
select is(
  public.complete_stripe_event(
    current_setting('qa45.stale'),
    (select lease from public.stripe_events where id = current_setting('qa45.stale')),
    'settled'
  ),
  false,
  'the old lease cannot settle the event after requeue'
);
select is(
  (select status from public.stripe_events where id = current_setting('qa45.stale')),
  'failed',
  'the requeued event stays failed'
);

select is(
  (public.claim_stripe_event(current_setting('qa45.null_lease'), 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'a second event can be claimed'
);
select is(
  (public.record_stripe_mismatch(
    current_setting('qa45.null_lease'), 'payment_intent.succeeded', 'pi_null', 'ord_null', 'bags',
    'Charge amount does not match the order',
    1800, 1552, 1552, 'usd', 'cus_owner',
    null
  )->>'recorded'),
  'false',
  'a null lease does not record a mismatch for someone else''s claim'
);
select is(
  (select count(*)::int from private.backend_errors where stripe_event_id = current_setting('qa45.null_lease')),
  0,
  'a null lease writes no mismatch row'
);
select is(
  public.complete_stripe_event(current_setting('qa45.null_lease'), null, 'settled'),
  false,
  'a null lease cannot complete a processing event'
);

select * from finish();
rollback;
