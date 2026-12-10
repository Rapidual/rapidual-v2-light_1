-- Unpaid counted charges can block the next booking, and retries follow the settings row.

begin;
select plan(11);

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

select * from finish();
rollback;
