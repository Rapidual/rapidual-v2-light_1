-- pgTAP for migration 0086. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.st(p int) returns uuid language sql immutable as $$ select ('b8500000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.pr(p int) returns uuid language sql immutable as $$ select ('c8500000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.sw(p boolean) returns void language sql security definer as $$ update public.app_settings set value = jsonb_build_object('enabled', p) where key = 'shop_plus' $$;
insert into public.partners (id, name, contact_name, phone, status) values (public.t_user(2), 'Test Partner', 'Tess', '9495550100', 'approved');
insert into public.partner_members (partner_id, user_id) values (public.t_user(2), public.t_user(2));
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values
  (public.st(1), public.t_user(2), 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live'),
  (public.st(2), public.t_user(2), 'Closed Gifts', 'gifts', '2 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'draft');
update public.app_settings set value = 'true' where key = 'marketplace_open';
insert into public.products (id, store_id, external_id, name, price_cents, stock, status) values
  (public.pr(1), public.st(1), 'a', 'Blue mug', 2000, 5, 'live'), (public.pr(2), public.st(1), 'b', 'Green mug', 2400, 3, 'live'), (public.pr(3), public.st(1), 'c', 'Red mug', 1500, 1, 'live'),
  (public.pr(4), public.st(1), 'd', 'Candle', 2100, null, 'live'), (public.pr(5), public.st(1), 'e', 'Old mug', 2000, 9, 'hidden'), (public.pr(6), public.st(2), 'f', 'Far mug', 2000, 9, 'live');
create function public.t_order(p int, p_if_out text default 'swap') returns uuid language plpgsql security definer as $$
declare v uuid := ('d850000' || p || '-0000-4000-8000-000000000001')::uuid;
begin
  insert into public.shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, confirm_by)
  values (v, public.t_user(1), gen_random_uuid(), '1 Demand St', 'Newport Beach', '92660', 33.62, -117.87, 6000, 599, 775, 465, 'placed', now(), now() + interval '30 minutes');
  insert into public.shop_order_stores (order_id, store_id, store_name) values (v, public.st(1), 'Test Gifts');
  insert into public.shop_order_items (id, order_id, store_id, product_id, name, price_cents, qty, if_out) values (('e850000' || p || '-0000-4000-8000-000000000001')::uuid, v, public.st(1), public.pr(1), 'Blue mug', 2000, 3, p_if_out);
  insert into private.shop_payments (order_id, status, held_cents, stripe_payment_intent_id) values (v, 'held', 7064, 'pi_85_' || p);
  return v;
end $$;
create function public.oi(p int) returns uuid language sql immutable as $$ select ('e850000' || p || '-0000-4000-8000-000000000001')::uuid $$;
create function public.od(p int) returns uuid language sql immutable as $$ select ('d850000' || p || '-0000-4000-8000-000000000001')::uuid $$;
create function public.say(p int, p_qty int, p_product int default null, p_n int default 1) returns text language sql as $$
  select public.answer_shop_order(public.od(p), public.st(1), jsonb_build_array(jsonb_build_object('id', public.oi(p), 'qty', p_qty) || case when p_product is null then '{}'::jsonb else jsonb_build_object('swap', jsonb_build_object('product_id', public.pr(p_product), 'qty', p_n)) end)) $$;

-- ── Favorites ──
select public.t_as(1);
set local role authenticated;
select is(public.shop_plus(), false, 'off');
select lives_ok($$ select public.set_favorite(public.st(1), null, true) $$, 'a store');
select lives_ok($$ select public.set_favorite(public.st(1), null, true) $$, 'twice is once');
select lives_ok($$ select public.set_favorite(null, public.pr(1), true) $$, 'a product');
select is((select count(*)::int from public.shop_favorites), 2, 'two');
select throws_ok($$ select public.set_favorite(public.st(2), null, true) $$, 'P0001', null, 'not a store that isn''t in the shop');
select throws_ok($$ select public.set_favorite(null, public.pr(5), true) $$, 'P0001', null, 'or a hidden product');
select throws_ok($$ select public.set_favorite(public.st(1), public.pr(1), true) $$, '22023', null, 'one or the other');
select throws_ok($$ insert into public.shop_favorites (store_id) values (public.st(1)) $$, '42501', null, 'only through the function');
reset role;
select public.t_as(4);
set local role authenticated;
select is((select count(*)::int from public.shop_favorites), 0, 'nobody else sees them');
reset role;
select public.t_as(1);
set local role authenticated;
select public.set_favorite(public.st(1), null, false);
select is((select count(*)::int from public.shop_favorites), 1, 'and off again');
reset role;

-- ── Swaps ──
select public.t_server();
select public.t_order(1), public.t_order(2, 'refund'), public.t_order(3), public.t_order(4), public.t_order(5);
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select * from public.swap_ideas(public.oi(1)) $$, '42501', null, 'a customer can''t browse as the store');
reset role;
select public.t_as(2);
set local role authenticated;
select is((select array_agg(name order by ord) from public.swap_ideas(public.oi(1)) with ordinality i(id, name, price_cents, image_url, stock, ord)), array['Red mug', 'Green mug', 'Candle'], 'closest first, from their own shelf, and not the same thing');
select is((select array_agg(name) from public.swap_ideas(public.oi(1), 'cand')), array['Candle'], 'or what they type');
select is((select items -> 0 ->> 'if_out' from public.store_orders(public.st(1)) where order_id = public.od(1)), 'swap', 'the store sees what the customer wants');
select throws_ok($$ select public.say(2, 0, 2) $$, 'P0001', 'That swap won''t work. Pick another one.', 'no swap for someone who wants their money back');
select throws_ok($$ select public.say(1, 1, 2, 3) $$, 'P0001', null, 'never more than what''s missing');
select throws_ok($$ select public.say(1, 1, 3, 2) $$, 'P0001', null, 'or than they have');
select throws_ok($$ select public.say(1, 1, 1) $$, 'P0001', null, 'or the same thing');
select throws_ok($$ select public.say(1, 1, 5) $$, 'P0001', null, 'or one that''s hidden');
select throws_ok($$ select public.say(1, 1, 6) $$, 'P0001', null, 'or another store''s');
select is((select state from public.shop_order_stores where order_id = public.od(1)), null, 'a store owner can''t read the order itself');
select is(public.say(1, 1, 2, 2), 'confirmed', 'one blue, two green');
select is(public.say(1, 1, 2, 2), 'confirmed', 'twice is once');
reset role;
select results_eq($$ select name, price_cents, qty, confirmed_qty, replaces from public.shop_order_items where order_id = public.od(1) order by replaces nulls first $$,
  $$ values ('Blue mug', 2000, 3, 1, null::uuid), ('Green mug', 2000, 2, 2, public.oi(1)) $$, 'the dearer one costs what they picked');
select is((select final_items_cents from public.shop_orders where id = public.od(1)), 6000, 'never more than was held');
select is((select stock from public.products where id = public.pr(2)), 1, 'and it comes off the shelf');
select is((select body from public.notifications where dedupe_key = 'shop-confirmed-' || public.od(1)), 'The store swapped 2 items. Open it to see what''s coming.', 'they''re told');
select public.t_as(2);
set local role authenticated;
select is(public.say(3, 0, 3), 'confirmed', 'a cheaper one');
select is(public.say(4, 0, 4, 3), 'confirmed', 'a store that doesn''t count its stock');
select is(public.say(2, 2), 'confirmed', 'and the old way still works');
reset role;
select is((select final_items_cents from public.shop_orders where id = public.od(3)), 1500, 'costs less');
select is((select body from public.notifications where dedupe_key = 'shop-confirmed-' || public.od(3)), 'The store swapped one item. 2 items are out, so you won''t pay for them.', 'the rest is out');
select is((select body from public.notifications where dedupe_key = 'shop-confirmed-' || public.od(2)), 'One item is out, so you won''t pay for it.', 'the same words as before without a swap');
-- A swap can be refunded like anything else.
update private.shop_payments set status = 'captured', captured_cents = 7064 where order_id = public.od(1);
select public.t_as(3);
select is(public.refund_shop_items(public.od(1), jsonb_build_array(jsonb_build_object('id', (select id from public.shop_order_items where replaces = public.oi(1)), 'qty', 1)), 'Broken'), 2155, '$20 and its tax');

-- ── Placing ──
select public.sw(true);
select ok((select position('if_out' in pg_get_functiondef('public.open_shop_order(uuid, uuid, jsonb, integer, uuid, text)'::regprocedure)) > 0), 'checkout writes down the choice');

-- ── Where it is ──
select public.t_server();
update public.stops set assigned_driver_id = public.t_user(5) where shop_order_id = public.od(1);
insert into public.driver_shifts (driver_id) values (public.t_user(5));
insert into public.driver_locations (driver_id, spot, lat, lng) values (public.t_user(5), extensions.st_setsrid(extensions.st_makepoint(-117.9, 33.6), 4326)::extensions.geography, 33.6, -117.9);
create function public.look() returns jsonb language sql as $$ select public.shop_tracking(public.od(1)) $$;
select public.t_as(1);
set local role authenticated;
select is(public.look(), null, 'nothing until the driver has said yes');
reset role;
select public.t_as(5);
update public.stops set accepted_at = now() where shop_order_id = public.od(1);
select public.t_as(1);
set local role authenticated;
select is(public.look() - 'door', '{"driver": "Person", "vehicle": null, "plate": null, "picked_up": false, "stops_ahead": 1, "eta_min": null, "at": null}'::jsonb, 'then who, and how many stops are first. Not where');
reset role;
select public.t_server();
update public.stops set status = 'completed' where shop_order_id = public.od(1) and kind = 'retail_store_pickup';
select public.t_as(1);
set local role authenticated;
select is(public.look() #>> '{at,lat}', '33.6', 'once this door is next, where they are');
select is(public.look() ->> 'picked_up', 'true', 'and that they have it');
reset role;
update public.driver_locations set seen_at = now() - interval '2 minutes';
select public.t_as(1);
set local role authenticated;
select is(public.look() ->> 'at', null, 'an old position isn''t a position');
select public.sw(false);
select is(public.look(), null, 'off is off');
reset role;
select public.t_as(4);
set local role authenticated;
select throws_ok('select public.look()', 'P0002', null, 'and never someone else''s order');
reset role;

-- Again, and back.
\ir 0086_apply_body.sqlinc
select is((select count(*)::int from public.shop_order_items where replaces is not null), 3, 'running it again changes nothing');
\ir 0086_rollback_body.sqlinc
select hasnt_table('public', 'shop_favorites', 'rolls back');
select hasnt_column('public', 'shop_order_items', 'if_out', 'the column too');
select ok(position('if_out' in pg_get_functiondef('public.open_shop_order(uuid, uuid, jsonb, integer, uuid, text)'::regprocedure) || pg_get_functiondef('public.store_orders(uuid)'::regprocedure) || pg_get_functiondef('public.answer_shop_order(uuid, uuid, jsonb)'::regprocedure)) = 0, 'and every function is as it was');
select public.t_as(2);
set local role authenticated;
select is(public.answer_shop_order(public.od(5), public.st(1), jsonb_build_array(jsonb_build_object('id', public.oi(5), 'qty', 3))), 'confirmed', 'and works');
reset role;
\ir 0086_apply_body.sqlinc
select has_table('public', 'shop_favorites', 'and forward again');
select * from finish();
rollback;
