-- INSERT branch of protect_order_payment_fields, plus tip_charged_at writes
-- that change null to a real timestamp. 27 assertions.
-- Pickup is the next Tuesday 08:30 America/Los_Angeles, ZIP 92618.

begin;
select plan(27);
-- 0046 stops a driver from reaching the row at all. This file tests the trigger
-- behind that, so 0046 comes off first.
\ir 0046_rollback_body.sqlinc

create temp table fixture_pickup as
select (
  (
    (now() at time zone 'America/Los_Angeles')::date
    + (((2 - extract(dow from (now() at time zone 'America/Los_Angeles'))::int + 7) % 7))
    + case
        when extract(dow from (now() at time zone 'America/Los_Angeles'))::int = 2 then 7
        else 0
      end
  )::timestamp + time '08:30'
) at time zone 'America/Los_Angeles' as scheduled_for;
grant select on fixture_pickup to anon, authenticated, service_role;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'e15c0000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated', 'gap-customer@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Gap Customer"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'e15d0000-0000-4000-8000-0000000000d1', 'authenticated', 'authenticated', 'gap-driver@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Gap Driver"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true
where id = 'e15d0000-0000-4000-8000-0000000000d1';

insert into public.addresses (id, user_id, line1, city, state, zip, lat, lng)
values (
  'e15a0000-0000-4000-8000-0000000000a1',
  'e15c0000-0000-4000-8000-0000000000c1',
  '15 Gap St', 'Irvine', 'CA', '92618', 33.65, -117.74
);

select set_config('request.jwt.claim.sub', 'e15c0000-0000-4000-8000-0000000000c1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"e15c0000-0000-4000-8000-0000000000c1","role":"authenticated"}',
  true
);
set local role authenticated;

insert into public.orders (
  id, user_id, address_id, stage, bag_count, per_bag_price, scheduled_for,
  paid, amount_cents, payment_status, counted_at,
  stripe_payment_intent_id, stripe_payment_method_id, stripe_tip_payment_intent_id,
  pending_tip_cents, tip_cents, tip_status, tip_charged_at,
  payment_failed_at, charge_retry_count, charge_last_attempt_at,
  laundry_charge_token, laundry_charge_locked_at
) values (
  'e15b0000-0000-4000-8000-0000000000b1',
  'e15c0000-0000-4000-8000-0000000000c1',
  'e15a0000-0000-4000-8000-0000000000a1',
  'scheduled', 3, 7.00, (select scheduled_for from fixture_pickup),
  true, 2100, 'charged', now(),
  'pi_gap_insert', 'pm_gap_insert', 'pi_gap_tip',
  800, 800, 'charged', '2026-08-01 12:00:00+00',
  now(), 4, now(),
  '22222222-2222-4222-8222-222222222222', now()
);

reset role;
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '', true);

