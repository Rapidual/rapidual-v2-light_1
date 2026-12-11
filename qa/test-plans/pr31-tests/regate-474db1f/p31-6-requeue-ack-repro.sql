-- P31-6 repro, mirrored from the regate of 474db1f.
-- Before 0027: requeue acknowledges the mismatch, then a second
-- record_stripe_mismatch does ON CONFLICT DO NOTHING, so the row stays
-- acknowledged. check-backend-errors returns 0. The same silence happens
-- when Stripe never redelivers.
-- After 0027 this script rolls back and raises if that silence returns.
--
-- Run as the migration owner, after 0013 and 0027:
--   psql -v ON_ERROR_STOP=1 -f qa/test-plans/pr31-tests/regate-474db1f/p31-6-requeue-ack-repro.sql

begin;

-- Repeat mismatch reopens a row that was already acknowledged.
select public.record_stripe_mismatch(
  'evt_p31_6_repeat', 'payment_intent.succeeded', 'pi_p31_6_repeat', 'ord_p31_6', 'cart',
  'Charge amount does not match the order',
  1800, 1552, 1552, 'usd', 'cus_owner'
);
update private.backend_errors
  set acknowledged_at = now(),
      last_seen = now() - interval '2 hours',
      seen_count = 1
  where stripe_event_id = 'evt_p31_6_repeat';
select public.record_stripe_mismatch(
  'evt_p31_6_repeat', 'payment_intent.succeeded', 'pi_p31_6_repeat', 'ord_p31_6', 'cart',
  'PaymentIntent does not match the one stored for this order',
  1800, 2500, 2500, 'usd', 'cus_owner'
);
do $$
declare
  v_ack timestamptz;
  v_seen integer;
  v_last timestamptz;
begin
  select acknowledged_at, seen_count, last_seen
    into v_ack, v_seen, v_last
  from private.backend_errors
  where stripe_event_id = 'evt_p31_6_repeat' and source = 'stripe-webhook';
  if v_ack is not null or v_seen is distinct from 2 or v_last <= now() - interval '1 hour' then
    raise exception 'repeat mismatch did not reopen the row (ack %, seen %, last_seen %)', v_ack, v_seen, v_last;
  end if;
end $$;

-- No redelivery leaves the mismatch open, so the cron still fires.
select public.claim_stripe_event('evt_p31_6_open', 'payment_intent.succeeded');
select public.record_stripe_mismatch(
  'evt_p31_6_open', 'payment_intent.succeeded', 'pi_p31_6_open', 'ord_p31_6', 'bags',
  'Charge amount does not match the order',
  1800, 1552, 1552, 'usd', 'cus_owner'
);
select public.complete_stripe_event(
  'evt_p31_6_open',
  (select lease from public.stripe_events where id = 'evt_p31_6_open'),
  'mismatch'
);
select public.requeue_stripe_event('evt_p31_6_open', 'ada');
do $$
begin
  if (select acknowledged_at is not null
        from private.backend_errors
       where stripe_event_id = 'evt_p31_6_open' and source = 'stripe-webhook') then
    raise exception 'requeue acknowledged the mismatch before Stripe redelivered';
  end if;
  begin
    perform public.raise_if_unacknowledged_backend_errors();
    raise exception 'check-backend-errors was silent with no redelivery' using errcode = 'P0002';
  exception
    when sqlstate 'P0001' then
      null;
  end;
end $$;

-- A settling replay acknowledges the row.
select public.claim_stripe_event('evt_p31_6_settle', 'payment_intent.succeeded');
select public.record_stripe_mismatch(
  'evt_p31_6_settle', 'payment_intent.succeeded', 'pi_p31_6_settle', 'ord_p31_6', 'bags',
  'Charge amount does not match the order',
  1800, 1552, 1552, 'usd', 'cus_owner'
);
select public.complete_stripe_event(
  'evt_p31_6_settle',
  (select lease from public.stripe_events where id = 'evt_p31_6_settle'),
  'mismatch'
);
select public.requeue_stripe_event('evt_p31_6_settle', 'ada');
select public.claim_stripe_event('evt_p31_6_settle', 'payment_intent.succeeded');
select public.complete_stripe_event(
  'evt_p31_6_settle',
  (select lease from public.stripe_events where id = 'evt_p31_6_settle'),
  'settled'
);
do $$
begin
  if (select acknowledged_at is null
        from private.backend_errors
       where stripe_event_id = 'evt_p31_6_settle' and source = 'stripe-webhook') then
    raise exception 'a settling replay left the mismatch open';
  end if;
end $$;

rollback;
