-- P36-27, P36-28, P36-29. The edge re-fetches the refund and passes Stripe's
-- current status. These probes are the rows that status is allowed to change.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions, pg_temp;
select plan(23);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'c3200000-0000-4000-8000-000000000032',
  'authenticated', 'authenticated', 'p36-0032@rapidual.test', 'x', now(),
  '{}', '{}', now(), now(), '', '', '', '', false, false
);

insert into private.backend_errors (source, message, intent_id, kind)
values
  ('stripe-webhook', 'Retail order is canceled', 'pi_late', 'cart'),
  ('stripe-webhook', 'customer does not match', 'pi_goodwill', 'cart'),
  ('stripe-webhook', 'Retail order is canceled', 'pi_human', 'cart');

select public.note_canceled_retail_refund('pi_late', 're_ours', 'failed', 'refund failed', 'cart', 500, 500, true);
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_late' and message = 'canceled retail refund failed' and acknowledged_at is null),
  1,
  'a failed refund leaves its alert open'
);
select public.note_canceled_retail_refund('pi_late', 're_ours', 'succeeded', null, 'cart', 500, 500, true);
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_late' and acknowledged_at is null),
  0,
  'a later full success of the same refund acks only after the refund succeeded'
);

update private.backend_errors
  set acknowledged_at = null, ack_note = null, refund_status = 'failed'
  where intent_id = 'pi_late';
select public.note_canceled_retail_refund('pi_late', 're_ours', 'failed', 'still failed', 'cart', 500, 500, true);
select public.note_canceled_retail_refund('pi_late', 're_other', 'succeeded', null, 'cart', 500, 500, true);
select ok(
  (select acknowledged_at is null from private.backend_errors
    where intent_id = 'pi_late' and message = 'canceled retail refund failed'),
  'a different refund id does not ack the failure row'
);

select public.note_canceled_retail_refund('pi_goodwill', 're_goodwill', 'succeeded', null, 'cart', 100, 500, true);
select ok(
  (select acknowledged_at is null and ack_note is null from private.backend_errors
    where intent_id = 'pi_goodwill' and message = 'customer does not match'),
  'a partial refund does not ack an unrelated mismatch'
);

select public.note_canceled_retail_refund('pi_goodwill', 're_goodwill', 'succeeded', null, 'cart', 100, 500, false);
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_goodwill' and acknowledged_at is null),
  1,
  'a goodwill refund that is not ours leaves the mismatch open'
);

update private.backend_errors
  set ack_note = 'checked with the customer', acknowledged_at = now()
  where intent_id = 'pi_human' and message = 'Retail order is canceled';
select public.note_canceled_retail_refund('pi_human', 're_human', 'succeeded', null, 'cart', 500, 500, true);
select is(
  (select ack_note from private.backend_errors
    where intent_id = 'pi_human' and message = 'Retail order is canceled'),
  'checked with the customer',
  'an automatic ack does not replace a human note'
);
select is(
  (select human_ack_note from private.backend_errors
    where intent_id = 'pi_human' and message = 'Retail order is canceled'),
  'checked with the customer',
  'the human note is kept on its own column'
);
select public.note_canceled_retail_refund('pi_human', 're_human', 'failed', 'network', 'cart', 500, 500, true);
select ok(
  (select acknowledged_at is null and ack_note = 'checked with the customer'
     and coalesce(ack_note, '') not like 'auto: refund succeeded%'
   from private.backend_errors
   where intent_id = 'pi_human' and message = 'Retail order is canceled'),
  'reopening clears a stale auto ack and keeps the human note'
);

select public.note_canceled_retail_refund('pi_bags', 're_bags', 'failed', 'card', 'bags', 800, 800, true);
select is(
  (select kind || '|' || message from private.backend_errors
    where intent_id = 'pi_bags' and refund_id = 're_bags'),
  'bags|canceled laundry refund failed',
  'a laundry refund failure is labeled laundry'
);
select public.note_canceled_retail_refund('pi_tip', 're_tip', 'failed', 'card', 'tip', 200, 200, true);
select is(
  (select kind || '|' || message from private.backend_errors
    where intent_id = 'pi_tip' and refund_id = 're_tip'),
  'tip|canceled tip refund failed',
  'a tip refund failure is labeled tip'
);

insert into public.retail_orders (
  user_id, subtotal_cents, status, stripe_payment_intent_id, created_at, sweep_attempts, unknown_miss_count, unknown_since
) values (
  'c3200000-0000-4000-8000-000000000032', 500, 'pending_payment', 'pi_transient',
  now() - interval '8 hours', 5, 1, now() - interval '3 hours'
);
select is(
  public.abandon_unknown_sweep_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_transient'),
    'pi_transient'
  ),
  false,
  'transient sweep_attempts do not count toward give-up'
);
select is(
  (select status from public.retail_orders where stripe_payment_intent_id = 'pi_transient'),
  'pending_payment',
  'the order stays pending when only the miss counter is short'
);

update public.retail_orders
  set unknown_miss_count = 5, sweep_attempts = 0, unknown_since = now() - interval '2 hours', status = 'pending_payment'
  where stripe_payment_intent_id = 'pi_transient';
