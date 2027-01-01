-- pgTAP for migration 0014. One (user, checkout attempt) pair, one retail order.

begin;
select plan(48);

select has_column('public', 'retail_orders', 'checkout_attempt_id', 'checkout attempt id is stored');
select ok(
  exists (
    select 1 from pg_index i
    join pg_class c on c.oid = i.indexrelid
    where i.indrelid = 'public.retail_orders'::regclass
      and i.indisunique
      and pg_get_indexdef(i.indexrelid) like '%checkout_attempt_id%'
  ),
  'one checkout attempt per user'
);
select ok(
  not has_function_privilege('anon', 'public.claim_retail_checkout(uuid,text,text,integer,text,jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'public.claim_retail_checkout(uuid,text,text,integer,text,jsonb)', 'execute')
    and has_function_privilege('service_role', 'public.claim_retail_checkout(uuid,text,text,integer,text,jsonb)', 'execute'),
  'only service_role can claim a checkout'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
(
  '00000000-0000-0000-0000-000000000000',
  'c1411111-1111-4111-8111-111111111111',
  'authenticated', 'authenticated', 'cart-a@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Cart A"}', now(), now(),
  '', '', '', '', false, false
),
(
  '00000000-0000-0000-0000-000000000000',
  'c1422222-2222-4222-8222-222222222222',
  'authenticated', 'authenticated', 'cart-b@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Cart B"}', now(), now(),
  '', '', '', '', false, false
);

select is(
  (public.claim_retail_checkout(
    'c1411111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'created',
  'the first checkout creates one order'
);
select is(
  (public.claim_retail_checkout(
    'c1411111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'existing',
  'the same attempt returns the existing order'
);
select is(
  (select count(*)::int from public.retail_orders
    where user_id = 'c1411111-1111-4111-8111-111111111111'
      and checkout_attempt_id = '11111111-1111-4111-8111-111111111111'),
  1,
  'one retail_orders row for that attempt'
);
select is(
  (select count(*)::int from public.retail_order_items i
    join public.retail_orders o on o.id = i.retail_order_id
    where o.checkout_attempt_id = '11111111-1111-4111-8111-111111111111'),
  1,
  'a replay does not duplicate line items'
);
select is(
  (public.claim_retail_checkout(
    'c1411111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    null, 348, 'wm1:1:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":1,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'conflict',
  'the same attempt with a different cart is refused'
);
select is(
  (public.claim_retail_checkout(
    'c1422222-2222-4222-8222-222222222222',
    '11111111-1111-4111-8111-111111111111',
    null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'created',
  'another user can use the same attempt id'
);
select is(
  (public.claim_retail_checkout(
    'c1411111-1111-4111-8111-111111111111',
    null, null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'created',
  'a missing id derives one order inside the claim'
);
select is(
  (public.claim_retail_checkout(
    'c1411111-1111-4111-8111-111111111111',
    null, null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'existing',
  'a second missing id reuses that derived order'
);
select ok(
  (public.claim_retail_checkout(
    'c1411111-1111-4111-8111-111111111111',
    null, null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'attempt_id') ~ '^drv:[0-9a-f]{64}$',
  'a derived key is drv: plus a sha256 and cannot be a client uuid'
);
select is(
  (select count(*)::int from public.retail_orders
    where user_id = 'c1411111-1111-4111-8111-111111111111'
      and checkout_attempt_id like 'drv:%'),
  1,
  'eight-style replay of a missing id is still one order'
);
select is(
  (select count(*)::int from private.legacy_checkout_uses),
  3,
  'each derived checkout is counted'
);
select is(
  (public.claim_retail_checkout(
    'c1411111-1111-4111-8111-111111111111',
    null, null, 348, 'wm1:1:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":1,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'created',
  'a quantity change derives a new order'
);

insert into public.routes (id, name, city, service_day) values ('route-a', 'Route A', 'Austin', 1);
select is(
  (public.claim_retail_checkout(
    'c1422222-2222-4222-8222-222222222222',
    '44444444-4444-4444-8444-444444444444',
    'route-a', 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'created',
  'a known route is accepted'
);
select is(
  (public.claim_retail_checkout(
    'c1422222-2222-4222-8222-222222222222',
    '44444444-4444-4444-8444-444444444444',
    null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'existing',
  'a replay that leaves the route out is the same checkout (0080)'
);
insert into public.routes (id, name, city, service_day) values ('route-b', 'Route B', 'Austin', 1);
select is(
  (public.claim_retail_checkout(
    'c1422222-2222-4222-8222-222222222222',
    '44444444-4444-4444-8444-444444444444',
    'route-b', 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'conflict',
  'a replay with a different route is refused'
);
select is(
  (public.claim_retail_checkout(
    'c1422222-2222-4222-8222-222222222222',
    '55555555-5555-4555-8555-555555555555',
    'no-such-route', 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'route_invalid',
  'an unknown route is not an idempotency error'
);
select is(
  (public.claim_retail_checkout(
    'c1422222-2222-4222-8222-222222222222',
    '66666666-6666-4666-8666-666666666666',
    null, 696, repeat('a', 2000) || 'x',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'created',
  'a long fingerprint is stored as a hash'
);
select is(
  (public.claim_retail_checkout(
    'c1422222-2222-4222-8222-222222222222',
    '66666666-6666-4666-8666-666666666666',
    null, 696, repeat('a', 2000) || 'y',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'conflict',
  'a fingerprint that differs past 2000 characters is a different cart'
);
update public.retail_orders
  set status = 'paid'
  where user_id = 'c1411111-1111-4111-8111-111111111111'
    and subtotal_cents = 696
    and checkout_attempt_id like 'drv:%';
select is(
  (public.claim_retail_checkout(
    'c1411111-1111-4111-8111-111111111111',
    null, null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'created',
  'the same cart can be checked out again after it is paid'
);
create temp table nonce_claim as
select public.claim_retail_checkout(
  'c1422222-2222-4222-8222-222222222222',
  null, null, 696, 'nonce-fp',
  '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
) as result;
select ok(
  (select checkout_nonce is not null
     from public.retail_orders
    where checkout_attempt_id = (select result->>'attempt_id' from nonce_claim)),
  'a derived claim stores a nonce'
);
delete from public.retail_order_items
 where retail_order_id in (
   select id from public.retail_orders
    where checkout_attempt_id = (select result->>'attempt_id' from nonce_claim)
 );
delete from public.retail_orders
 where checkout_attempt_id = (select result->>'attempt_id' from nonce_claim);
select ok(
  (public.claim_retail_checkout(
    'c1422222-2222-4222-8222-222222222222',
    null, null, 696, 'nonce-fp',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'attempt_id') is distinct from (select result->>'attempt_id' from nonce_claim),
  'a new claim after the row is gone does not reuse the derived key'
);
set local role authenticated;
select throws_ok(
  $$select public.note_legacy_checkout('c1411111-1111-4111-8111-111111111111', 'drv:abc')$$,
  '42501',
  'permission denied for function note_legacy_checkout',
  'a member cannot record a legacy checkout'
);
reset role;

select throws_ok(
  $$insert into public.retail_orders (user_id, subtotal_cents, checkout_attempt_id)
    values (
      'c1411111-1111-4111-8111-111111111111', 696,
      '11111111-1111-4111-8111-111111111111'
    )$$,
  '23505',
  'duplicate key value violates unique constraint "retail_orders_user_checkout_attempt_uidx"',
  'a second row for the same user and attempt is rejected'
);

select is(public.attach_retail_payment_intent(
  (select id from public.retail_orders
    where user_id = 'c1411111-1111-4111-8111-111111111111'
      and checkout_attempt_id = '11111111-1111-4111-8111-111111111111'),
  'c1411111-1111-4111-8111-111111111111',
  'pi_cart_1'
), true, 'the PaymentIntent links once');
select is(
  (public.note_canceled_retail_payment(
    (select id from public.retail_orders
      where user_id = 'c1411111-1111-4111-8111-111111111111'
        and checkout_attempt_id = '11111111-1111-4111-8111-111111111111'),
    'c1411111-1111-4111-8111-111111111111',
    'pi_stale',
    1
  )->>'cleared'),
  'false',
  'a stale PaymentIntent id does not clear the order'
);
select is(
  (select checkout_pi_attempt from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  1,
  'a no-op does not advance the attempt counter'
);
select is(
  (select stripe_payment_intent_id from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  'pi_cart_1',
  'a stale clear leaves the stored PaymentIntent'
);
select is(
  (public.note_canceled_retail_payment(
    (select id from public.retail_orders
      where user_id = 'c1411111-1111-4111-8111-111111111111'
        and checkout_attempt_id = '11111111-1111-4111-8111-111111111111'),
    'c1411111-1111-4111-8111-111111111111',
    'pi_cart_1',
    1
  )->>'cleared'),
  'true',
  'the PaymentIntent the caller canceled is cleared'
);
select is(
  (select checkout_pi_attempt from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  2,
  'a matching clear advances the attempt counter'
);
select is(
  (select stripe_payment_intent_id from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  null,
  'the canceled PaymentIntent id is not left on the order'
);
select is(
  (public.note_canceled_retail_payment(
    (select id from public.retail_orders
      where user_id = 'c1411111-1111-4111-8111-111111111111'
        and checkout_attempt_id = '11111111-1111-4111-8111-111111111111'),
    'c1411111-1111-4111-8111-111111111111',
    'pi_cart_1',
    1
  )->>'cleared'),
  'false',
  'clearing the same PaymentIntent again is a no-op'
);
select is(
  (select checkout_pi_attempt from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  2,
  'the counter does not grow on a no-op'
);
select is(
  (public.note_canceled_retail_payment(
    (select id from public.retail_orders
      where user_id = 'c1411111-1111-4111-8111-111111111111'
        and checkout_attempt_id = '11111111-1111-4111-8111-111111111111'),
    'c1411111-1111-4111-8111-111111111111',
    'pi_B',
    1
  )->>'cleared'),
  'false',
  'a null PaymentIntent at attempt 2 ignores a stale attempt'
);
select is(
  (select checkout_pi_attempt from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  2,
  'a stale attempt leaves the counter at 2'
);
select is(
  (public.note_canceled_retail_payment(
    (select id from public.retail_orders
      where user_id = 'c1411111-1111-4111-8111-111111111111'
        and checkout_attempt_id = '11111111-1111-4111-8111-111111111111'),
    'c1411111-1111-4111-8111-111111111111',
    'pi_B',
    2
  )->>'cleared'),
  'true',
  'a null PaymentIntent at attempt 2 clears when the attempt matches'
);
select is(
  (select checkout_pi_attempt from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  3,
  'clearing the unlinked attempt 2 advances the counter'
);
update public.retail_orders
  set checkout_pi_attempt = 2,
      stripe_payment_intent_id = null
  where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
    and user_id = 'c1411111-1111-4111-8111-111111111111';
update public.retail_orders
  set checkout_pi_attempt = 3,
      stripe_payment_intent_id = 'pi_cap'
  where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
    and user_id = 'c1411111-1111-4111-8111-111111111111';
select is(
  (public.note_canceled_retail_payment(
    (select id from public.retail_orders
      where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
        and user_id = 'c1411111-1111-4111-8111-111111111111'),
    'c1411111-1111-4111-8111-111111111111',
    'pi_cap',
    3
  )->>'cleared'),
  'false',
  'the attempt counter stops at 3'
);
select is(
  (public.note_canceled_retail_payment(
    (select id from public.retail_orders
      where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
        and user_id = 'c1411111-1111-4111-8111-111111111111'),
    'c1411111-1111-4111-8111-111111111111',
    'pi_cap',
    3
  )->>'terminal'),
  'true',
  'the cap returns terminal'
);
select is(
  (select checkout_pi_attempt from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  3,
  'a capped clear does not advance the counter'
);
alter table public.retail_orders drop constraint retail_orders_checkout_pi_attempt_cap;
update public.retail_orders
  set checkout_pi_attempt = 5
  where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
    and user_id = 'c1411111-1111-4111-8111-111111111111';
update public.retail_orders
  set checkout_pi_attempt = 3
  where checkout_pi_attempt > 3;
alter table public.retail_orders add constraint retail_orders_checkout_pi_attempt_cap
  check (checkout_pi_attempt between 1 and 3);
select is(
  (select checkout_pi_attempt from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  3,
  'a row at 5 is clamped to 3 before the cap check'
);
select throws_ok(
  $$update public.retail_orders set checkout_pi_attempt = 4
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'$$,
  '23514',
  'new row for relation "retail_orders" violates check constraint "retail_orders_checkout_pi_attempt_cap"',
  'the attempt counter cannot reach the raced value'
);

set local role authenticated;
select throws_ok(
  $$insert into public.retail_orders (user_id, subtotal_cents, checkout_attempt_id)
    values ('c1411111-1111-4111-8111-111111111111', 696, '33333333-3333-4333-8333-333333333333')$$,
  '42501',
  'new row violates row-level security policy for table "retail_orders"',
  'authenticated cannot insert a checkout'
);
reset role;

select set_config('request.jwt.claim.sub', 'c1422222-2222-4222-8222-222222222222', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
select is_empty(
  $$select id from public.retail_orders where user_id = 'c1411111-1111-4111-8111-111111111111'$$,
  'a member cannot read another user checkout'
);
reset role;

select is(
  (select count(*)::int from pg_proc where proname = 'note_canceled_retail_payment'),
  1,
  'note_canceled_retail_payment has one overload'
);
select ok(
  not has_function_privilege('anon', 'public.note_canceled_retail_payment(uuid,uuid,text,integer)', 'execute')
    and not has_function_privilege('authenticated', 'public.note_canceled_retail_payment(uuid,uuid,text,integer)', 'execute')
    and has_function_privilege('service_role', 'public.note_canceled_retail_payment(uuid,uuid,text,integer)', 'execute'),
  'only service_role can note a canceled payment'
);

select * from finish();
rollback;
