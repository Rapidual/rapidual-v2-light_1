-- pgTAP for migration 0101. Local database only.

begin;
select no_plan();

select is(public.checkout_integrity(), false, 'checkout integrity stays off');
select is(public.quote_laundry_charge(1) ->> 'amount_cents', '700', 'one bag is $7');
select is(public.quote_laundry_charge(2) ->> 'amount_cents', '1300', 'two bags are $6.50 each');
select is(public.quote_laundry_charge(3) ->> 'amount_cents', '1800', 'three bags are $6 each');
select is(public.quote_laundry_charge(4) ->> 'amount_cents', '2200', 'four bags are $5.50 each');
select is(public.quote_laundry_charge(5) ->> 'amount_cents', '2500', 'five bags are $5 each');
select is(public.quote_laundry_charge(3, 'welcome15') ->> 'amount_cents', '1530', 'welcome15 takes 15 percent');
select is(public.quote_laundry_charge(1, 'FREEDEL') ->> 'amount_cents', '200', 'FREEDEL takes $5');
select is(public.quote_laundry_charge(2, 'CR500-ABC234') ->> 'amount_cents', '800', 'a credit code takes its cents');
select is(public.quote_laundry_charge(3, 'HALF_OFF') ->> 'promo_code', null, 'an unknown code is ignored');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'a94a94a1-94a9-4494-8494-949494949494',
  'authenticated', 'authenticated', 'integrity@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Integrity"}',
  now(), now(), '', '', '', '', false, false
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, counted_at, amount_cents, promo_code
) values (
  'b94b94b1-94b9-4494-8494-949494949494',
  'a94a94a1-94a9-4494-8494-949494949494',
  'delivered', 3, '2026-06-01T18:00:00Z', false, 'payment_needed', now(), 1800, 'WELCOME15'
);

-- Flag off: a wrong amount still claims, same as 0016.
select is(
  public.claim_laundry_payment('b94b94b1-94b9-4494-8494-949494949494', 1400, 3) ->> 'action',
  'claimed',
  'flag off does not reprice the laundry claim'
);
update public.payments set status = 'canceled', finished_at = now()
  where order_id = 'b94b94b1-94b9-4494-8494-949494949494' and status = 'processing';

update public.app_settings set value = '{"enabled": true}' where key = 'checkout_integrity';
select is(public.checkout_integrity(), true, 'the switch can be turned on');

select is(
  public.claim_laundry_payment('b94b94b1-94b9-4494-8494-949494949494', 1800, 3) ->> 'action',
  'price_mismatch',
  'flag on refuses a laundry amount that is not the promo quote'
);
select is(
  public.claim_laundry_payment('b94b94b1-94b9-4494-8494-949494949494', 1530, 3) ->> 'action',
  'claimed',
  'flag on claims the server quote'
);

select is(
  public.claim_retail_checkout(
    'a94a94a1-94a9-4494-8494-949494949494',
    '11111111-1111-4111-8111-111111111194',
    null,
    2,
    'tamper',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Milk","qty":2,"unit_price_cents":1}]'::jsonb
  ) ->> 'outcome',
  'invalid',
  'flag on refuses a cart line that is not the catalog price'
);
select is(
  public.claim_retail_checkout(
    'a94a94a1-94a9-4494-8494-949494949494',
    '22222222-2222-4222-8222-222222222294',
    null,
    696,
    'catalog',
    '[{"product_id":"wm1","retailer_id":"walmart","name":"Whole Milk, 1 gal","qty":2,"unit_price_cents":348}]'::jsonb
  ) ->> 'outcome',
  'created',
  'flag on accepts the catalog cart'
);

-- The counted laundry order is still unpaid. A later booking needs it settled.
update public.orders
  set paid = true, payment_status = 'paid'
  where id = 'b94b94b1-94b9-4494-8494-949494949494';

insert into public.orders (id, user_id, stage, bag_count, scheduled_for, promo_code)
values (
  'c94c94c1-94c9-4494-8494-949494949494',
  'a94a94a1-94a9-4494-8494-949494949494',
  'scheduled', 1, '2026-08-05T18:00:00Z', 'RAPID15'
);
select is(
  (select count(*)::int from private.promo_redemptions
    where user_id = 'a94a94a1-94a9-4494-8494-949494949494' and promo_code = 'RAPID15'),
  1,
  'flag on records the promo redemption'
);
select throws_ok(
  $$ insert into public.orders (id, user_id, stage, bag_count, scheduled_for, promo_code)
     values ('d94d94d1-94d9-4494-8494-949494949494', 'a94a94a1-94a9-4494-8494-949494949494', 'scheduled', 1, '2026-08-06T18:00:00Z', 'RAPID15') $$,
  'You already used that code.',
  'a second booking cannot redeem the same code'
);
delete from public.orders where id = 'c94c94c1-94c9-4494-8494-949494949494';
select is(
  (select count(*)::int from private.promo_redemptions
    where user_id = 'a94a94a1-94a9-4494-8494-949494949494' and promo_code = 'RAPID15'),
  0,
  'canceling the pickup frees the code'
);

select * from finish();
rollback;
