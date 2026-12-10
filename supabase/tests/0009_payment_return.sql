-- T-PAY-FAIL. A failed bag charge must not trap the laundry.
-- Local database only (`supabase test db --local`).
--
-- Returning the bags is allowed today while payment_status is "failed".
-- The status the product wants, payment_needed, is not in the check constraint.
-- That assertion is todo until the constraint and the charge path learn it.

begin;
select plan(3);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'e0a00000-0000-4000-8000-000000000001',
  'authenticated',
  'authenticated',
  'pay-fail@rapidual.test',
  'test-not-a-login',
  now(),
  '{"provider":"email","providers":["email"]}',
  '{"full_name":"Pay Fail"}',
  now(),
  now(),
  '', '', '', '',
  false,
  false
);

insert into public.orders (id, user_id, bag_count, scheduled_for, payment_status)
values (
  'e0a10000-0000-4000-8000-000000000011',
  'e0a00000-0000-4000-8000-000000000001',
  1,
  '2026-07-20T18:00:00Z',
  'failed'
);

-- No JWT, so the custody role check does not apply. The trigger still enforces
-- one legal step at a time, and it does not read payment_status.
update public.bags set custody = 'picked_up' where order_id = 'e0a10000-0000-4000-8000-000000000011';
update public.bags set custody = 'at_washhq' where order_id = 'e0a10000-0000-4000-8000-000000000011';
update public.bags set custody = 'counted' where order_id = 'e0a10000-0000-4000-8000-000000000011';
update public.bags set custody = 'washing' where order_id = 'e0a10000-0000-4000-8000-000000000011';
update public.bags set custody = 'ready' where order_id = 'e0a10000-0000-4000-8000-000000000011';
update public.bags set custody = 'out_for_delivery' where order_id = 'e0a10000-0000-4000-8000-000000000011';
update public.bags set custody = 'delivered' where order_id = 'e0a10000-0000-4000-8000-000000000011';

select is(
  (select custody::text from public.bags where order_id = 'e0a10000-0000-4000-8000-000000000011'),
  'delivered',
  'T-PAY-FAIL: a failed charge does not block the bags from being returned'
);
select is(
  (select payment_status from public.orders where id = 'e0a10000-0000-4000-8000-000000000011'),
  'failed',
  'T-PAY-FAIL: returning the bags leaves the failed charge in place'
);

select todo('T-PAY-FAIL: payment_needed is not a legal payment_status yet; a failed PaymentIntent still stores failed', 1);
select lives_ok(
  $$ update public.orders set payment_status = 'payment_needed' where id = 'e0a10000-0000-4000-8000-000000000011' $$,
  'T-PAY-FAIL: a failed PaymentIntent is stored as payment_needed'
);

select * from finish();
rollback;
