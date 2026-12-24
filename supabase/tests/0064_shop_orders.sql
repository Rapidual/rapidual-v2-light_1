-- pgTAP for migration 0064. Local database only. The Stripe side is in
-- packages/utils/src/shopSettle.test.ts and qa/shop/checkout-e2e.mjs.

begin;
select no_plan();

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', ('a6400000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', name || '-64@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
from (values (1, 'shopper'), (2, 'owner'), (3, 'boss'), (4, 'nosy'), (5, 'rival')) v(n, name);
create function public.uid(p int) returns uuid language sql immutable as $$ select ('a6400000-0000-4000-8000-00000000000' || p)::uuid $$;
update public.profiles set is_admin = true where id = public.uid(3);
create function public.t_as(p int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', public.uid(p)::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
    set_config('request.jwt.claims', json_build_object('sub', public.uid(p), 'role', 'authenticated')::text, true);
end $$;
create function public.t_server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);
end $$;
select public.t_server();

update public.app_settings set value = '[]' where key = 'closed_dates';
update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key = 'pickup_windows';
update public.app_settings set value = value || '{"order_from": "00:00", "order_until": "24:00"}' where key = 'shop';
update public.app_settings set value = 'true' where key = 'marketplace_open';
insert into public.partners (id, name, contact_name, phone, status) values (public.uid(2), 'Test Partner', 'Tess Owner', '9495550100', 'approved'), (public.uid(5), 'Rival', 'Rae Rival', '9495550101', 'approved');
insert into public.partner_members (partner_id, user_id) values (public.uid(2), public.uid(2)), (public.uid(5), public.uid(5));
create function public.st(p int) returns uuid language sql immutable as $$ select ('b6400000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.pr(p int) returns uuid language sql immutable as $$ select ('c6400000-0000-4000-8000-00000000000' || p)::uuid $$;
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values
  (public.st(1), public.uid(2), 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, 'live'),
  (public.st(2), public.uid(5), 'Test Party', 'party', '2 Test Way', 'Costa Mesa', '92627', 33.63, -117.91, 'live'),
  (public.st(3), public.uid(5), 'Test Far', 'sports', '3 Test Way', 'Irvine', '92614', 33.72, -117.80, 'live');
insert into public.store_hours select public.st(s), d, '00:00', '24:00' from generate_series(1, 3) s, generate_series(0, 6) d;
insert into public.products (id, store_id, external_id, name, price_cents, stock, status) values
  (public.pr(1), public.st(1), '1', 'Mug', 1999, 5, 'live'), (public.pr(2), public.st(1), '2', 'Card', 501, null, 'live'),
  (public.pr(3), public.st(2), '3', 'Balloons', 1250, null, 'live'), (public.pr(4), public.st(3), '4', 'Ball', 3000, null, 'live');
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values (public.uid(9), public.uid(1), 'Home', '9 Home St', 'Newport Beach', 'CA', '92660', 33.62, -117.88);

-- [mug x2, card x1, balloons x1]: 3998 + 501 + 1250 = 5749
create function public.cart() returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('product_id', public.pr(1), 'qty', 2), jsonb_build_object('product_id', public.pr(2), 'qty', 1), jsonb_build_object('product_id', public.pr(3), 'qty', 1)) $$;
create function public.one(p int, q int) returns jsonb language sql as $$ select jsonb_build_array(jsonb_build_object('product_id', public.pr(p), 'qty', q)) $$;
create function public.problem(p jsonb) returns text language sql as $$ select private.price_shop_order(public.uid(1), public.uid(9), p) ->> 'problem' $$;

