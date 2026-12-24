-- A failed 3DS challenge is recorded and acknowledged. A provider fault is not.

begin;
select plan(4);

delete from private.backend_errors;

select public.record_backend_info(
  'stripe-retry-laundry',
  'payment_intent_authentication_failure',
  '{"code":"payment_intent_authentication_failure"}'::jsonb
);

select is(
  (select count(*)::int from private.backend_errors where acknowledged_at is null),
  0,
  'a failed 3DS challenge leaves no unacked error row'
);
select is(
  (select count(*)::int from private.backend_errors
    where message = 'payment_intent_authentication_failure' and acknowledged_at is not null),
  1,
  'the challenge is still recorded'
);

select public.record_backend_error('stripe-retry-laundry', 'stripe 500', null, '{"code":"stripe_5xx"}'::jsonb);

select is(
  (select count(*)::int from private.backend_errors
    where message = 'stripe 500' and acknowledged_at is null),
  1,
  'a Stripe 5xx stays unacked so the cron pages'
);
select throws_ok(
  $$ select public.raise_if_unacknowledged_backend_errors() $$,
  'P0001',
  null,
  'the health check raises for the Stripe 5xx'
);

select * from finish();
rollback;
