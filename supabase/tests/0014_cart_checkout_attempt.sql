-- pgTAP for migration 0014. One (user, checkout attempt) pair, one retail order.

begin;
select plan(19);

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
    'legacy:abc123',
    null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'created',
  'a legacy server key creates one order'
);
select is(
  (public.claim_retail_checkout(
    'c1411111-1111-4111-8111-111111111111',
    'legacy:abc123',
    null, 696, 'wm1:2:348',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":348}]'::jsonb
  )->>'outcome'),
  'existing',
  'the same legacy key returns that order'
);
select public.note_legacy_checkout('c1411111-1111-4111-8111-111111111111', 'legacy:abc123');
select public.note_legacy_checkout('c1411111-1111-4111-8111-111111111111', 'legacy:abc123');
select is(
  (select count(*)::int from private.legacy_checkout_uses),
  2,
  'each legacy checkout is counted'
);
set local role authenticated;
select throws_ok(
  $$select public.note_legacy_checkout('c1411111-1111-4111-8111-111111111111', 'legacy:abc123')$$,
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
select is(public.note_canceled_retail_payment(
  (select id from public.retail_orders
    where user_id = 'c1411111-1111-4111-8111-111111111111'
      and checkout_attempt_id = '11111111-1111-4111-8111-111111111111'),
  'c1411111-1111-4111-8111-111111111111'
), 2, 'a canceled PaymentIntent advances the key and clears the stored id');
select is(
  (select stripe_payment_intent_id from public.retail_orders
    where checkout_attempt_id = '11111111-1111-4111-8111-111111111111'
      and user_id = 'c1411111-1111-4111-8111-111111111111'),
  null,
  'the canceled PaymentIntent id is not left on the order'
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

select * from finish();
rollback;