-- ── Whether it can be ordered ──────────────────────────────
select is(public.problem(public.cart()), 'off', 'off by default');
update public.app_settings set value = value || jsonb_build_object('testers', jsonb_build_array(public.uid(1))) where key = 'shop';
select is(public.problem(public.cart()), 'area', 'a ZIP with no sales tax rate can''t check out, even for a tester');
update public.app_settings set value = value || '{"enabled": true, "tax_bps": {"92660": 775}}' where key = 'shop';
select is(public.problem(public.cart()), null, 'then it can');
select is((private.price_shop_order(public.uid(1), public.uid(9), public.cart()) ->> 'total_cents')::int, 5749 + 446 + 599, 'items, tax to the cent, and delivery');
select is(public.problem(public.one(2, 1)), 'minimum', 'too small');
select is(public.problem(public.one(1, 6)), 'stock', 'more than they have');
select is(public.problem(public.one(1, 2) || public.one(4, 1)), 'far', 'too far apart for one trip');
update public.products set status = 'hidden' where id = public.pr(3);
select is(public.problem(public.cart()), 'gone', 'something that isn''t for sale anymore');
update public.products set status = 'live' where id = public.pr(3);
delete from public.store_hours where store_id = public.st(2);
select is(public.problem(public.cart()), 'store_closed', 'a closed store');
select is(private.price_shop_order(public.uid(1), public.uid(9), public.cart()) ->> 'name', 'Test Party', 'by name');
insert into public.store_hours select public.st(2), d, '00:00', '24:00' from generate_series(0, 6) d;
update public.app_settings set value = jsonb_build_array(jsonb_build_object('date', (now() at time zone 'America/Los_Angeles')::date, 'name', 'Test day')) where key = 'closed_dates';
select is(public.problem(public.cart()), 'closed', 'a day we''re closed');
update public.app_settings set value = '[]' where key = 'closed_dates';
select throws_ok($$ select public.problem(public.one(1, 1) || public.one(1, 1)) $$, '22023', null, 'the same thing listed twice');
select throws_ok($$ select public.problem(public.one(1, -1)) $$, '22023', null, 'a negative count');
select throws_ok($$ select private.price_shop_order(public.uid(4), public.uid(9), public.cart()) $$, '42501', 'Address not found', 'someone else''s address');

-- ── Ordering ───────────────────────────────────────────────
create function public.open_it(p_request int, p_items jsonb default null) returns jsonb language plpgsql as $$
declare q jsonb; i jsonb := coalesce(p_items, public.cart());
begin
  q := private.price_shop_order(public.uid(1), public.uid(9), i);
  return public.open_shop_order(public.uid(1), public.uid(9), i, (q ->> 'total_cents')::int, ('d6400000-0000-4000-8000-00000000000' || p_request)::uuid, ' Side gate ');
end $$;
select throws_ok($$ select public.open_shop_order(public.uid(1), public.uid(9), public.cart(), 5000, gen_random_uuid()) $$, 'P0001', 'The price changed', 'never at a price they didn''t see');
create temporary table a as select public.open_it(1) as v;
create function pg_temp.a() returns uuid language sql as $$ select (v ->> 'order_id')::uuid from a $$;
select is((v ->> 'held_cents')::int, 6794, 'the hold is the whole price') from a;
select is(public.open_it(1) ->> 'order_id', pg_temp.a()::text, 'a double tap is one order');
select is((select count(*)::int from public.shop_orders), 1, 'just one');
select is((select instructions from public.shop_orders), 'Side gate', 'with their note');
select is((select stock from public.products where id = public.pr(1)), 5, 'nothing is taken off the shelf yet');
select is((select count(*)::int from public.notifications where user_id in (public.uid(2), public.uid(5))), 0, 'and no store is told');
select public.attach_shop_payment((select (v ->> 'payment_id')::uuid from a), 'pi_a');
select lives_ok($$ select public.attach_shop_payment((select (v ->> 'payment_id')::uuid from a), 'pi_a') $$, 'the same payment twice is fine');
select throws_ok($$ select public.attach_shop_payment((select (v ->> 'payment_id')::uuid from a), 'pi_b') $$, 'P0001', 'That order already has a payment', 'a second one isn''t');
select throws_ok($$ select public.shop_hold_placed('pi_a', 100) $$, 'P0001', 'The hold is for a different amount', 'a hold for the wrong amount tells nobody');
select is(public.shop_hold_placed('pi_a', 6794), 'placed', 'the right one places it');
select is(public.shop_hold_placed('pi_a', 6794), 'placed', 'and hearing it twice changes nothing');
select is((select stock from public.products where id = public.pr(1)), 3, 'two mugs are spoken for, once');
select is((select count(*)::int from public.notifications where user_id in (public.uid(2), public.uid(5))), 2, 'each store is told once');
select ok((select confirm_by between now() + interval '29 minutes' and now() + interval '31 minutes' from public.shop_orders), 'and has 30 minutes');
select is(public.claim_shop_payments()::text, null, 'no money moves while they answer') where not exists (select 1 from public.claim_shop_payments());
select is(public.account_deletion_block_reason(public.uid(1)) is not null, true, 'they can''t delete their account now');

