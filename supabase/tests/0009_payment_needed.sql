-- Unpaid counted charges can block the next booking, and retries follow the settings row.

begin;
select plan(37);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000', '66666666-6666-4666-8666-666666666666', 'authenticated', 'authenticated',
  'pay-a@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Pay A"}',
  now(), now(), '', '', '', '', false, false
);

select is(
  (public.laundry_payment_config()->>'block_booking_when_unpaid')::boolean,
  true,
  'booking block defaults on'
);
select is(
  public.laundry_payment_config()->'retry_after_hours',
  '[1,24,72]'::jsonb,
  'retries default to 1h, 24h, and 72h'
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, counted_at, payment_failed_at, stripe_payment_method_id
) values (
  'e1111111-1111-4111-8111-111111111111', '66666666-6666-4666-8666-666666666666', 'delivered', 3,
  '2026-06-01T18:00:00Z', false, 'payment_needed', now(), now() - interval '2 hours', 'pm_old'
);

select throws_ok(
  $$ insert into public.orders (id, user_id, stage, bag_count, scheduled_for)
     values ('e2222222-2222-4222-8222-222222222222', '66666666-6666-4666-8666-666666666666', 'scheduled', 1, '2026-06-08T18:00:00Z') $$,
  'P0001',
  'Payment needed before another pickup can be scheduled',
  'an unpaid counted charge blocks the next booking'
);

update public.app_settings
  set value = jsonb_set(value, '{block_booking_when_unpaid}', 'false')
  where key = 'laundry_payment';

insert into public.orders (id, user_id, stage, bag_count, scheduled_for)
values ('e3333333-3333-4333-8333-333333333333', '66666666-6666-4666-8666-666666666666', 'scheduled', 1, '2026-06-08T18:00:00Z');

select is(
  (select count(*)::int from public.orders where id = 'e3333333-3333-4333-8333-333333333333'),
  1,
  'the flag can turn the booking block off'
);

update public.app_settings
  set value = jsonb_set(value, '{block_booking_when_unpaid}', 'true')
  where key = 'laundry_payment';

select is(
  (select count(*)::int from public.due_laundry_charge_retries(now()) where order_id = 'e1111111-1111-4111-8111-111111111111'),
  1,
  'the first retry is due two hours after the failure'
);

update public.orders
  set payment_failed_at = now() - interval '30 minutes'
  where id = 'e1111111-1111-4111-8111-111111111111';

select is(
  (select count(*)::int from public.due_laundry_charge_retries(now()) where order_id = 'e1111111-1111-4111-8111-111111111111'),
  0,
  'a failure younger than an hour is not due'
);

update public.orders
  set payment_failed_at = now() - interval '80 hours', charge_retry_count = 3
  where id = 'e1111111-1111-4111-8111-111111111111';

select is(
  (select count(*)::int from public.due_laundry_charge_retries(now()) where order_id = 'e1111111-1111-4111-8111-111111111111'),
  0,
  'retries stop after the last slot'
);

update public.orders
  set payment_failed_at = now() - interval '2 hours',
      charge_retry_count = 0,
      charge_last_attempt_at = null,
      paid = false,
      payment_status = 'payment_needed',
      stripe_payment_intent_id = 'pi_open'
  where id = 'e1111111-1111-4111-8111-111111111111';

select is(
  (select count(*)::int from public.claim_due_laundry_retry(now(), 'commit-after-attempt')),
  1,
  'the first retry slot is claimed'
);
select is(
  (select charge_retry_count from public.orders where id = 'e1111111-1111-4111-8111-111111111111'),
  0,
  'claiming a retry slot does not burn the attempt'
);
select ok(
  (select laundry_retry_leased_until > now()
     and charge_last_attempt_at is null
   from public.orders where id = 'e1111111-1111-4111-8111-111111111111'),
  'claim leases the slot and does not record a charge attempt'
);
select is(
  (select count(*)::int from public.claim_due_laundry_retry(now(), 'commit-after-attempt')),
  0,
  'the same slot is not claimed again'
);

