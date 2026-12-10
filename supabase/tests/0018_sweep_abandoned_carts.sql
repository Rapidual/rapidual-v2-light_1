-- pgTAP for the abandoned cart sweeper. A succeeded order is not listed.

begin;
select plan(10);

select ok(
  not has_function_privilege('anon', 'public.begin_abandoned_cart_sweep()', 'execute')
    and not has_function_privilege('authenticated', 'public.begin_abandoned_cart_sweep()', 'execute')
    and has_function_privilege('service_role', 'public.begin_abandoned_cart_sweep()', 'execute'),
  'only service_role can start a sweep'
);

select is(public.begin_abandoned_cart_sweep(), true, 'the first sweep takes the lease');
select is(public.begin_abandoned_cart_sweep(), false, 'a second sweep does not overlap');
select is(public.run_abandoned_cart_sweep(), 0, 'a held lease does not post another sweep');
select is(public.finish_abandoned_cart_sweep(), true, 'the lease is released');
select is(public.run_abandoned_cart_sweep(), 0, 'an unconfigured sweep does nothing');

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

insert into public.retail_orders (user_id, subtotal_cents, status, stripe_payment_intent_id, created_at)
values
  ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_old', now() - interval '31 minutes'),
  ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_fresh', now()),
  ('c1800000-0000-4000-8000-000000000018', 500, 'paid', 'pi_paid', now() - interval '2 hours');

insert into public.retail_orders (
  user_id, subtotal_cents, status, stripe_payment_intent_id, checkout_attempt_id, created_at
) values (
  'c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_drv',
  'drv:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  now() - interval '31 minutes'
);

select is(jsonb_array_length(public.list_abandoned_retail_orders()), 2, 'an old pending PaymentIntent is listed, including a derived key');
select ok(
  exists (
    select 1 from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' = 'pi_drv'
  ),
  'a drv: order is swept along with a pre-0014 pending order'
);
select ok(
  exists (
    select 1 from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' = 'pi_old'
  )
  and not exists (
    select 1 from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' in ('pi_fresh', 'pi_paid')
  ),
  'a paid order and a fresh checkout are not swept'
);

set local role authenticated;
select throws_ok(
  $$select public.list_abandoned_retail_orders()$$,
  '42501',
  'permission denied for function list_abandoned_retail_orders',
  'a member cannot list abandoned checkouts'
);

select * from finish();
rollback;
