-- pgTAP for migration 0090. Local database only.
-- Refund totals, money invariants, and RLS: a customer reads their own
-- refund state, and nobody writes it from the client.

begin;
select no_plan();

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'a8400000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'refund-owner@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a8400000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'refund-other@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false);

insert into public.orders (id, user_id, stage, bag_count, scheduled_for, amount_cents, stripe_payment_intent_id, paid, payment_status)
values
  ('b8400000-0000-4000-8000-000000000001', 'a8400000-0000-4000-8000-000000000001', 'delivered', 3, now(), 1800, 'pi_refund_laundry', true, 'paid'),
  ('b8400000-0000-4000-8000-000000000002', 'a8400000-0000-4000-8000-000000000001', 'delivered', 3, now(), 1800, 'pi_refund_unpaid', false, 'charging');

insert into public.retail_orders (id, user_id, status, subtotal_cents, stripe_payment_intent_id)
values ('c8400000-0000-4000-8000-000000000001', 'a8400000-0000-4000-8000-000000000001', 'paid', 1500, 'pi_refund_cart');

insert into public.shop_orders (
  id, user_id, client_request_id, line1, city, zip, lat, lng,
  items_cents, delivery_cents, tax_bps, tax_cents, state
) values (
  'd8400000-0000-4000-8000-000000000001',
  'a8400000-0000-4000-8000-000000000001',
  'e8400000-0000-4000-8000-000000000001',
  '1 Refund St', 'Newport Beach', '92660', 33.62, -117.88,
  3000, 599, 775, 233, 'confirmed'
);
insert into private.shop_payments (order_id, status, held_cents, captured_cents, stripe_payment_intent_id)
values ('d8400000-0000-4000-8000-000000000001', 'captured', 3832, 3832, 'pi_refund_shop');
update public.shop_orders set payment_status = 'paid' where id = 'd8400000-0000-4000-8000-000000000001';

select has_column('public', 'orders', 'amount_refunded', 'laundry orders store amount_refunded');
select has_column('public', 'orders', 'refund_status', 'laundry orders store refund_status');
select has_column('public', 'retail_orders', 'amount_refunded', 'cart orders store amount_refunded');
select has_column('public', 'shop_orders', 'refund_status', 'store orders store refund_status');
select has_column('public', 'retail_orders', 'payment_status', 'cart orders store payment_status');
select has_column('public', 'shop_orders', 'payment_status', 'store orders store payment_status');

