-- pgTAP for 0027. Requeue leaves the mismatch open. A repeat mismatch reopens
-- it. A settling replay acknowledges it.

begin;
select plan(24);

select has_column('private', 'backend_errors', 'seen_count', 'a mismatch counts repeats');
select has_column('private', 'backend_errors', 'last_seen', 'a mismatch records when it was last seen');

select is(
  (public.claim_stripe_event('evt_settle', 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'a settling replay starts from a claim'
);
select is(
  (public.record_stripe_mismatch(
    'evt_settle', 'payment_intent.succeeded', 'pi_settle', 'ord_settle', 'bags',
    'Charge amount does not match the order',
    1800, 1552, 1552, 'usd', 'cus_owner',
    (select lease from public.stripe_events where id = 'evt_settle')
  )->>'recorded'),
  'true',
  'the first mismatch is recorded'
);
select is(
  public.complete_stripe_event(
    'evt_settle',
    (select lease from public.stripe_events where id = 'evt_settle'),
    'mismatch'
  ),
  true,
  'the first delivery is stored as a mismatch'
);
select is(public.requeue_stripe_event('evt_settle', 'ada'), true, 'the mismatch can be requeued');
select is(
  (public.claim_stripe_event('evt_settle', 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'the requeued event can be claimed again'
);
select is(
  public.complete_stripe_event(
    'evt_settle',
    (select lease from public.stripe_events where id = 'evt_settle'),
    'settled'
  ),
  true,
  'the replay settles'
);
select ok(
  (select acknowledged_at is not null
     from private.backend_errors
    where stripe_event_id = 'evt_settle' and source = 'stripe-webhook'),
  'a settling replay acknowledges the mismatch'
);
select is(public.raise_if_unacknowledged_backend_errors(), 0, 'a settled replay leaves no open alert');

select is(
  (public.claim_stripe_event('evt_open', 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'an event with no redelivery can be claimed'
);
select is(
  (public.record_stripe_mismatch(
    'evt_open', 'payment_intent.succeeded', 'pi_open', 'ord_open', 'bags',
    'Charge amount does not match the order',
    1800, 1552, 1552, 'usd', 'cus_owner',
    (select lease from public.stripe_events where id = 'evt_open')
  )->>'recorded'),
  'true',
  'the unreplayed mismatch is recorded'
);
select is(
  public.complete_stripe_event(
    'evt_open',
    (select lease from public.stripe_events where id = 'evt_open'),
    'mismatch'
  ),
  true,
  'the unreplayed delivery is stored as a mismatch'
);
select is(public.requeue_stripe_event('evt_open', 'ada'), true, 'requeue without a redelivery still returns');
select ok(
  (select acknowledged_at is null
     from private.backend_errors
    where stripe_event_id = 'evt_open' and source = 'stripe-webhook'),
  'no redelivery leaves the mismatch open'
);
select ok(
  (select acknowledged_at is not null
     from private.backend_errors
    where source = 'requeue_stripe_event' and context->>'stripe_event_id' = 'evt_open'),
  'the requeue audit row does not page'
);
select throws_ok(
  $$select public.raise_if_unacknowledged_backend_errors()$$,
  'P0001',
  'unacknowledged backend errors: 1',
  'check-backend-errors still fires when Stripe never redelivers'
);

select is(
  (public.record_stripe_mismatch(
    'evt_repeat', 'payment_intent.succeeded', 'pi_repeat', 'ord_repeat', 'cart',
    'Charge amount does not match the order',
    1800, 1552, 1552, 'usd', 'cus_owner'
  )->>'duplicate'),
  'false',
  'the first repeat-case mismatch is new'
);
update private.backend_errors
  set acknowledged_at = now(),
      last_seen = now() - interval '2 hours',
      seen_count = 1
  where stripe_event_id = 'evt_repeat';
select is(
  (public.record_stripe_mismatch(
    'evt_repeat', 'payment_intent.succeeded', 'pi_repeat', 'ord_repeat', 'cart',
    'PaymentIntent does not match the one stored for this order',
    1800, 2500, 2500, 'usd', 'cus_owner'
  )->>'duplicate'),
  'true',
  'a repeat mismatch is the same row'
);
select ok(
  (select acknowledged_at is null
     from private.backend_errors
    where stripe_event_id = 'evt_repeat' and source = 'stripe-webhook'),
  'a repeat mismatch reopens the row'
);
select is(
  (select seen_count from private.backend_errors where stripe_event_id = 'evt_repeat'),
  2,
  'a repeat mismatch bumps the count'
);
select ok(
  (select last_seen > now() - interval '1 hour'
     from private.backend_errors where stripe_event_id = 'evt_repeat'),
  'a repeat mismatch bumps last_seen'
);
select is(
  (select message from private.backend_errors where stripe_event_id = 'evt_repeat'),
  'Charge amount does not match the order',
  'a repeat mismatch keeps the first reason'
);
select is(
  (select last_message from private.backend_errors where stripe_event_id = 'evt_repeat'),
  'PaymentIntent does not match the one stored for this order',
  'a repeat mismatch records the latest reason beside the first'
);

select * from finish();
rollback;
