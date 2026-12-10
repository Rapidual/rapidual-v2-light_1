-- PB-4, PB-6. Authentication is its own order state. A stuck PaymentIntent
-- is claimed once, and settling it twice does not open a second charge.

begin;
select plan(15);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'a19a19a1-19a1-4191-8191-191919191919',
  'authenticated', 'authenticated', 'sweep@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}',
  now(), now(), '', '', '', '', false, false
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status,
  stripe_payment_intent_id, amount_cents
) values (
  'b19b19b1-19b1-4191-8191-191919191920',
  'a19a19a1-19a1-4191-8191-191919191919',
  'delivered', 2, '2026-08-01T18:00:00Z', false, 'charging',
  'pi_stuck', 1200
);

insert into public.payments (
  id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id, created_at
) values (
  'c19c19c1-19c1-4191-8191-191919191921',
  'b19b19b1-19b1-4191-8191-191919191920',
  'processing', 1200, 2, 'pi_stuck', now() - interval '30 minutes'
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, amount_cents
) values (
  'd19d19d1-19d1-4191-8191-191919191922',
  'a19a19a1-19a1-4191-8191-191919191919',
  'delivered', 1, '2026-08-01T19:00:00Z', false, 'charging', 600
);
insert into public.payments (
  id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id, created_at
) values (
  'd19d19d1-19d2-4191-8191-191919191922',
  'd19d19d1-19d1-4191-8191-191919191922',
  'processing', 600, 1, 'pi_fresh', now()
);

create temp table sweep_claim as
select public.claim_stuck_laundry_payments(now()) as result;

select is(
  (select (result->>'acquired')::boolean from sweep_claim),
  true,
  'the sweeper acquires the lock when nobody else holds it'
);
select is(
  (select result->'rows'->0->>'payment_id' from sweep_claim),
  'c19c19c1-19c1-4191-8191-191919191921',
  'a processing payment with an intent is claimed once it is old enough'
);
select is(
  (select count(*)::int from jsonb_array_elements((select result->'rows' from sweep_claim)) item
    where item->>'intent_id' = 'pi_fresh'),
  0,
  'a row younger than five minutes is left for the webhook'
);
select is(
  jsonb_array_length(public.claim_stuck_laundry_payments(now())->'rows'),
  0,
  'a second sweep does not take the leased payment'
);

select is(
  (public.settle_bag_charge(
    'b19b19b1-19b1-4191-8191-191919191920',
    'pi_stuck',
    'succeeded',
    'c19c19c1-19c1-4191-8191-191919191921'
  )->>'applied')::boolean,
  true,
  'the sweep settles the missed webhook through the same RPC'
);
select is(
  (public.settle_bag_charge(
    'b19b19b1-19b1-4191-8191-191919191920',
    'pi_stuck',
    'succeeded',
    'c19c19c1-19c1-4191-8191-191919191921'
  )->>'already_settled')::boolean,
  true,
  'a retried sweep does not write the charge again'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'b19b19b1-19b1-4191-8191-191919191920'
      and status in ('processing', 'succeeded')),
  1,
  'the order still has exactly one live charge after the retry'
);
select is(
  public.claim_laundry_payment(
    'b19b19b1-19b1-4191-8191-191919191920', 1200, 2
  )->>'action',
  'already_paid',
  'a later claim does not open a second PaymentIntent'
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, amount_cents
) values (
  'e19e19e1-19e1-4191-8191-191919191923',
  'a19a19a1-19a1-4191-8191-191919191919',
  'delivered', 2, '2026-08-02T18:00:00Z', false, 'charging', 1200
);
insert into public.payments (id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id)
values (
  'f19f19f1-19f1-4191-8191-191919191924',
  'e19e19e1-19e1-4191-8191-191919191923',
  'processing', 1200, 2, 'pi_3ds'
);

select is(
  (public.mark_laundry_authentication_required(
    'e19e19e1-19e1-4191-8191-191919191923', 'pi_3ds'
  )->>'applied')::boolean,
  true,
  '3DS marks the order authentication_required'
);
select is(
  (select payment_status || ':' || status
     from public.orders o
     join public.payments p on p.order_id = o.id and p.stripe_payment_intent_id = 'pi_3ds'
    where o.id = 'e19e19e1-19e1-4191-8191-191919191923'),
  'authentication_required:processing',
  'the payment stays processing on the same intent instead of payment_needed'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'e19e19e1-19e1-4191-8191-191919191923'
      and status in ('processing', 'succeeded')),
  1,
  'authentication does not open another live charge'
);

select is(
  (public.settle_bag_charge(
    'e19e19e1-19e1-4191-8191-191919191923', 'pi_3ds', 'succeeded'
  )->>'applied')::boolean,
  true,
  'the same intent can still be settled after the bank verifies it'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'e19e19e1-19e1-4191-8191-191919191923' and status = 'succeeded'),
  1,
  'settling the verified intent does not create a second charge'
);

select ok(
  position('net.http_post' in pg_get_functiondef('public.wake_laundry_payment_sweep()'::regprocedure)) > 0
  and position('record_backend_error' in pg_get_functiondef('public.wake_laundry_payment_sweep()'::regprocedure)) > 0,
  'the sweep wake records a queue failure and calls net.http_post'
);
select is(
  (select schedule || ' ' || command from cron.job where jobname = 'sweep-stuck-laundry-charges'),
  '*/5 * * * * select public.wake_laundry_payment_sweep()',
  'pg_cron runs the sweep every five minutes'
);

select * from finish();
rollback;
