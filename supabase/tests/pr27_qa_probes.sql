-- QA probes for B-155. Each assertion is one of the ledger failures that
-- left a charge uncollectable or attached a webhook to the wrong claim.

begin;
select plan(6);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'aa270001-0001-4001-8001-000000000001',
  'authenticated', 'authenticated', 'pr27@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}',
  now(), now(), '', '', '', '', false, false
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status,
  stripe_payment_intent_id, amount_cents
) values
  ('aa270002-0002-4002-8002-000000000002', 'aa270001-0001-4001-8001-000000000001',
   'delivered', 2, '2026-07-01T18:00:00Z', false, 'payment_needed', 'pi_probe_failed', 1200),
  ('aa270003-0003-4003-8003-000000000003', 'aa270001-0001-4001-8001-000000000001',
   'delivered', 2, '2026-07-02T18:00:00Z', false, 'payment_needed', 'pi_probe_canceled', 1200),
  ('aa270004-0004-4004-8004-000000000004', 'aa270001-0001-4001-8001-000000000001',
   'delivered', 2, '2026-07-03T18:00:00Z', false, 'charging', 'pi_probe_order', 1200),
  ('aa270005-0005-4005-8005-000000000005', 'aa270001-0001-4001-8001-000000000001',
   'delivered', 2, '2026-07-04T18:00:00Z', false, 'charging', null, 1200);

insert into public.payments (order_id, status, amount_cents, bag_count, stripe_payment_intent_id)
values
  ('aa270002-0002-4002-8002-000000000002', 'failed', 1200, 2, 'pi_probe_failed'),
  ('aa270003-0003-4003-8003-000000000003', 'canceled', 1200, 2, 'pi_probe_canceled'),
  ('aa270004-0004-4004-8004-000000000004', 'processing', 1200, 2, 'pi_probe_payment');

insert into public.payments (id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id)
values (
  'aa270006-0006-4006-8006-000000000006',
  'aa270005-0005-4005-8005-000000000005',
  'canceled', 1200, 2, 'pi_probe_old'
);
insert into public.payments (id, order_id, status, amount_cents, bag_count)
values (
  'aa270007-0007-4007-8007-000000000007',
  'aa270005-0005-4005-8005-000000000005',
  'processing', 1200, 2
);

select public.settle_bag_charge(
  'aa270002-0002-4002-8002-000000000002', 'pi_probe_failed', 'succeeded'
);
select is(
  (select status from public.payments where order_id = 'aa270002-0002-4002-8002-000000000002'),
  'succeeded',
  'a succeeded webhook settles a payment that was closed as failed'
);

select public.settle_bag_charge(
  'aa270003-0003-4003-8003-000000000003', 'pi_probe_canceled', 'succeeded'
);
select is(
  (select paid from public.orders where id = 'aa270003-0003-4003-8003-000000000003'),
  true,
  'a succeeded webhook pays an order whose payment was canceled'
);

select public.settle_bag_charge(
  'aa270004-0004-4004-8004-000000000004', 'pi_probe_payment', 'succeeded'
);
select is(
  (select status from public.payments
    where order_id = 'aa270004-0004-4004-8004-000000000004'
      and stripe_payment_intent_id = 'pi_probe_payment'),
  'processing',
  'a refused order settle does not mark the payment succeeded'
);

select public.settle_bag_charge(
  'aa270005-0005-4005-8005-000000000005', 'pi_probe_stranger', 'failed'
);
select is(
  (select status from public.payments where id = 'aa270007-0007-4007-8007-000000000007'),
  'processing',
  'a webhook with no claim id does not close a fresh unattached claim'
);

select public.settle_bag_charge(
  'aa270005-0005-4005-8005-000000000005',
  'pi_probe_stranger',
  'failed',
  'aa270006-0006-4006-8006-000000000006'
);
select is(
  (select status from public.payments where id = 'aa270007-0007-4007-8007-000000000007'),
  'processing',
  'a webhook named for the older claim does not close the fresh one'
);

select throws_ok(
  $$ select public.claim_due_laundry_retry(now()) $$,
  'P0001',
  'claim_due_laundry_retry requires the caller to commit the attempt with commit_laundry_retry_attempt',
  'the pre-0016 retry call fails instead of stalling the counter'
);

select * from finish();
rollback;