select is(
  public.abandon_unknown_sweep_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_transient'),
    'pi_transient'
  ),
  true,
  'six resource_missing misses across two hours still cancel'
);

insert into public.retail_orders (
  user_id, subtotal_cents, status, stripe_payment_intent_id, created_at, unknown_miss_count, unknown_since
) values (
  'c3200000-0000-4000-8000-000000000032', 500, 'pending_payment', 'pi_clear',
  now() - interval '3 hours', 4, now() - interval '3 hours'
);
select public.clear_unknown_sweep_streak(
  (select id from public.retail_orders where stripe_payment_intent_id = 'pi_clear')
);
select is(
  (select unknown_miss_count::int from public.retail_orders where stripe_payment_intent_id = 'pi_clear'),
  0,
  'finding the PaymentIntent again clears the miss counter'
);

insert into private.backend_errors (
  source, message, intent_id, kind, refund_id, ack_note, acknowledged_at, refund_status
) values (
  'stripe-webhook', 'canceled retail refund failed', 'pi_stale', 'cart', 're_stale',
  'auto: refund succeeded re_stale', now(), 'succeeded'
);
select public.note_canceled_retail_refund('pi_stale', 're_stale', 'failed', 'still failed', 'cart', 500, 500, true);
select ok(
  (select acknowledged_at is null and ack_note is null from private.backend_errors
    where intent_id = 'pi_stale' and refund_id = 're_stale'),
  'a failed refund clears a stale automatic ack note'
);

select public.note_canceled_retail_refund('pi_late', 're_ours', 'succeeded', null, 'cart', 500, 500, true);
select public.note_canceled_retail_refund('pi_late', 're_ours', 'succeeded', null, 'cart', 500, 500, true);
select is(
  (select count(*)::int from private.backend_errors where intent_id = 'pi_late'),
  2,
  'replaying a succeeded refund does not add a row'
);

-- E25: a refund create that fails before it has an id, then succeeds on retry.
insert into private.backend_errors (source, message, intent_id, kind)
values
  ('stripe-webhook', 'Retail order is canceled', 'pi_e25', 'cart'),
  ('stripe-webhook', 'Retail order is canceled', 'pi_e25_other', 'cart'),
  ('stripe-webhook', 'canceled retail refund failed', 'pi_e25_other', 'cart');
select public.note_canceled_retail_refund('pi_e25', null, 'failed', 'refund create returned 500', 'cart', null, 500, true);
select public.note_canceled_retail_refund('pi_e25', 're_e25', 'succeeded', null, 'cart', 500, 500, true);
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_e25' and acknowledged_at is null),
  0,
  'E25 a later success acks the failed row that never received a refund id'
);
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_e25_other' and acknowledged_at is null),
  2,
  'E25 a different payment intent is not acked'
);

select public.note_canceled_retail_refund(
  'pi_af4', 're_af4', 'failed', 'card', 'cart', 500, 500, true, '2020-01-02 00:00:00+00'
);
select public.note_canceled_retail_refund(
  'pi_af4', 're_af4', 'succeeded', null, 'cart', 500, 500, true, '2020-01-01 00:00:00+00'
);
select ok(
  (select acknowledged_at is null from private.backend_errors
    where intent_id = 'pi_af4' and refund_id = 're_af4'),
  'an older succeeded event does not ack a refund already recorded as failed'
);
select public.note_canceled_retail_refund(
  'pi_af4', 're_af4', 'succeeded', null, 'cart', 500, 500, true, '2020-01-03 00:00:00+00'
);
select ok(
  (select acknowledged_at is not null from private.backend_errors
    where intent_id = 'pi_af4' and refund_id = 're_af4'),
  'a newer succeeded event can ack after the recorded failure'
);

select public.note_refund_retrieve_failure('pi_ret', 're_ret', 'refund retrieve failed');
select public.note_refund_retrieve_failure('pi_ret', 're_ret', 'refund retrieve failed');
select public.note_refund_retrieve_failure('pi_ret_other', 're_other', 'refund retrieve failed');
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_ret' and message = 'refund retrieve failed'),
  1,
  'a refund retrieve failure is one open row per intent, not one per retry'
);
select public.note_canceled_retail_refund('pi_ret', 're_ret', 'succeeded', null, 'cart', 500, 500, true);
select is(
  (select count(*)::int from private.backend_errors
    where message = 'refund retrieve failed' and acknowledged_at is null),
  1,
  'success acks that intent''s retrieve-error row and leaves the other intent open'
);

select public.note_sweep_skipped_give_up('{"step":"circuit_breaker"}'::jsonb);
select public.note_sweep_skipped_give_up('{"step":"circuit_breaker"}'::jsonb);
select is(
  (select count(*)::int from private.backend_errors
    where source = 'stripe-sweep-abandoned-carts'
      and message = 'abandoned cart sweep skipped give-up'
      and acknowledged_at is null),
  1,
  'a skipped give-up is written once while a row is still open'
);

select * from finish();
rollback;
