-- pgTAP for migration 0066. Local database only. The Stripe side is in
-- packages/utils/src/driverPayouts.test.ts and qa/shop/checkout-e2e.mjs.

begin;
select no_plan();
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', ('a6600000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', name || '-66@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
from (values (1, 'shopper'), (2, 'owner'), (3, 'boss'), (4, 'rival')) v(n, name);
create function public.uid(p int) returns uuid language sql immutable as $$ select ('a6600000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.st(p int) returns uuid language sql immutable as $$ select ('b6600000-0000-4000-8000-00000000000' || p)::uuid $$;
update public.profiles set is_admin = true where id = public.uid(3);
create function public.t_as(p int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', public.uid(p)::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
    set_config('request.jwt.claims', json_build_object('sub', public.uid(p), 'role', 'authenticated')::text, true);
end $$;
insert into public.partners (id, name, contact_name, phone, status) values (public.uid(2), 'Test One', 'Tess', '9495550100', 'applied'), (public.uid(4), 'Test Two', 'Rae', '9495550101', 'applied');
insert into public.partner_members (partner_id, user_id) values (public.uid(2), public.uid(2)), (public.uid(4), public.uid(4));
select public.t_as(3);
select public.review_partner(public.uid(2), 'approved');
select ok((select approved_at is not null from public.partners where id = public.uid(2)), 'the first approval is remembered');
update public.partners set approved_at = now() - interval '10 days' where id = public.uid(2);
select public.review_partner(public.uid(2), 'paused', 'Back soon');
select public.review_partner(public.uid(2), 'approved');
select ok((select approved_at < now() - interval '9 days' from public.partners where id = public.uid(2)), 'and pausing doesn''t restart the free days');
update public.partners set status = 'approved' where id = public.uid(4);
update public.partners set approved_at = now() - interval '61 days' where id = public.uid(4);
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values
  (public.st(1), public.uid(2), 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, 'live'),
  (public.st(2), public.uid(4), 'Test Party', 'party', '2 Test Way', 'Costa Mesa', '92627', 33.63, -117.91, 'live');

-- One order from both, closed before this Monday: $20.00 and $33.33. One of the first store's two things was out.
create function public.t_order(p int, p_closed timestamptz) returns uuid language plpgsql as $$
declare v uuid := ('d6600000-0000-4000-8000-00000000000' || p)::uuid;
begin
  insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, closed_at, final_items_cents, final_tax_cents)
  values (v, public.uid(1), gen_random_uuid(), '92660', 7333, 599, 775, 568, 'confirmed', p_closed, p_closed, 5333, 413);
  insert into public.shop_order_stores (order_id, store_id, store_name, state) values (v, public.st(1), 'Test Gifts', 'confirmed'), (v, public.st(2), 'Test Party', 'confirmed');
  insert into public.shop_order_items (order_id, store_id, name, price_cents, qty, confirmed_qty) values (v, public.st(1), 'Mug', 2000, 2, 1), (v, public.st(2), 'Balloons', 3333, 1, 1);
  insert into private.shop_payments (order_id, status, held_cents, stripe_payment_intent_id) values (v, 'held', 8500, 'pi_66_' || p);
  return v;
end $$;
create temporary table o as select public.t_order(1, private.pay_week_start() - interval '1 day') as id;
select is((select string_agg(commission_bps::text, ',' order by store_name) from public.shop_order_stores where order_id = (select id from o)), '0,1500', 'nothing for the first 60 days, then 15%');
select private.post_sales();
select is((select count(*)::int from private.partner_ledger), 0, 'nothing is earned until the shopper''s card is charged');
update private.shop_payments set status = 'captured', captured_cents = 6345;
update public.partners set commission_bps = 2500;
select private.post_sales();
select private.post_sales();
select is((select string_agg(amount_cents || '/' || commission_cents, ',' order by amount_cents) from private.partner_ledger), '2000/0,2833/500', 'each store''s share, once, at the rate when it was ordered. No tax, no delivery.');
select throws_ok($$ update private.partner_ledger set amount_cents = 99999 $$, '42501', null, 'an amount can''t be changed');
select throws_ok($$ delete from private.partner_ledger $$, '42501', null, 'or deleted');

-- Who sees what
select public.t_as(2);
set local role authenticated;
select is((public.my_sales() ->> 'owed_cents')::int, 2000, 'a store sees its own');
select is((public.my_sales() ->> 'commission_bps')::int, 0, 'and its rate today');
select throws_ok($$ select * from private.partner_ledger $$, '42501', null, 'and nobody else''s');
select throws_ok($$ select public.claim_partner_payouts(false) $$, '42501', null, 'and can''t pay itself');
select throws_ok($$ select public.refund_shop_items(gen_random_uuid(), '[]', 'x') $$, '42501', null, 'the old way to refund is closed');
select throws_ok($$ select * from public.admin_shop_orders() $$, '42501', null, 'and the admin''s list is the admin''s');
reset role;
select public.t_as(1);
select throws_ok($$ select public.my_sales() $$, '42501', null, 'a shopper has none');

-- Refunds
create function public.it(p text) returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('id', id, 'qty', 1)) from public.shop_order_items where name = p order by order_id limit 1 $$;
select public.t_as(1);
select throws_ok($$ select public.refund_shop_order((select id from o), public.it('Balloons'), 'mine', true) $$, '42501', null, 'only an admin refunds');
select public.t_as(3);
select throws_ok($$ select public.refund_shop_order((select id from o), public.it('Balloons'), 'popped', null) $$, '22023', null, 'and says whose fault it was');
select is(public.refund_shop_order((select id from o), public.it('Balloons'), 'The driver popped them', false), 6345 - (2000 + 155 + 599), 'the shopper gets the item and its tax');
select is((select jsonb_array_length(stores) from public.admin_shop_orders()), 2, 'the admin sees both stores');
select is((select refunded_cents from public.admin_shop_orders()), 3591, 'and what went back');
update private.shop_refunds set status = 'succeeded';
select private.post_sales();
select is((select sum(amount_cents)::int from private.partner_ledger where partner_id = public.uid(4)), 2833, 'our fault: the store keeps its money');
select public.refund_shop_order((select id from o), public.it('Mug'), 'It arrived cracked', true);
select private.post_sales();
select is((select sum(amount_cents)::int from private.partner_ledger where partner_id = public.uid(2)), 2000, 'the store''s fault, but nothing comes out until Stripe has the refund');
update private.shop_refunds set status = 'pending' where status = 'new';
select private.post_sales();
select private.post_sales();
select is((select sum(amount_cents)::int from private.partner_ledger where partner_id = public.uid(2)), 0, 'then its share comes back, once');