update public.orders
  set paid = true,
      payment_status = 'charged',
      charge_retry_count = 0,
      payment_failed_at = now() - interval '2 hours',
      charge_last_attempt_at = null
  where id = 'e1111111-1111-4111-8111-111111111111';

select is(
  (select count(*)::int from public.claim_due_laundry_retry(now(), 'commit-after-attempt')),
  0,
  'a paid order is not retried'
);

update public.orders
  set paid = false,
      payment_status = 'payment_needed',
      charge_retry_count = 0,
      payment_failed_at = now() - interval '2 hours',
      charge_last_attempt_at = null,
      stripe_payment_intent_id = 'pi_open'
  where id = 'e1111111-1111-4111-8111-111111111111';

select is(
  public.run_laundry_charge_retries(),
  0,
  'retries wait until private.laundry_retry has the function secret'
);
select is(
  (select charge_retry_count from public.orders where id = 'e1111111-1111-4111-8111-111111111111'),
  0,
  'a runner with no secret does not burn a retry slot'
);

select is(
  public.claim_laundry_payment('e1111111-1111-4111-8111-111111111111', 1800, 3)->>'action',
  'claimed',
  'the first bag count claims the only live charge'
);
select is(
  public.claim_laundry_payment('e1111111-1111-4111-8111-111111111111', 2200, 4)->>'action',
  'in_flight',
  'a second bag count does not open another charge'
);
select is(
  (select count(*)::int from public.payments where order_id = 'e1111111-1111-4111-8111-111111111111' and status = 'processing'),
  1,
  'one processing payment is recorded for the order'
);
select throws_ok(
  $$ insert into public.payments (order_id, status, amount_cents, bag_count)
     values ('e1111111-1111-4111-8111-111111111111', 'processing', 2500, 5) $$,
  '23505',
  'duplicate key value violates unique constraint "payments_one_live_charge"',
  'the unique index rejects a second live charge'
);

create temporary table laundry_gate (result jsonb);
insert into laundry_gate
select public.prepare_laundry_charge('e1111111-1111-4111-8111-111111111111');

select is(
  (select (result->>'allowed')::boolean from laundry_gate),
  true,
  'an unpaid order can start one charge'
);
select is(
  (select result->>'cancel_intent_id' from laundry_gate),
  'pi_open',
  'the open intent is returned so a new card can cancel it first'
);
select is(
  public.prepare_laundry_charge('e1111111-1111-4111-8111-111111111111')->>'reason',
  'in_flight',
  'a second charge waits while the first lock is held'
);
select is(
  (
    public.commit_laundry_charge_intent(
      'e1111111-1111-4111-8111-111111111111',
      (select (result->>'token')::uuid from laundry_gate),
      'pi_new'
    )->>'allowed'
  )::boolean,
  true,
  'the lock stores a single PaymentIntent'
);
select is(
  (select stripe_payment_intent_id from public.orders where id = 'e1111111-1111-4111-8111-111111111111'),
  'pi_new',
  'only the committed PaymentIntent is stored'
);

update public.orders
  set paid = true, payment_status = 'charged'
  where id = 'e1111111-1111-4111-8111-111111111111';

select is(
  public.prepare_laundry_charge('e1111111-1111-4111-8111-111111111111')->>'reason',
  'already_paid',
  'a paid order cannot start another PaymentIntent'
);
select is(
  (select stripe_payment_intent_id from public.orders where id = 'e1111111-1111-4111-8111-111111111111'),
  'pi_new',
  'the paid order keeps the PaymentIntent that succeeded'
);

update public.orders
  set paid = false,
      payment_status = 'payment_needed',
      stripe_payment_intent_id = 'pi_open',
      laundry_charge_token = null,
      laundry_charge_locked_at = null
  where id = 'e1111111-1111-4111-8111-111111111111';