select is(
  (public.record_order_refund('pi_refund_laundry', 500, 1800)->>'refund_status'),
  'partial',
  'a partial laundry refund is partial'
);
select is(
  (select amount_refunded from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  500,
  'partial refund stores the cumulative cents'
);
select is(
  (select payment_status from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  'partially_refunded',
  'paid moves to partially_refunded'
);
select is(
  (select stage::text from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  'delivered',
  'a refund does not roll back the booking'
);

select is(
  (public.record_order_refund('pi_refund_laundry', 500, 1800)->>'amount_refunded'),
  '500',
  'replaying the same cumulative total does not add cents'
);
select is(
  (select amount_refunded from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  500,
  'the stored total stays 500 after a replay'
);

select is(
  (public.record_order_refund('pi_refund_laundry', 1800, 1800)->>'refund_status'),
  'full',
  'a full laundry refund is full'
);
select is(
  (select payment_status from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  'refunded',
  'partially_refunded moves to refunded'
);
select ok(
  (select paid from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  'paid stays true so a retry does not charge again'
);

select is(
  (public.record_order_refund('pi_refund_laundry', 0, 1800)->>'payment_status'),
  'paid',
  'a failed refund returns refunded to paid'
);

select is(
  (public.record_order_refund('pi_refund_cart', 400, 1500)->>'payment_status'),
  'partially_refunded',
  'a partial cart refund moves paid to partially_refunded'
);
select is(
  (select refund_status from public.retail_orders where id = 'c8400000-0000-4000-8000-000000000001'),
  'partial',
  'the cart stores partial'
);
select is(
  (select status from public.retail_orders where id = 'c8400000-0000-4000-8000-000000000001'),
  'paid',
  'the cart fulfillment status stays paid'
);
select is(
  (public.record_order_refund('pi_refund_cart', 400, 1500)->>'amount_refunded'),
  '400',
  'a cart replay of the same cumulative total does not add cents'
);
select is(
  (public.record_order_refund('pi_refund_cart', 1500, 1500)->>'payment_status'),
  'refunded',
  'a full cart refund moves partially_refunded to refunded'
);
select is(
  (public.record_order_refund('pi_refund_cart', 0, 1500)->>'payment_status'),
  'paid',
  'a failed cart refund returns refunded to paid'
);
select is(
  (public.record_order_refund('pi_refund_shop', 700, 3832)->>'payment_status'),
  'partially_refunded',
  'a partial store refund moves paid to partially_refunded'
);
select is(
  (public.record_order_refund('pi_refund_shop', 3832, 3832)->>'payment_status'),
  'refunded',
  'a full store refund moves partially_refunded to refunded'
);
select is(
  (select state from public.shop_orders where id = 'd8400000-0000-4000-8000-000000000001'),
  'confirmed',
  'a store refund does not roll back the booking'
);
select is(
  (public.record_order_refund('pi_refund_shop', 0, 3832)->>'payment_status'),
  'paid',
  'a failed store refund returns refunded to paid'
);

select is(
  (public.record_order_refund('pi_missing_refund', 100, 1800)->>'outcome'),
  'unknown',
  'an unknown PaymentIntent is reported'
);
select is(
  (public.record_order_refund('pi_refund_laundry', 1900, 1800)->>'outcome'),
  'over_refund',
  'a refund greater than the charge is refused'
);
select is(
  (select amount_refunded from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  0,
  'an over-refund does not change the stored total'
);
select is(
  (public.record_order_refund('pi_refund_unpaid', 1800, 1800)->>'outcome'),
  'illegal',
  'an unpaid laundry order cannot move to refunded'
);

select public.finish_laundry_charge('b8400000-0000-4000-8000-000000000001', 'pi_refund_laundry');
select public.record_order_refund('pi_refund_laundry', 1800, 1800);
select public.finish_laundry_charge('b8400000-0000-4000-8000-000000000001', 'pi_refund_laundry');
select is(
  (select payment_status from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  'refunded',
  'a succeeded replay does not move a refunded order back to paid'
);

select throws_ok(
  $$ select public.record_order_refund('pi_refund_laundry', -1, 1800) $$,
  '22023',
  'refund totals require an intent and a positive charge',
  'negative refund cents are rejected'
);

select set_config('request.jwt.claim.sub', 'a8400000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"a8400000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select refund_status || ':' || amount_refunded::text from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  'full:1800',
  'the customer reads their own laundry refund state'
);
select is(
  (select payment_status from public.retail_orders where id = 'c8400000-0000-4000-8000-000000000001'),
  'paid',
  'the customer reads their own cart refund state'
);
select lives_ok(
  $$ update public.retail_orders set payment_status = 'refunded', amount_refunded = 1, refund_status = 'full' where id = 'c8400000-0000-4000-8000-000000000001' $$,
  'the owner can send a cart update'
);
select lives_ok(
  $$ update public.orders set amount_refunded = 1, refund_status = 'none', payment_status = 'paid' where id = 'b8400000-0000-4000-8000-000000000001' $$,
  'the owner can send an update'
);
select throws_ok(
  $$ select public.record_order_refund('pi_refund_laundry', 100, 1800) $$,
  '42501',
  'permission denied for function record_order_refund',
  'the customer cannot record a refund'
);

reset role;
select is(
  (select amount_refunded || ':' || refund_status || ':' || payment_status from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  '1800:full:refunded',
  'the client update did not write refund state'
);
select is(
  (select payment_status || ':' || refund_status from public.retail_orders where id = 'c8400000-0000-4000-8000-000000000001'),
  'paid:none',
  'the client update did not write cart refund state'
);

select set_config('request.jwt.claim.sub', 'a8400000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"a8400000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select is_empty(
  $$ select id from public.orders where id = 'b8400000-0000-4000-8000-000000000001' $$,
  'another customer cannot read that laundry refund'
);
select is_empty(
  $$ select id from public.retail_orders where id = 'c8400000-0000-4000-8000-000000000001' $$,
  'another customer cannot read that cart refund'
);
reset role;

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
set local role anon;
-- Refused outright since 0133. Before it, the update found no row of theirs.
savepoint anon_write;
update public.orders set refund_status = 'none', amount_refunded = 0
  where id = 'b8400000-0000-4000-8000-000000000001';
rollback to anon_write;
reset role;
select is(
  (select amount_refunded || ':' || refund_status from public.orders where id = 'b8400000-0000-4000-8000-000000000001'),
  '1800:full',
  'anon cannot write laundry refund state'
);

-- Main already stores admin refunds in private.order_refunds, including
-- reason, note, and request_id from 0083. This migration does not recreate
-- that table or write it. Stripe's cumulative total stays on the order.
select has_column('private', 'order_refunds', 'reason', 'admin refunds keep the reason column');
select has_column('private', 'order_refunds', 'note', 'admin refunds keep the note column');
select has_column('private', 'order_refunds', 'request_id', 'admin refunds keep the request id');
create temp table refund_ledger_before as
  select count(*)::int as n from private.order_refunds;
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.record_order_refund('pi_refund_laundry', 1800, 1800);
select is(
  (select count(*)::int from private.order_refunds),
  (select n from refund_ledger_before),
  'recording a Stripe refund does not write private.order_refunds'
);

-- Main never added partially_refunded or refunded. 0087 only compares
-- payment_status to refunded. Reapplying keeps those values legal.
\ir 0090_apply_body.sqlinc
select ok(
  (select pg_get_constraintdef(oid) from pg_constraint where conname = 'orders_payment_status_check') like '%partially_refunded%'
    and (select pg_get_constraintdef(oid) from pg_constraint where conname = 'orders_payment_status_check') like '%refunded%',
  'laundry payment_status still allows partially_refunded and refunded after a second apply'
);
select lives_ok(
  $$ update public.orders set payment_status = 'refunded' where id = 'b8400000-0000-4000-8000-000000000001' $$,
  'refunded stays a legal laundry payment status'
);
select has_column('private', 'order_refunds', 'reason', 'a second apply leaves the admin refund columns');
select * from finish();
rollback;
