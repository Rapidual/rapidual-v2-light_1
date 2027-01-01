-- B-155. The ledger leaves every claim in a terminal or still-retryable state,
-- and two overlapping claims cannot insert two live charges.

begin;
select plan(49);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'a16a16a1-6a16-4161-8161-161616161616',
  'authenticated', 'authenticated', 'ledger@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Ledger"}',
  now(), now(), '', '', '', '', false, false
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, counted_at,
  payment_failed_at, stripe_payment_method_id, amount_cents
) values (
  'b16b16b1-6b16-4161-8161-161616161617',
  'a16a16a1-6a16-4161-8161-161616161616',
  'delivered', 3, '2026-06-01T18:00:00Z', false, 'payment_needed', now(),
  now() - interval '2 hours', 'pm_ledger', 1800
);

select lives_ok(
  $$select public.record_backend_error(
      '0016-redaction',
      'sk_live_probe whsec_probe 4242424242424242',
      null,
      '{"note":"whsec_ctx rk_test_probe"}'::jsonb
    )$$,
  '0016 records through the 0013 function'
);
select ok(
  (
    select position('sk_live_' in message) = 0
      and position('whsec_' in message) = 0
      and position('4242424242424242' in message) = 0
      and position('whsec_' in context::text) = 0
      and position('rk_test_' in context::text) = 0
      and position('[redacted]' in message) > 0
    from private.backend_errors
    where source = '0016-redaction'
    order by id desc
    limit 1
  ),
  '0016 does not replace 0013 redaction'
);
select ok(
  public.record_backend_error('0016-test', 'claim closed', 'P0001', '{"order":"16161616"}'::jsonb) > 0,
  'a caught failure is stored for an operator'
);
select is(
  (select count(*)::int from private.backend_errors where source = '0016-test' and message = 'claim closed'),
  1,
  'the stored failure keeps the source and the message'
);

select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 1800, 3)->>'action',
  'claimed',
  'the first claim inserts the only live charge'
);
select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 2200, 4)->>'action',
  'in_flight',
  'a retry while that row is processing does not open a second charge'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'b16b16b1-6b16-4161-8161-161616161617' and status = 'processing'),
  1,
  'exactly one processing row exists after the retried claim'
);

select ok(
  public.transition_laundry_payment(
    (select id from public.payments where order_id = 'b16b16b1-6b16-4161-8161-161616161617' and status = 'processing'),
    'failed',
    'card_declined'
  ),
  'processing moves to failed and records why'
);
select is(
  (select failure_reason from public.payments where order_id = 'b16b16b1-6b16-4161-8161-161616161617'),
  'card_declined',
  'the failure reason is visible on the row'
);
select throws_ok(
  $$ update public.payments
       set status = 'processing'
     where order_id = 'b16b16b1-6b16-4161-8161-161616161617' $$,
  '23514',
  'illegal laundry payment transition from failed to processing',
  'a finished payment cannot become processing again'
);

select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 1800, 3)->>'action',
  'claimed',
  'a failed row can be followed by one new claim'
);

update public.payments
  set created_at = now() - interval '3 minutes'
  where order_id = 'b16b16b1-6b16-4161-8161-161616161617'
    and status = 'processing';

select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 1800, 3)->>'action',
  'claimed',
  'an unattached claim older than two minutes is abandoned'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'b16b16b1-6b16-4161-8161-161616161617' and status = 'canceled'),
  1,
  'the abandoned claim is canceled, not left processing'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'b16b16b1-6b16-4161-8161-161616161617' and status = 'processing'),
  1,
  'abandoning the old claim still leaves only one live row'
);

update public.payments
  set stripe_payment_intent_id = 'pi_live_attached',
      created_at = now() - interval '3 days'
  where order_id = 'b16b16b1-6b16-4161-8161-161616161617'
    and status = 'processing';

select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 1800, 3)->>'action',
  'in_flight',
  'a processing row that already has an intent is not expired'
);

select throws_ok(
  $$ update public.payments
       set stripe_payment_intent_id = 'pi_other'
     where stripe_payment_intent_id = 'pi_live_attached' $$,
  '23514',
  'payment intent is immutable once set',
  'a live intent cannot be swapped for a second charge'
);

update public.orders
  set stripe_payment_intent_id = 'pi_live_attached', payment_status = 'charging', paid = false
  where id = 'b16b16b1-6b16-4161-8161-161616161617';

