-- PB-4, PB-6. Authentication is its own order state. A stuck PaymentIntent
-- is claimed once, and settling it twice does not open a second charge.

begin;
select plan(40);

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
  'a row younger than fifteen minutes is left for the webhook'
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

select is(
  (public.mark_laundry_authentication_required(
    'e19e19e1-19e1-4191-8191-191919191923', 'pi_missing'
  )->>'reason'),
  'already_paid',
  '3DS is not marked on an order that is already paid'
);
insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, amount_cents
) values (
  'a25a25a1-25a2-4251-8251-252525252525',
  'a19a19a1-19a1-4191-8191-191919191919',
  'delivered', 1, '2026-08-04T18:00:00Z', false, 'charging', 600
);
insert into public.payments (id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id)
values (
  'b25b25b1-25b2-4251-8251-252525252525',
  'a25a25a1-25a2-4251-8251-252525252525',
  'succeeded', 600, 1, 'pi_done'
);
select is(
  (public.mark_laundry_authentication_required(
    'a25a25a1-25a2-4251-8251-252525252525', 'pi_done'
  )->>'reason'),
  'no_live_payment',
  '3DS is not marked when the live payment is already gone'
);
select is(
  (select payment_status from public.orders where id = 'e19e19e1-19e1-4191-8191-191919191923'),
  'charged',
  'a settled order is not left on authentication_required'
);

select ok(
  (select authentication_expires_at is not null
     and authentication_expires_at > now() + interval '5 hours'
     from public.payments where id = 'f19f19f1-19f1-4191-8191-191919191924'),
  'a 3DS hold records one expiry and does not need a forever lease'
);

insert into private.laundry_retry (id, function_url, secret)
values (1, 'https://example.test/functions/v1/stripe-retry-laundry', 'sweep-secret')
on conflict (id) do update
  set function_url = excluded.function_url, secret = excluded.secret, sweep_request_id = null;

do $$
declare
  def text;
begin
  def := replace(
    pg_get_functiondef('public.wake_laundry_payment_sweep()'::regprocedure),
    'net.http_post',
    'net.http_post_missing'
  );
  execute def;
end $$;

select lives_ok(
  $$ select public.wake_laundry_payment_sweep() $$,
  'a failed sweep wake returns so the error row can commit'
);
select is(
  (select count(*)::int from private.backend_errors
    where source = 'wake_laundry_payment_sweep' and acknowledged_at is null),
  1,
  'the failed wake keeps one backend error after it returns'
);
select lives_ok($$ select public.wake_laundry_payment_sweep() $$, 'a second failed wake does not raise');
select is(
  (select count(*)::int from private.backend_errors
    where source = 'wake_laundry_payment_sweep' and acknowledged_at is null),
  1,
  'the same sweep failure is not recorded again while it is open'
);

select ok(
  position('search_path to ''' in lower(pg_get_functiondef('public.mark_laundry_authentication_required(uuid, text)'::regprocedure))) > 0,
  'the sweep functions do not keep a public search path'
);

select is(
  public.booking_blocked_for('a19a19a1-19a1-4191-8191-191919191919'),
  false,
  'a charged order does not block the next booking'
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status,
  stripe_payment_intent_id, amount_cents
) values (
  'f19f19f1-19f1-4191-8191-191919191924',
  'a19a19a1-19a1-4191-8191-191919191919',
  'delivered', 2, '2026-08-03T18:00:00Z', false, 'authentication_required',
  'pi_3ds_done', 1200
);
insert into public.payments (
  id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id,
  failure_reason, authentication_expires_at, sweep_leased_until, created_at
) values (
  'f19f19f1-19f2-4191-8191-191919191924',
  'f19f19f1-19f1-4191-8191-191919191924',
  'processing', 1200, 2, 'pi_3ds_done',
  'authentication_required', now() + interval '6 hours', now() + interval '10 minutes', now()
);