-- ── Who sees what ──────────────────────────────────────────
select public.t_as(1);
set local role authenticated;
select is((select count(*)::int from public.shop_order_items), 3, 'they see their order');
select is((select kind || status || cents from public.shop_receipt((select id from public.shop_orders))), 'paymentheld6794', 'and their receipt');
select throws_ok($$ select public.open_shop_order(public.uid(1), public.uid(9), '[]', 1, gen_random_uuid()) $$, '42501', null, 'but can''t make one without paying');
select throws_ok($$ select public.shop_hold_placed('pi_a', 6794) $$, '42501', null, 'or say it''s paid');
select throws_ok($$ update public.shop_orders set state = 'confirmed' $$, '42501', null, 'or write to it');
select throws_ok($$ select * from private.shop_payments $$, '42501', null, 'or read Stripe ids');
reset role;
select public.t_as(4);
set local role authenticated;
select is((select count(*)::int from public.shop_orders) + (select count(*)::int from public.shop_order_items) + (select count(*)::int from public.shop_order_stores), 0, 'nobody else sees any of it');
select is((select count(*)::int from public.shop_receipt((select id from public.shop_orders limit 1))), 0, 'or the receipt');
select throws_ok($$ select * from public.store_orders(public.st(1)) $$, '42501', null, 'or a store''s orders');
reset role;
select public.t_as(2);
set local role authenticated;
select is((select count(*)::int from public.shop_orders), 0, 'the store never sees who ordered or where it goes');
select is((select jsonb_array_length(items) from public.store_orders(public.st(1))), 2, 'only what to pack');
reset role;

-- ── The stores answer ──────────────────────────────────────
create function public.item(p_order uuid, p int) returns uuid language sql security definer as $$ select id from public.shop_order_items where order_id = p_order and product_id = public.pr(p) $$;
create function public.have(p_order uuid, variadic p int[]) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('id', public.item(p_order, p[i]), 'qty', p[i + 1])) from generate_series(1, array_length(p, 1), 2) i $$;
select public.t_as(2);
select throws_ok($$ select public.answer_shop_order(pg_temp.a(), public.st(2), '[]') $$, '42501', null, 'not for another store');
select throws_ok($$ select public.answer_shop_order(pg_temp.a(), public.st(1), public.have(pg_temp.a(), 1, 3)) $$, '22023', null, 'not more than was ordered');
select throws_ok($$ select public.answer_shop_order(pg_temp.a(), public.st(1), public.have(pg_temp.a(), 3, 1)) $$, '22023', null, 'and not another store''s items');
select is(public.answer_shop_order(pg_temp.a(), public.st(1), public.have(pg_temp.a(), 1, 1)), 'confirmed', 'one mug, no card');
select is(public.answer_shop_order(pg_temp.a(), public.st(1), public.have(pg_temp.a(), 1, 2)), 'confirmed', 'a second answer changes nothing');
select is((select confirmed_qty from public.shop_order_items where id = public.item(pg_temp.a(), 1)), 1, 'really nothing');
select is((select state from public.shop_orders), 'placed', 'the other store hasn''t answered');
select public.t_as(1);
select throws_ok($$ select public.cancel_shop_order(pg_temp.a()) $$, 'P0001', null, 'too late to cancel once a store has packed');
select public.t_as(5);
select is(public.answer_shop_order(pg_temp.a(), public.st(2), public.have(pg_temp.a(), 3, 1)), 'confirmed', 'the other store has it all');
select is((select state || ' ' || final_items_cents || ' ' || final_tax_cents from public.shop_orders), 'confirmed 3249 252', 'they owe for what''s coming');
select is((select body from public.notifications where dedupe_key = 'shop-confirmed-' || pg_temp.a()), '2 items are out, so you won''t pay for them.', 'and they''re told');