select is(
  (public.settle_bag_charge(
    'b16b16b1-6b16-4161-8161-161616161617', 'pi_live_attached', 'succeeded'
  )->>'applied')::boolean,
  true,
  'succeeded settles the order and the payment together'
);
select is(
  (select paid::text || ':' || payment_status from public.orders where id = 'b16b16b1-6b16-4161-8161-161616161617'),
  'true:charged',
  'the order is paid only after the ledger row succeeds'
);
select is(
  (public.settle_bag_charge(
    'b16b16b1-6b16-4161-8161-161616161617', 'pi_live_attached', 'succeeded'
  )->>'already_settled')::boolean,
  true,
  'a retried success webhook does not write the order again'
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, counted_at,
  payment_failed_at, stripe_payment_method_id, amount_cents, stripe_payment_intent_id
) values (
  'c16c16c1-6c16-4161-8161-161616161618',
  'a16a16a1-6a16-4161-8161-161616161616',
  'delivered', 3, '2026-06-02T18:00:00Z', false, 'charging', now(),
  now() - interval '2 hours', 'pm_ledger', 1800, 'pi_fail'
);
insert into public.payments (order_id, status, amount_cents, bag_count, stripe_payment_intent_id)
values ('c16c16c1-6c16-4161-8161-161616161618', 'processing', 1800, 3, 'pi_fail');

select is(
  (public.settle_bag_charge(
    'c16c16c1-6c16-4161-8161-161616161618', 'pi_fail', 'failed'
  )->>'applied')::boolean,
  true,
  'a failed bag intent closes the ledger row'
);
select is(
  (select paid::text || ':' || payment_status || ':' || status
     from public.orders o
     join public.payments p on p.order_id = o.id
    where o.id = 'c16c16c1-6c16-4161-8161-161616161618'),
  'false:payment_needed:failed',
  'the order is payment_needed and the payment is failed, not stuck processing'
);
select is(
  (public.settle_bag_charge(
    'c16c16c1-6c16-4161-8161-161616161618', 'pi_other', 'failed'
  )->>'reason'),
  'failed',
  'a different intent does not match the failed payment'
);
select is(
  (select status from public.payments where order_id = 'c16c16c1-6c16-4161-8161-161616161618'),
  'failed',
  'the failed payment stays failed'
);

-- The failed payment above is terminal, so a mismatched intent finds no processing
-- row and does not change the order. The reason is already_succeeded only when
-- the matched row succeeded. Confirm the order stayed payment_needed.
select is(
  (select payment_status from public.orders where id = 'c16c16c1-6c16-4161-8161-161616161618'),
  'payment_needed',
  'a mismatched failure event leaves the order payment_needed'
);

select is(
  (select count(*)::int from public.claim_due_laundry_retry(now(), 'commit-after-attempt')),
  1,
  'a due unpaid order can be leased'
);
select is(
  (select charge_retry_count from public.orders where id = 'c16c16c1-6c16-4161-8161-161616161618'),
  0,
  'leasing the slot does not burn the retry attempt'
);
select is(
  (select count(*)::int from public.claim_due_laundry_retry(now(), 'commit-after-attempt')),
  0,
  'a second worker does not take the leased slot'
);
select is(
  public.release_laundry_retry_lease('c16c16c1-6c16-4161-8161-161616161618'),
  1,
  'releasing the lease gives the slot back'
);
select is(
  public.commit_laundry_retry_attempt('c16c16c1-6c16-4161-8161-161616161618'),
  0,
  'a released slot cannot be committed'
);

select is(
  (select count(*)::int from public.claim_due_laundry_retry(now(), 'commit-after-attempt')),
  1,
  'the same slot can be leased again'
);
select is(
  public.commit_laundry_retry_attempt('c16c16c1-6c16-4161-8161-161616161618'),
  1,
  'committing the attempt advances the counter once'
);
select is(
  (select charge_retry_count from public.orders where id = 'c16c16c1-6c16-4161-8161-161616161618'),
  1,
  'the counter moved only after the attempt was committed'
);
select is(
  public.commit_laundry_retry_attempt('c16c16c1-6c16-4161-8161-161616161618'),
  0,
  'a second commit does not advance the counter again'
);

update public.orders
  set laundry_retry_leased_until = now() + interval '10 minutes'
  where id = 'b16b16b1-6b16-4161-8161-161616161617';

do $$
begin
  perform set_config('request.jwt.claim.sub', 'a16a16a1-6a16-4161-8161-161616161616', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    '{"sub":"a16a16a1-6a16-4161-8161-161616161616","role":"authenticated"}',
    true
  );
end $$;
set local role authenticated;

update public.orders
  set laundry_retry_leased_until = null
  where id = 'b16b16b1-6b16-4161-8161-161616161617';

select ok(
  (select laundry_retry_leased_until is not null from public.orders where id = 'b16b16b1-6b16-4161-8161-161616161617'),
  'a customer cannot clear a retry lease'
);

select throws_ok(
  $$ select public.record_backend_error('member', 'nope', null, '{}'::jsonb) $$,
  '42501',
  'permission denied for function record_backend_error',
  'members cannot write the operator error log'
);
select throws_ok(
  $$ select count(*) from private.backend_errors $$,
  '42501',
  'permission denied for schema private',
  'members cannot read the operator error log'
);

reset role;

do $$
begin
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end $$;

select throws_ok(
  $$ select public.claim_due_laundry_retry(now()) $$,
  'P0001',
  'claim_due_laundry_retry requires the caller to commit the attempt with commit_laundry_retry_attempt',
  'the old claim shape fails instead of leaving the retry counter stuck'
);