-- Payouts
select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
select is((select count(*)::int from public.partner_accounts_due()), 0, 'off: nobody is paid');
update public.app_settings set value = '{"mode": "test"}' where key = 'partner_payouts';
select is((public.partner_payout_account(public.uid(4)) ->> 'owner')::uuid, public.uid(4), 'the account belongs to the partner');
select is(public.partner_payout_account(public.uid(1)), null, 'a shopper has none');
select is(public.save_partner_payout_account(public.uid(4), false, 'acct_1', false, true), 'acct_1', 'an account');
select is(public.save_partner_payout_account(public.uid(4), false, 'acct_2', true, false), 'acct_1', 'the first one stays');
select is((select count(*)::int from public.claim_partner_payouts(false)), 0, 'not until Stripe says it''s ready');
select public.save_partner_payout_account(public.uid(4), false, 'acct_1', true, false);
select public.save_partner_payout_account(public.uid(2), false, 'acct_9', true, false);
select is((select count(*)::int from public.claim_partner_payouts(true)), 0, 'a live key with the test switch pays nobody');
create temporary table c as select * from public.claim_partner_payouts(false);
select is((select account || ' ' || cents from c), 'acct_1 2833', 'one store is owed, the other is even');
select is((select count(*)::int from public.claim_partner_payouts(false)), 0, 'one run at a time');
select public.finish_partner_payout(payout_id, 1, null, 'balance too low') from c;
select is((select attempt from public.claim_partner_payouts(false)), 2, 'a failed one is tried again');
select public.finish_partner_payout(payout_id, 1, null, 'late news') from c;
select public.finish_partner_payout(payout_id, 2, 'tr_1') from c;
select public.finish_partner_payout(payout_id, 2, 'tr_1') from c;
select is((select title || ' ' || url from public.notifications where user_id = public.uid(4) and title like 'You''ve been paid%'), 'You''ve been paid $28.33 /store-pay', 'told once');
select is((select count(*)::int from public.partner_accounts_due()), 0, 'and it''s never paid twice');
-- This week's sales wait.
create temporary table o2 as select public.t_order(2, now()) as id;
update private.shop_payments set status = 'captured', captured_cents = 6345 where status = 'held';
select is((select count(*)::int from public.partner_accounts_due()), 0, 'this week''s sales go out after Monday');
select public.t_as(4);
select is((public.my_sales() ->> 'owed_cents')::int, 2500, 'at the new rate: 33.33 less 25%');
select is((public.my_sales() ->> 'due_cents')::int, 0, 'and not due yet');