-- ── The money ──────────────────────────────────────────────
select public.t_server();
create temporary table c as select * from public.claim_shop_payments();
select is((select action || ' ' || intent_id || ' ' || cents from c), 'capture pi_a 4100', 'charge 3249 + 252 + 599, not what was held');
select is((select count(*)::int from public.claim_shop_payments()), 0, 'one run at a time');
select throws_ok($$ select public.shop_payment_captured('pi_a', 6794) $$, 'P0001', null, 'taking the whole hold is never written down as normal');
select public.shop_payment_captured('pi_a', 4100);
select lives_ok($$ select public.shop_payment_captured('pi_a', 4100) $$, 'hearing it twice is fine');
update private.shop_payments set leased_until = null;
select is((select count(*)::int from public.claim_shop_payments()), 0, 'and it''s never charged again');
update public.shop_orders set delivery = 'delivered';
select is(public.account_deletion_block_reason(public.uid(1)), null, 'a settled order doesn''t hold up leaving');

-- Refunds: the mug was broken, then the balloons too.
select public.t_as(1);
select throws_ok($$ select public.refund_shop_items(pg_temp.a(), public.have(pg_temp.a(), 1, 1), 'mine') $$, '42501', null, 'a shopper can''t refund themselves');
select public.t_as(3);
select throws_ok($$ select public.refund_shop_items(pg_temp.a(), public.have(pg_temp.a(), 1, 2), 'broken') $$, '22023', null, 'not more than came');
select throws_ok($$ select public.refund_shop_items(pg_temp.a(), public.have(pg_temp.a(), 1, -1), 'broken') $$, '22023', null, 'or a negative number');
select is(public.refund_shop_items(pg_temp.a(), public.have(pg_temp.a(), 1, 1), 'broken'), 4100 - (1250 + 97 + 599), 'the mug and its tax');
select throws_ok($$ select public.refund_shop_items(pg_temp.a(), public.have(pg_temp.a(), 1, 1), 'broken') $$, '22023', null, 'once');
select is(public.refund_shop_items(pg_temp.a(), public.have(pg_temp.a(), 3, 1), 'popped'), 1250 + 97 + 599, 'the last thing brings back delivery too');
select is((select sum(cents)::int from private.shop_refunds), 4100, 'together, exactly what they paid');
select public.t_server();
create temporary table r as select * from public.claim_shop_payments();
select is((select string_agg(distinct action || ' ' || intent_id, ',') from r), 'refund pi_a', 'both go to Stripe');
select public.finish_shop_refund(id, 1, 'pending', 're_' || cents) from r;
select public.finish_shop_refund(id, 1, 'succeeded', 're_' || cents) from r;
select is((select count(*)::int from public.notifications where dedupe_key like 'shop-refund-%'), 2, 'each is told once');
select public.finish_shop_refund((select id from r limit 1), 1, 'pending', null);
select is((select count(*)::int from private.shop_refunds where status = 'succeeded'), 2, 'late news doesn''t undo a finished refund');
select public.finish_shop_refund((select id from r order by cents limit 1), 1, 'failed', null, 'card closed');
select public.t_as(3);
select public.retry_shop_refund((select id from r order by cents limit 1));
select public.t_server();
select is((select attempt from public.claim_shop_payments()), 2, 'one the bank sent back can be tried again');
select public.finish_shop_refund((select id from r order by cents limit 1), 1, 'succeeded', 're_old');
select is((select count(*)::int from private.shop_refunds where status = 'new'), 1, 'and news about the first try doesn''t finish the second');