select is(
  (public.settle_bag_charge(
    'c16c16c1-6c16-4161-8161-161616161618', 'pi_fail', 'succeeded'
  )->>'applied')::boolean,
  true,
  'a later success settles a payment that was closed as failed'
);
select is(
  (select status from public.payments where order_id = 'c16c16c1-6c16-4161-8161-161616161618'),
  'succeeded',
  'the failed payment moves to succeeded when the intent matches'
);
select is(
  (select paid::text || ':' || payment_status from public.orders where id = 'c16c16c1-6c16-4161-8161-161616161618'),
  'true:charged',
  'the order is paid after the failed payment is settled'
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status,
  stripe_payment_intent_id, amount_cents
) values (
  'f16f16f1-6f16-4161-8161-161616161621',
  'a16a16a1-6a16-4161-8161-161616161616',
  'delivered', 2, '2026-06-04T18:00:00Z', false, 'payment_needed',
  'pi_canceled', 1200
);
insert into public.payments (order_id, status, amount_cents, bag_count, stripe_payment_intent_id)
values ('f16f16f1-6f16-4161-8161-161616161621', 'canceled', 1200, 2, 'pi_canceled');

select is(
  (public.settle_bag_charge(
    'f16f16f1-6f16-4161-8161-161616161621', 'pi_canceled', 'succeeded'
  )->>'applied')::boolean,
  true,
  'a later success settles a payment that was closed as canceled'
);
select is(
  (select paid::text || ':' || status
     from public.orders o
     join public.payments p on p.order_id = o.id and p.stripe_payment_intent_id = 'pi_canceled'
    where o.id = 'f16f16f1-6f16-4161-8161-161616161621'),
  'true:succeeded',
  'the canceled payment and the order both record the success'
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status,
  stripe_payment_intent_id, amount_cents
) values (
  'a26a26a2-6a26-4262-8262-262626262622',
  'a16a16a1-6a16-4161-8161-161616161616',
  'delivered', 2, '2026-06-05T18:00:00Z', false, 'charging',
  'pi_order_kept', 1200
);
insert into public.payments (id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id)
values (
  'b26b26b2-6b26-4262-8262-262626262623',
  'a26a26a2-6a26-4262-8262-262626262622',
  'processing', 1200, 2, 'pi_payment_other'
);

select is(
  (public.settle_bag_charge(
    'a26a26a2-6a26-4262-8262-262626262622', 'pi_payment_other', 'succeeded'
  )->>'reason'),
  'order_intent_mismatch',
  'a settle that the order will not accept does not write the payment'
);
select is(
  (select status || ':' || stripe_payment_intent_id
     from public.payments where id = 'b26b26b2-6b26-4262-8262-262626262623'),
  'processing:pi_payment_other',
  'the payment row is unchanged when the order guard refuses the intent'
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, amount_cents
) values (
  'c26c26c2-6c26-4262-8262-262626262624',
  'a16a16a1-6a16-4161-8161-161616161616',
  'delivered', 2, '2026-06-06T18:00:00Z', false, 'charging', 1200
);
insert into public.payments (id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id)
values (
  'd26d26d2-6d26-4262-8262-262626262625',
  'c26c26c2-6c26-4262-8262-262626262624',
  'canceled', 1200, 2, 'pi_old_claim'
);
insert into public.payments (id, order_id, status, amount_cents, bag_count)
values (
  'e26e26e2-6e26-4262-8262-262626262626',
  'c26c26c2-6c26-4262-8262-262626262624',
  'processing', 1200, 2
);

select is(
  (public.settle_bag_charge(
    'c26c26c2-6c26-4262-8262-262626262624', 'pi_stranger', 'failed'
  )->>'applied')::boolean,
  true,
  'a stranger intent still reports its own outcome'
);
select is(
  (select coalesce(stripe_payment_intent_id, '') || ':' || status
     from public.payments where id = 'e26e26e2-6e26-4262-8262-262626262626'),
  ':processing',
  'a settle with no claim id leaves the fresh unattached claim processing'
);
select public.settle_bag_charge(
  'c26c26c2-6c26-4262-8262-262626262624',
  'pi_stranger',
  'failed',
  'd26d26d2-6d26-4262-8262-262626262625'
);
select is(
  (select coalesce(stripe_payment_intent_id, '') || ':' || status
     from public.payments where id = 'e26e26e2-6e26-4262-8262-262626262626'),
  ':processing',
  'naming the older claim does not close the fresh one'
);
select is(
  (public.settle_bag_charge(
    'c26c26c2-6c26-4262-8262-262626262624',
    'pi_fresh',
    'failed',
    'e26e26e2-6e26-4262-8262-262626262626'
  )->>'applied')::boolean,
  true,
  'the claim id is the only way to close the unattached row'
);
select is(
  (select stripe_payment_intent_id || ':' || status
     from public.payments where id = 'e26e26e2-6e26-4262-8262-262626262626'),
  'pi_fresh:failed',
  'the named claim records the intent that closed it'
);

select * from finish();
rollback;