select is(
  (public.finish_laundry_charge(
    'f19f19f1-19f1-4191-8191-191919191924',
    'pi_3ds_done'
  )->>'applied')::boolean,
  true,
  'a succeeded PaymentIntent finishes the 3DS hold'
);
select is(
  (select payment_status::text from public.orders where id = 'f19f19f1-19f1-4191-8191-191919191924'),
  'paid',
  'finishing the hold sets payment_status to paid and clears authentication_required'
);
select is(
  (select paid from public.orders where id = 'f19f19f1-19f1-4191-8191-191919191924'),
  true,
  'finishing the hold marks the order paid'
);
select is(
  (select authentication_expires_at is null and sweep_leased_until is null and failure_reason is null
     and status = 'succeeded'
   from public.payments where id = 'f19f19f1-19f2-4191-8191-191919191924'),
  true,
  'finishing the hold clears the lease and the 3DS failure reason'
);
select is(
  (public.finish_laundry_charge(
    'f19f19f1-19f1-4191-8191-191919191924',
    'pi_3ds_done'
  )->>'applied')::boolean,
  true,
  'finishing the same PaymentIntent again stays charged'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'f19f19f1-19f1-4191-8191-191919191924' and status = 'succeeded'),
  1,
  'finishing the hold does not open a second payment'
);
select is(
  public.finish_laundry_charge(
    'f19f19f1-19f1-4191-8191-191919191924',
    'pi_other'
  )->>'reason',
  'order_intent_mismatch',
  'a different PaymentIntent does not clear this hold'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'a19a19a1-19a2-4191-8191-191919191925',
  'authenticated', 'authenticated', 'driver-signal@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}',
  now(), now(), '', '', '', '', false, false
), (
  '00000000-0000-0000-0000-000000000000',
  'a19a19a1-19a3-4191-8191-191919191926',
  'authenticated', 'authenticated', 'washhq-signal@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}',
  now(), now(), '', '', '', '', false, false
);
update public.profiles
  set is_washhq = true
  where id = 'a19a19a1-19a3-4191-8191-191919191926';

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status,
  stripe_payment_intent_id, amount_cents
) values (
  'a29a29a2-29a2-4292-8292-292929292927',
  'a19a19a1-19a1-4191-8191-191919191919',
  'delivered', 1, '2026-08-04T18:00:00Z', false, 'authentication_required',
  'pi_fail_signal', 600
), (
  'b29b29b2-29b2-4292-8292-292929292928',
  'a19a19a1-19a1-4191-8191-191919191919',
  'delivered', 1, '2026-08-04T19:00:00Z', false, 'authentication_required',
  'pi_cancel_signal', 600
);
insert into public.payments (
  id, order_id, status, amount_cents, bag_count, stripe_payment_intent_id,
  failure_reason, authentication_expires_at, sweep_leased_until, created_at
) values (
  'c29c29c2-29c2-4292-8292-292929292927',
  'a29a29a2-29a2-4292-8292-292929292927',
  'processing', 600, 1, 'pi_fail_signal',
  'authentication_required', now() + interval '6 hours', now() + interval '10 minutes', now()
), (
  'd29d29d2-29d2-4292-8292-292929292928',
  'b29b29b2-29b2-4292-8292-292929292928',
  'processing', 600, 1, 'pi_cancel_signal',
  'authentication_required', now() + interval '6 hours', now() + interval '10 minutes', now()
);

select is(
  (public.apply_laundry_payment_signal(
    'a29a29a2-29a2-4292-8292-292929292927',
    'pi_fail_signal',
    'failed'
  )->>'payment_status'),
  'failed',
  'a terminal failure sets payment_status to failed'
);
select is(
  (select authentication_expires_at is null and sweep_leased_until is null and status = 'failed'
     from public.payments where id = 'c29c29c2-29c2-4292-8292-292929292927'),
  true,
  'a terminal failure clears the 3DS hold lease'
);
select is(
  (public.apply_laundry_payment_signal(
    'b29b29b2-29b2-4292-8292-292929292928',
    'pi_cancel_signal',
    'canceled'
  )->>'payment_status'),
  'canceled',
  'a terminal cancel sets payment_status to canceled'
);
select is(
  (select authentication_expires_at is null and sweep_leased_until is null and status = 'canceled'
     from public.payments where id = 'd29d29d2-29d2-4292-8292-292929292928'),
  true,
  'a terminal cancel clears the 3DS hold lease'
);

select set_config('request.jwt.claims', '{"sub":"a19a19a1-19a1-4191-8191-191919191919","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', 'a19a19a1-19a1-4191-8191-191919191919', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is(
  (select payment_status::text from public.orders where id = 'f19f19f1-19f1-4191-8191-191919191924'),
  'paid',
  'the order owner can read payment_status'
);
update public.orders
  set payment_status = 'failed'
  where id = 'f19f19f1-19f1-4191-8191-191919191924';
select is(
  (select payment_status::text from public.orders where id = 'f19f19f1-19f1-4191-8191-191919191924'),
  'paid',
  'the order owner cannot write payment_status'
);
reset role;

select set_config('request.jwt.claims', '{"sub":"a19a19a1-19a2-4191-8191-191919191925","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', 'a19a19a1-19a2-4191-8191-191919191925', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
update public.orders
  set payment_status = 'canceled'
  where id = 'f19f19f1-19f1-4191-8191-191919191924';
reset role;
select is(
  (select payment_status::text from public.orders where id = 'f19f19f1-19f1-4191-8191-191919191924'),
  'paid',
  'a driver cannot write payment_status'
);

select set_config('request.jwt.claims', '{"sub":"a19a19a1-19a3-4191-8191-191919191926","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', 'a19a19a1-19a3-4191-8191-191919191926', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
update public.orders
  set payment_status = 'payment_needed'
  where id = 'f19f19f1-19f1-4191-8191-191919191924';
reset role;
select is(
  (select payment_status::text from public.orders where id = 'f19f19f1-19f1-4191-8191-191919191924'),
  'paid',
  'WashHQ cannot write payment_status'
);

select ok(
  position('net._http_response' in pg_get_functiondef('public.wake_laundry_payment_sweep()'::regprocedure)) > 0
  and position('note_laundry_sweep_failure' in pg_get_functiondef('public.wake_laundry_payment_sweep()'::regprocedure)) > 0,
  'the sweep wake reads the HTTP result and records one failure'
);
select is(
  (select schedule || ' ' || command from cron.job where jobname = 'sweep-stuck-laundry-charges'),
  '*/5 * * * * select public.wake_laundry_payment_sweep()',
  'pg_cron runs the sweep every five minutes'
);

select * from finish();
rollback;