-- ── Canceling, and running out of time ─────────────────────
create temporary table b as select public.open_it(2) as v;
create function pg_temp.b() returns uuid language sql as $$ select (v ->> 'order_id')::uuid from b $$;
select public.attach_shop_payment((v ->> 'payment_id')::uuid, 'pi_c') from b;
select public.shop_hold_placed('pi_c', (v ->> 'held_cents')::int) from b;
select is((select stock from public.products where id = public.pr(1)), 1, 'two more mugs');
select public.t_as(4);
select throws_ok($$ select public.cancel_shop_order(pg_temp.b()) $$, '42501', null, 'nobody cancels someone else''s');
select public.t_as(1);
select is(public.cancel_shop_order(pg_temp.b()), 'canceled', 'they change their mind');
select is(public.cancel_shop_order(pg_temp.b()), 'canceled', 'twice');
select is((select stock from public.products where id = public.pr(1)), 3, 'the mugs go back, once');
select public.t_as(2);
select is(public.answer_shop_order(pg_temp.b(), public.st(1), public.have(pg_temp.b(), 1, 2)), 'canceled', 'the store learns it was canceled');
select public.t_server();
select is((select action || ' ' || cents from public.claim_shop_payments() where intent_id = 'pi_c'), 'cancel 0', 'and the hold is given back');
select public.shop_payment_released((select (v ->> 'payment_id')::uuid from b), 'canceled');
select is(public.shop_hold_placed('pi_c', (v ->> 'held_cents')::int), 'canceled', 'a late hold doesn''t bring it back') from b;

-- Only one store answers in time.
create temporary table d as select public.open_it(3) as v;
create function pg_temp.d() returns uuid language sql as $$ select (v ->> 'order_id')::uuid from d $$;
select public.attach_shop_payment((v ->> 'payment_id')::uuid, 'pi_d') from d;
select public.shop_hold_placed('pi_d', (v ->> 'held_cents')::int) from d;
select public.t_as(5);
select public.answer_shop_order(pg_temp.d(), public.st(2), public.have(pg_temp.d(), 3, 1));
select public.t_server();
select public.shop_orders_tick();
select is((select state from public.shop_orders where id = pg_temp.d()), 'placed', 'still time');
update public.shop_orders set confirm_by = now() - interval '1 second' where id = pg_temp.d();
select public.shop_orders_tick();
select is((select state || ' ' || final_items_cents from public.shop_orders where id = pg_temp.d()), 'confirmed 1250', 'the one that answered still sends its part');
select is((select state from public.shop_order_stores where order_id = pg_temp.d() and store_id = public.st(1)), 'missed', 'the other is marked');
select is((select stock from public.products where id = public.pr(1)), 3, 'and its mugs are back');
select ok(exists (select 1 from public.claim_shop_payments() where intent_id = 'pi_d'), 'ready to charge');
-- Stripe says the hold is gone.
select public.shop_payment_released((select (v ->> 'payment_id')::uuid from d), 'expired');
select is((select state || ' ' || end_reason from public.shop_orders where id = pg_temp.d()), 'canceled payment', 'nothing goes out unpaid');
select is((select count(*)::int from public.notifications where user_id = public.uid(5) and body like 'The payment didn''t go through%'), 1, 'and the store is told to put it back');

-- Nobody has it.
create temporary table e as select public.open_it(4, public.one(1, 2)) as v;
select public.attach_shop_payment((v ->> 'payment_id')::uuid, 'pi_e') from e;
select public.shop_hold_placed('pi_e', (v ->> 'held_cents')::int) from e;
select public.t_as(2);
select is(public.answer_shop_order((select (v ->> 'order_id')::uuid from e), public.st(1), '[]'), 'declined', 'they''re out');
select is((select state || ' ' || end_reason from public.shop_orders where id = (select (v ->> 'order_id')::uuid from e)), 'canceled stores', 'so it''s canceled, not charged for delivery alone');

-- A card nobody finished.
select public.t_server();
create temporary table f as select public.open_it(5, public.one(3, 2)) as v;
update public.shop_orders set created_at = now() - interval '31 minutes' where id = (select (v ->> 'order_id')::uuid from f);
select public.shop_orders_tick();
select is((select o.state || ' ' || p.status from public.shop_orders o join private.shop_payments p on p.order_id = o.id where o.id = (select (v ->> 'order_id')::uuid from f)), 'expired released', 'ends on its own');

-- Someone leaves. The sale stays, the address doesn't.
update public.shop_orders set user_id = null where id = pg_temp.a();
select is((select line1 is null and lat is null and instructions is null and items_cents = 5749 from public.shop_orders where id = pg_temp.a()), true, 'their address is forgotten');

select * from finish();
rollback;
