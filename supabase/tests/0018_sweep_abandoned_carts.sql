-- pgTAP for the abandoned cart sweep.

begin;
select plan(18);

create temp table sweep_token as
select public.begin_abandoned_cart_sweep() as token;
select ok((select token is not null from sweep_token), 'the first sweep takes the lease');
select ok(public.begin_abandoned_cart_sweep() is null, 'a second sweep does not overlap');
select is(
  public.finish_abandoned_cart_sweep('00000000-0000-0000-0000-000000000000'),
  false,
  'a different owner cannot release the lease'
);
select is(
  public.finish_abandoned_cart_sweep((select token from sweep_token)),
  true,
  'the owner releases the lease'
);
select is(public.run_abandoned_cart_sweep(), 0, 'an unconfigured sweep does nothing');
select ok(
  position('net.http_post' in pg_get_functiondef('public.run_abandoned_cart_sweep()'::regprocedure)) > 0
    and position('extnamespace' in pg_get_functiondef('public.run_abandoned_cart_sweep()'::regprocedure)) = 0,
  'the sweep calls net.http_post and does not look up extensions.http_post'
);
select ok(
  pg_get_indexdef('public.retail_orders_abandoned_pending_idx'::regclass) like '%drv:%'
    and pg_get_indexdef('public.retail_orders_abandoned_pending_idx'::regclass) like '%[0-9a-f]{8}-%',
  'the abandoned index covers a null key, a drv: key, and a client UUID'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'c1800000-0000-4000-8000-000000000018',
  'authenticated', 'authenticated', 'sweep@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Sweep"}', now(), now(),
  '', '', '', '', false, false
);

insert into public.retail_orders (user_id, subtotal_cents, status, stripe_payment_intent_id, checkout_attempt_id, created_at)
values
  ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_drv',
    'drv:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', now() - interval '40 minutes'),
  ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_old',
    '11111111-1111-4111-8111-111111111111', now() - interval '35 minutes'),
  ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_fresh', null, now()),
  ('c1800000-0000-4000-8000-000000000018', 500, 'paid', 'pi_paid', null, now() - interval '2 hours');

select is(
  (public.list_abandoned_retail_orders()->0->>'payment_intent_id'),
  'pi_drv',
  'the list is oldest first and includes a drv: order'
);
select is(
  (public.list_abandoned_retail_orders()->1->>'payment_intent_id'),
  'pi_old',
  'a client UUID checkout is listed too'
);
select ok(
  not exists (
    select 1 from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' = 'pi_paid'
  ),
  'a paid order is not listed'
);

select throws_ok(
  $$update public.retail_orders set status = 'canceled' where stripe_payment_intent_id = 'pi_old'$$,
  '42501',
  'pending retail orders are canceled only after Stripe confirms the PaymentIntent',
  'a direct cancel is refused'
);
select is(
  public.cancel_abandoned_retail_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_old'),
    'pi_old'
  ),
  true,
  'the sweep can cancel after Stripe confirms'
);
select is(
  public.cancel_abandoned_retail_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_old'),
    'pi_old'
  ),
  true,
  'canceling the same order again is a no-op'
);
select is(
  public.cancel_abandoned_retail_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_paid'),
    'pi_paid'
  ),
  false,
  'a paid order is not canceled'
);

select public.note_unknown_sweep_intent('pi_missing');
select public.note_unknown_sweep_intent('pi_missing');
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_missing' and acknowledged_at is null),
  1,
  'an unknown PaymentIntent is logged once'
);
select public.clear_unknown_sweep_intent('pi_missing');
select ok(
  (select acknowledged_at is not null from private.backend_errors where intent_id = 'pi_missing'),
  'a resolved unknown PaymentIntent is cleared'
);

insert into private.cart_sweep (id, function_url, secret)
values (1, 'https://example.test/functions/v1/stripe-sweep-abandoned-carts', 'sweep-secret');
select throws_ok(
  $$select public.check_abandoned_cart_sweep()$$,
  'P0001',
  'abandoned cart sweep heartbeat is stale',
  'a configured sweep with no heartbeat fails loudly'
);
insert into private.cart_sweep_run (at) values (now());
select is(public.check_abandoned_cart_sweep(), 0, 'a fresh heartbeat passes');

select * from finish();
rollback;