select is((select count(*)::int from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 1, 'insert: the customer row was stored');
select is((select paid from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), false, 'insert: paid is forced false');
select ok((select amount_cents is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: amount_cents is forced null');
select ok((select stripe_payment_intent_id is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: stripe_payment_intent_id is forced null');
select ok((select stripe_payment_method_id is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: stripe_payment_method_id is forced null');
select ok((select stripe_tip_payment_intent_id is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: stripe_tip_payment_intent_id is forced null');
select is((select pending_tip_cents from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 0, 'insert: pending_tip_cents is forced 0');
select is((select tip_cents from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 0, 'insert: tip_cents is forced 0');
select is((select payment_status from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'unpaid', 'insert: payment_status is forced unpaid');
select ok((select counted_at is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: counted_at is forced null');
select ok((select payment_failed_at is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: payment_failed_at is forced null');
select is((select charge_retry_count from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 0, 'insert: charge_retry_count is forced 0');
select ok((select charge_last_attempt_at is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: charge_last_attempt_at is forced null');
select ok((select laundry_charge_token is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: laundry_charge_token is forced null');
select ok((select laundry_charge_locked_at is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: laundry_charge_locked_at is forced null');
select is((select tip_status from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'none', 'insert: tip_status is forced none');
select ok((select tip_charged_at is null from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'), 'insert: tip_charged_at is forced null');

-- A second order whose tip_charged_at stays null, so the update is a real change.
insert into public.orders (
  id, user_id, address_id, stage, bag_count, scheduled_for, tip_charged_at
) values (
  'e15e0000-0000-4000-8000-0000000000e1',
  'e15c0000-0000-4000-8000-0000000000c1',
  'e15a0000-0000-4000-8000-0000000000a1',
  'scheduled', 1, (select scheduled_for from fixture_pickup), null
);

update public.stops
set assigned_driver_id = 'e15d0000-0000-4000-8000-0000000000d1'
where order_id = 'e15e0000-0000-4000-8000-0000000000e1'
  and kind = 'laundry_pickup';

select set_config('request.jwt.claim.sub', 'e15c0000-0000-4000-8000-0000000000c1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"e15c0000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
set local role authenticated;
do $$
declare
  n int;
begin
  update public.orders
  set tip_charged_at = '2026-08-01 12:00:00+00'
  where id = 'e15e0000-0000-4000-8000-0000000000e1';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'customer tip_charged_at update touched % rows', n;
  end if;
end $$;
reset role;

select set_config('request.jwt.claim.sub', 'e15d0000-0000-4000-8000-0000000000d1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"e15d0000-0000-4000-8000-0000000000d1","role":"authenticated"}', true);
set local role authenticated;
do $$
declare
  n int;
begin
  update public.orders
  set tip_charged_at = '2026-08-02 12:00:00+00'
  where id = 'e15e0000-0000-4000-8000-0000000000e1';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'driver tip_charged_at update touched % rows', n;
  end if;
end $$;
reset role;

select set_config('request.jwt.claim.sub', 'e15d0000-0000-4000-8000-0000000000d1', true);
select set_config('request.jwt.claim.role', 'anon', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$
begin
  update public.orders
  set tip_charged_at = '2026-08-03 12:00:00+00'
  where id = 'e15e0000-0000-4000-8000-0000000000e1';
exception
  when insufficient_privilege then
    null;
end $$;
reset role;
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '', true);

select ok(
  (select tip_charged_at is null from public.orders where id = 'e15e0000-0000-4000-8000-0000000000e1'),
  'customer cannot write a tip_charged_at over null'
);
select ok(
  (select tip_charged_at is null from public.orders where id = 'e15e0000-0000-4000-8000-0000000000e1'),
  'driver cannot write a tip_charged_at over null'
);
select ok(
  (select tip_charged_at is null from public.orders where id = 'e15e0000-0000-4000-8000-0000000000e1'),
  'anon cannot write a tip_charged_at over null'
);

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
update public.orders
set tip_charged_at = '2026-08-04 12:00:00+00',
    laundry_charge_token = '33333333-3333-4333-8333-333333333333'
where id = 'e15e0000-0000-4000-8000-0000000000e1';
reset role;

select is(
  (select tip_charged_at from public.orders where id = 'e15e0000-0000-4000-8000-0000000000e1'),
  '2026-08-04 12:00:00+00'::timestamptz,
  'service_role can set tip_charged_at'
);
select is(
  (select laundry_charge_token from public.orders where id = 'e15e0000-0000-4000-8000-0000000000e1'),
  '33333333-3333-4333-8333-333333333333'::uuid,
  'service_role can set laundry_charge_token'
);

select ok(
  position('tg_op = ''INSERT''' in pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)) > 0,
  'the guard has an INSERT branch'
);
select ok(
  position('new.tip_charged_at := null' in pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)) > 0,
  'the INSERT branch clears tip_charged_at'
);
select is(
  (select bag_count from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'),
  3,
  'insert leaves bag_count alone'
);
select is(
  (select per_bag_price from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'),
  7.00,
  'insert leaves per_bag_price alone'
);
select is(
  (select stage::text from public.orders where id = 'e15b0000-0000-4000-8000-0000000000b1'),
  'scheduled',
  'insert leaves the requested stage'
);

select * from finish();
rollback;
