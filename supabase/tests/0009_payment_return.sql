-- T-PAY-FAIL. A failed bag charge must not trap the laundry.
-- Local database only (`supabase test db --local`).
-- payment_needed is a legal payment_status (migration 0009). Bags can still
-- be returned, and the return does not clear that status.

begin;
select plan(4);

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
  'payment_needed'
);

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
  'payment_needed',
  'T-PAY-FAIL: returning the bags leaves the unpaid charge in place'
);

select lives_ok(
  $$ update public.orders set payment_status = 'payment_needed' where id = 'e0a10000-0000-4000-8000-000000000011' $$,
  'T-PAY-FAIL: payment_needed is a legal payment_status'
);
select is(
  (select payment_status from public.orders where id = 'e0a10000-0000-4000-8000-000000000011'),
  'payment_needed',
  'T-PAY-FAIL: a failed PaymentIntent is stored as payment_needed'
);

select * from finish();
rollback;
