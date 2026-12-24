-- A deletion_pending account cannot book. Local database only.

begin;
select plan(8);
-- 0047 closes real dates. This file books near today, so it starts with none.
delete from public.app_settings where key = 'closed_dates';

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'd5111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'pending-m@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Pending Member"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd5222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'active-m@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Active Member"}', now(), now(), '', '', '', '', false, false);

insert into public.orders (id, user_id, stage, bag_count, scheduled_for, paid, payment_status)
values (
  'd5333333-3333-4333-8333-333333333333',
  'd5222222-2222-4222-8222-222222222222',
  'picked_up',
  1,
  now() + interval '7 days',
  false,
  'method_saved'
);

select ok(
  (public.begin_account_deletion('d5222222-2222-4222-8222-222222222222')->>'blocked')::boolean,
  'an active order does not start deletion'
);
select ok(
  (select deletion_pending_at is null from public.profiles where id = 'd5222222-2222-4222-8222-222222222222'),
  'an active order leaves deletion_pending_at empty'
);

select ok(
  (public.begin_account_deletion('d5111111-1111-4111-8111-111111111111')->>'ok')::boolean,
  'a quiet account is marked deletion pending'
);

create temp table pending_stamp as
select deletion_pending_at as at
from public.profiles
where id = 'd5111111-1111-4111-8111-111111111111';

select ok(
  (public.begin_account_deletion('d5111111-1111-4111-8111-111111111111')->>'ok')::boolean,
  'a second mark is success'
);
select is(
  (select deletion_pending_at from public.profiles where id = 'd5111111-1111-4111-8111-111111111111'),
  (select at from pending_stamp),
  'a retry keeps the original pending timestamp'
);

select throws_ok(
  $$ insert into public.orders (user_id, bag_count, scheduled_for)
     values ('d5111111-1111-4111-8111-111111111111', 1, now() + interval '14 days') $$,
  'P0001',
  'This account is being deleted.',
  'a pending account cannot book laundry'
);
select throws_ok(
  $$ insert into public.retail_orders (user_id, subtotal_cents)
     values ('d5111111-1111-4111-8111-111111111111', 500) $$,
  'P0001',
  'This account is being deleted.',
  'a pending account cannot book a store order'
);

select set_config('request.jwt.claim.sub', 'd5111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', 'd5111111-1111-4111-8111-111111111111', 'role', 'authenticated')::text, true);
set local role authenticated;
select throws_ok(
  $$ update public.profiles set deletion_pending_at = null where id = 'd5111111-1111-4111-8111-111111111111' $$,
  '42501',
  'permission denied for table profiles',
  'a member cannot clear deletion_pending_at'
);
reset role;

select * from finish();
rollback;
