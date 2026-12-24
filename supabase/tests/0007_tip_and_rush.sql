-- Tip settlement locks and return-date behavior. Local database only.

begin;
select plan(19);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'orders' and column_name = 'rush'
  ),
  'the legacy column is still present'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'tip-a@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Tip A"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'tip-b@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Tip B"}', now(), now(), '', '', '', '', false, false);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, stripe_payment_method_id, rush
) values
  ('d1111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 'delivered', 2, '2026-06-01T18:00:00Z', true, 'charged', 'pm_tip', true),
  ('d2222222-2222-4222-8222-222222222222', '44444444-4444-4444-8444-444444444444', 'scheduled', 1, '2026-06-01T18:00:00Z', false, 'unpaid', null, false),
  ('d3333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444', 'delivered', 1, '2026-06-01T18:00:00Z', false, 'unpaid', 'pm_tip', true),
  ('d4444444-4444-4444-8444-444444444444', '44444444-4444-4444-8444-444444444444', 'delivered', 1, '2026-06-01T18:00:00Z', true, 'charged', 'pm_tip', false);

select is(
  (select service_date from public.stops where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_return'),
  (select service_date from public.stops where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup') + 1,
  'a true legacy flag does not schedule the return on the pickup day'
);
select is(
  (select service_date from public.stops where order_id = 'd4444444-4444-4444-8444-444444444444' and kind = 'laundry_return'),
  (select service_date from public.stops where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_return'),
  'return day does not depend on the legacy flag'
);

select is(
  (public.reserve_order_tip('d2222222-2222-4222-8222-222222222222', '44444444-4444-4444-8444-444444444444', 500)->>'code'),
  'not_delivered',
  'a tip cannot start before delivery'
);
select is(
  (public.reserve_order_tip('d3333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444', 500)->>'code'),
  'unpaid',
  'a tip cannot start before the laundry charge'
);
select is(
  (public.reserve_order_tip('d1111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 500)->>'code'),
  'create',
  'the first tip claims the order'
);
select is(
  (select pending_tip_cents from public.orders where id = 'd1111111-1111-4111-8111-111111111111'),
  500,
  'the claim stores the amount before a PaymentIntent exists'
);
select is(
  (public.reserve_order_tip('d1111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 300)->>'code'),
  'amount_reserved',
  'a second amount cannot replace the claim'
);
select is(
  (public.attach_tip_intent('d1111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 'pi_tip_500', 500)->>'code'),
  'attached',
  'the succeeded-path intent id is stored before confirm'
);
select is(
  (public.record_succeeded_tip('d1111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 'pi_tip_500', 500)->>'code'),
  'recorded',
  'tip_cents is written from the succeeded intent'
);
select is(
  (select tip_cents from public.orders where id = 'd1111111-1111-4111-8111-111111111111'),
  500,
  'the recorded tip is 500 cents'
);
select is(
  (public.record_succeeded_tip('d1111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 'pi_tip_300', 300)->>'code'),
  'already_tipped',
  'a later intent cannot overwrite the recorded tip'
);
select is(
  (select tip_cents from public.orders where id = 'd1111111-1111-4111-8111-111111111111'),
  500,
  'the first succeeded amount stays on the order'
);

do $$
begin
  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '44444444-4444-4444-8444-444444444444', 'role', 'authenticated')::text,
    true
  );
end $$;
set local role authenticated;

update public.orders
  set tip_cents = 900, pending_tip_cents = 900, stripe_tip_payment_intent_id = 'pi_client'
  where id = 'd4444444-4444-4444-8444-444444444444';

select is(
  (select tip_cents from public.orders where id = 'd4444444-4444-4444-8444-444444444444'),
  0,
  'an authenticated update cannot set tip_cents'
);
select is(
  (select pending_tip_cents from public.orders where id = 'd4444444-4444-4444-8444-444444444444'),
  0,
  'an authenticated update cannot set pending_tip_cents'
);
select is(
  (select stripe_tip_payment_intent_id from public.orders where id = 'd4444444-4444-4444-8444-444444444444'),
  null,
  'an authenticated update cannot set the tip PaymentIntent'
);

select throws_ok(
  $$ select public.reserve_order_tip('d4444444-4444-4444-8444-444444444444', '44444444-4444-4444-8444-444444444444', 500) $$,
  '42501',
  'permission denied for function reserve_order_tip',
  'members cannot call reserve_order_tip'
);

do $$
begin
  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '55555555-5555-4555-8555-555555555555', 'role', 'authenticated')::text,
    true
  );
end $$;

select is(
  (select count(*) from public.orders where id = 'd4444444-4444-4444-8444-444444444444'),
  0::bigint,
  'another member cannot read the tip row'
);

reset role;
do $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end $$;
set local role service_role;

update public.orders
  set tip_cents = 700, pending_tip_cents = 700, stripe_tip_payment_intent_id = 'pi_service'
  where id = 'd4444444-4444-4444-8444-444444444444';

select is(
  (select tip_cents from public.orders where id = 'd4444444-4444-4444-8444-444444444444'),
  700,
  'service_role can record the tip'
);

select * from finish();
rollback;