delete from laundry_gate;
insert into laundry_gate
select public.prepare_laundry_charge('e1111111-1111-4111-8111-111111111111');
update public.orders
  set laundry_charge_locked_at = now() - interval '3 minutes'
  where id = 'e1111111-1111-4111-8111-111111111111';
do $$
begin
  perform public.prepare_laundry_charge('e1111111-1111-4111-8111-111111111111');
end $$;

select is(
  public.commit_laundry_charge_intent(
    'e1111111-1111-4111-8111-111111111111',
    (select (result->>'token')::uuid from laundry_gate),
    'pi_stale'
  )->>'reason',
  'superseded',
  'a stale lock cannot store a second PaymentIntent'
);
select is(
  (select stripe_payment_intent_id from public.orders where id = 'e1111111-1111-4111-8111-111111111111'),
  'pi_open',
  'a superseded commit leaves the stored intent alone'
);

do $$
declare
  v_ok boolean := true;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$
      select exists (select 1 from cron.job where jobname = 'laundry-charge-retries')
    $q$ into v_ok;
  end if;
  create temporary table laundry_cron_ok (ok boolean);
  insert into laundry_cron_ok values (v_ok);
end $$;

select ok(
  (select ok from laundry_cron_ok),
  'pg_cron runs the laundry retry when the extension is installed'
);

select is(
  (select tip_status from public.orders where id = 'e1111111-1111-4111-8111-111111111111'),
  'none',
  'a new order has no tip'
);

update public.orders
  set tip_cents = 500, pending_tip_cents = 500
  where id = 'e1111111-1111-4111-8111-111111111111';
update public.orders
  set tip_status = 'charged', tip_charged_at = coalesce(tip_charged_at, updated_at, now())
  where tip_cents > 0 and id = 'e1111111-1111-4111-8111-111111111111';

select is(
  (select tip_status from public.orders where id = 'e1111111-1111-4111-8111-111111111111'),
  'charged',
  'a settled tip backfills to charged'
);

update public.orders
  set tip_cents = 0, pending_tip_cents = 300, tip_status = 'none', tip_charged_at = null
  where id = 'e3333333-3333-4333-8333-333333333333';
update public.orders
  set tip_status = 'pending'
  where pending_tip_cents > 0 and tip_cents = 0 and tip_status = 'none' and id = 'e3333333-3333-4333-8333-333333333333';

select is(
  (select tip_status from public.orders where id = 'e3333333-3333-4333-8333-333333333333'),
  'pending',
  'an open tip with no settled amount backfills to pending'
);

do $$
begin
  perform set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '66666666-6666-4666-8666-666666666666', 'role', 'authenticated')::text,
    true
  );
end $$;
set local role authenticated;

update public.orders
  set tip_status = 'failed', tip_charged_at = now()
  where id = 'e3333333-3333-4333-8333-333333333333';

select is(
  (select tip_status from public.orders where id = 'e3333333-3333-4333-8333-333333333333'),
  'pending',
  'a customer cannot write tip_status'
);

select throws_ok(
  $$ select public.claim_laundry_payment('e1111111-1111-4111-8111-111111111111', 1800, 3) $$,
  '42501',
  'permission denied for function claim_laundry_payment',
  'members cannot claim a laundry charge'
);
select throws_ok(
  $$ select public.prepare_laundry_charge('e1111111-1111-4111-8111-111111111111') $$,
  '42501',
  'permission denied for function prepare_laundry_charge',
  'members cannot lock a laundry charge'
);
select throws_ok(
  $$ select public.claim_due_laundry_retry(now(), 'commit-after-attempt') $$,
  '42501',
  'permission denied for function claim_due_laundry_retry',
  'members cannot claim a laundry retry'
);
select throws_ok(
  $$ select public.run_laundry_charge_retries() $$,
  '42501',
  'permission denied for function run_laundry_charge_retries',
  'members cannot run laundry retries'
);
select throws_ok(
  $$ select * from private.laundry_retry $$,
  '42501',
  'permission denied for schema private',
  'members cannot read the retry secret'
);

select * from finish();
rollback;