-- Refunded before it was ever paid out
select public.t_as(3);
update private.shop_payments set updated_at = now();
select public.refund_shop_order((select id from o2), (select jsonb_build_array(jsonb_build_object('id', id, 'qty', 1)) from public.shop_order_items where order_id = (select id from o2) and name = 'Balloons'), 'Wrong color', true);
update private.shop_refunds set status = 'succeeded' where status = 'new';
select is((select count(*)::int from public.partner_accounts_due()), 0, 'nothing to send');
select public.t_as(4);
select is((public.my_sales() ->> 'owed_cents')::int, 0, 'and it''s even');
-- Refunded after it was paid out: the store owes, and waits until it sells more.
select public.t_as(3);
insert into private.shop_refunds (id, order_id, cents, note, status) values ('f6600000-0000-4000-8000-000000000001', (select id from o), 1, 'late', 'succeeded');
insert into private.shop_refund_items select 'f6600000-0000-4000-8000-000000000001', id, 1, true from public.shop_order_items where order_id = (select id from o) and name = 'Balloons';
select is((select count(*)::int from public.partner_accounts_due()), 0, 'a store below zero isn''t paid');
select public.t_as(4);
select is((public.my_sales() ->> 'owed_cents')::int, -2833, 'it sees what it owes');
select is((public.my_sales() ->> 'due_cents')::int, 0, 'and no payout below zero');

-- 0067 made stops for the paid orders above.
update public.shop_orders set delivery = 'closed';
drop policy if exists "customer reads own shop stops" on public.stops;
\ir 0067_rollback_body.sqlinc
savepoint money;
\set ON_ERROR_STOP off
\ir 0066_rollback_body.sqlinc
\set ON_ERROR_STOP on
rollback to savepoint money;
select has_table('private', 'partner_ledger', 'rollback refuses while there are earnings');
alter table private.partner_ledger disable trigger partner_ledger_keep;
delete from private.partner_ledger; delete from private.partner_payouts; delete from private.shop_refund_items;
\ir 0066_rollback_body.sqlinc
select hasnt_table('private', 'partner_ledger', 'and works once they''re settled');
select hasnt_column('public', 'shop_order_stores', 'commission_bps', 'with nothing left behind');
\ir 0066_apply_body.sqlinc
\ir 0067_apply_body.sqlinc
select has_table('private', 'partner_ledger', 'and it applies again');
select * from finish();
rollback;
