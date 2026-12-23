-- A failed 3DS challenge settles like a retryable decline. Replay does not
-- capture or open a second payment. A later success on the same PaymentIntent
-- still wins.

begin;
select plan(11);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'a35af001-0000-4000-8000-0000000000af',
  'authenticated', 'authenticated', 'authfail@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}',
  now(), now(), '', '', '', '', false, false
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status,
  stripe_payment_intent_id, amount_cents
) values (
  'b35af001-0000-4000-8000-0000000000af',
  'a35af001-0000-4000-8000-0000000000af',
  'delivered', 2, '2026-08-01T18:00:00Z', false, 'authentication_required',
  'pi_auth_fail', 1200
);

insert into public.payments (
  id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id, failure_reason
) values (
  'c35af001-0000-4000-8000-0000000000af',
  'b35af001-0000-4000-8000-0000000000af',
  'processing', 1200, 2, 'pi_auth_fail', 'authentication_required'
);

select is(
  (public.settle_bag_charge(
    'b35af001-0000-4000-8000-0000000000af',
    'pi_auth_fail',
    'failed',
    'c35af001-0000-4000-8000-0000000000af'
  )->>'applied')::boolean,
  true,
  'a failed 3DS challenge settles once'
);

select is(
  (select stage || '/' || payment_status || '/' || paid::text
    from public.orders where id = 'b35af001-0000-4000-8000-0000000000af'),
  'delivered/payment_needed/false',
  'the order needs payment and the booking stays delivered'
);

select is(
  (select status from public.payments where id = 'c35af001-0000-4000-8000-0000000000af'),
  'failed',
  'the payment is failed and not held'
);

select public.settle_bag_charge(
  'b35af001-0000-4000-8000-0000000000af',
  'pi_auth_fail',
  'failed',
  'c35af001-0000-4000-8000-0000000000af'
);

select is(
  (select count(*)::int from public.payments where order_id = 'b35af001-0000-4000-8000-0000000000af'),
  1,
  'a replay does not open a second payment'
);

select is(
  (select paid::text || '/' || payment_status from public.orders where id = 'b35af001-0000-4000-8000-0000000000af'),
  'false/payment_needed',
  'a replay does not capture the charge'
);

select is(
  (public.settle_bag_charge(
    'b35af001-0000-4000-8000-0000000000af',
    'pi_auth_fail',
    'succeeded',
    'c35af001-0000-4000-8000-0000000000af'
  )->>'applied')::boolean,
  true,
  'a late success on the same PaymentIntent still wins'
);

select is(
  (select count(*)::int from public.payments
    where order_id = 'b35af001-0000-4000-8000-0000000000af' and status = 'succeeded'),
  1,
  'the success updates the same payment row'
);

select is(
  (public.finish_laundry_charge(
    'b35af001-0000-4000-8000-0000000000af',
    'pi_auth_fail'
  )->>'applied')::boolean,
  true,
  'finish accepts the same PaymentIntent'
);
select is(
  (select paid::text || '/' || payment_status from public.orders where id = 'b35af001-0000-4000-8000-0000000000af'),
  'true/paid',
  'finish marks the same charge paid'
);
select is(
  (public.finish_laundry_charge(
    'b35af001-0000-4000-8000-0000000000af',
    'pi_auth_fail'
  )->>'applied')::boolean,
  true,
  'a webhook replay of the same success still applies'
);
select is(
  (select count(*)::int from public.payments where order_id = 'b35af001-0000-4000-8000-0000000000af')::text
    || '/' || (select paid::text || '/' || payment_status from public.orders where id = 'b35af001-0000-4000-8000-0000000000af'),
  '1/true/paid',
  'the replay does not open a second charge'
);

select * from finish();
rollback;
