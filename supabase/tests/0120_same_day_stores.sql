-- pgTAP for migration 0120. Local database only. The retailer is real only by id. Its branch, items and photo are made up here.

begin;
select no_plan();
-- As it was before 0121 changed the catalog. 0121 has its own tests.
\ir 0148_rollback_body.sqlinc
\ir 0146_rollback_body.sqlinc
\ir 0137_rollback_body.sqlinc
\ir 0136_rollback_body.sqlinc
\ir 0135_rollback_body.sqlinc
\ir 0134_rollback_body.sqlinc
\ir 0133_rollback_body.sqlinc
\ir 0132_rollback_body.sqlinc
\ir 0131_rollback_body.sqlinc
\ir 0130_rollback_body.sqlinc
\ir 0129_rollback_body.sqlinc
\ir 0128_rollback_body.sqlinc
\ir 0127_rollback_body.sqlinc
\ir 0126_rollback_body.sqlinc
\ir 0125_rollback_body.sqlinc
\ir 0124_rollback_body.sqlinc
\ir 0123_rollback_body.sqlinc
\ir 0122_rollback_body.sqlinc
\ir 0121_rollback_body.sqlinc
\ir on_demand_fixture.sqlinc
create function public.br(p int) returns uuid language sql immutable as $$ select ('b1200000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.it(p int) returns uuid language sql immutable as $$ select ('c1200000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.sd(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'same_day' $$;
create function public.la() returns timestamp language sql stable as $$ select now() at time zone 'America/Los_Angeles' $$;
update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key in ('shop', 'pickup_windows');

-- ── Nothing's on, and nothing's for sale ──
select is((select value ->> 'enabled' from public.app_settings where key = 'same_day'), 'false', 'off to start');
select is((select count(*)::int from public.chains where status <> 'draft'), 0, 'no retailer is live');
select is((select count(*)::int from public.chain_items) + (select count(*)::int from public.stores where chain_id is not null), 0, 'and nothing is made up');
select throws_ok($$ insert into public.chain_items (chain_id, sku, name, price_cents, product_url, status) values ('target', 'x', 'No photo', 500, 'https://example.test/x', 'live') $$, '23514', null, 'nothing goes on sale without a photo');
select throws_ok($$ insert into public.chain_items (chain_id, sku, name, price_cents, product_url, image_path) values ('target', 'x', 'Elsewhere', 500, 'https://example.test/x', 'https://example.test/x.png') $$, '23514', null, 'or with a photo on someone else''s site');
select throws_ok($$ update public.chains set logo_path = 'https://example.test/logo.png' where id = 'target' $$, '23514', null, 'the same goes for a logo');

-- ── The catalog ──
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.save_chain_items('target', '[{"sku":"1","name":"Mug","price_cents":2000,"product_url":"https://example.test/1"}]') $$, '42501', null, 'only an admin loads items');
select throws_ok($$ select public.same_day_queue() $$, '42501', null, 'or sees the queue');
select throws_ok($$ select public.ops_start_same_day(gen_random_uuid()) $$, '42501', null, 'or starts an order');
select throws_ok($$ select public.quote_same_day(auth.uid(), public.t_address(), '[]', false, '{}') $$, '42501', null, 'prices come through the server');
select throws_ok($$ insert into public.chain_items (chain_id, sku, name, price_cents, product_url) values ('target', 'x', 'Mine', 500, 'https://example.test/x') $$, '42501', null, 'nobody writes a table directly');
reset role;
select public.t_as(3);
set local role authenticated;
select is(public.save_chain_items('target', '[{"sku":"1","name":"Mug","price_cents":2000,"product_url":"https://example.test/1","category":"Kitchen"},{"sku":"2","name":"Towel","price_cents":1000,"product_url":"https://example.test/2"},{"sku":"3","name":"Other mug","price_cents":2200,"product_url":"https://example.test/3"},{"sku":"4","name":"Gold mug","price_cents":9000,"product_url":"https://example.test/4"}]'), 4, 'four items load');
select is((select count(*)::int from public.chain_items where status <> 'draft'), 0, 'as drafts');
select throws_like($$ select public.save_chain_items('cvs', '[{"sku":"1","name":"Sudafed 12 Hour","price_cents":2000,"product_url":"https://example.test/1"}]') $$, '%age or ID check%', 'no medicine with an age check');
select throws_like($$ select public.set_chain_item((select id from public.chain_items where sku = '1'), 'live') $$, 'Add its photo%', 'no photo, no sale');
select public.set_chain_item(id, 'live', 'items/target/' || sku || '.png', 'Test file, made here') from public.chain_items;
create temporary table branch as select public.save_branch('target', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, (select jsonb_agg(jsonb_build_object('weekday', d, 'opens', '00:00', 'closes', '23:59:59')) from generate_series(0, 6) d), '9495550100', 'https://example.test/store') as id;
select throws_like($$ select public.set_chain('target', 'live', 'logos/target.png', 'Test file, made here') $$, 'Confirm at least one branch%', 'a branch has to be confirmed');
select public.confirm_branch((select id from branch), true);
select lives_ok($$ select public.set_chain('target', 'live') $$, 'then it''s live, logo or not');
select lives_ok($$ select public.set_chain('target', 'live', 'logos/target.png') $$, 'and a logo goes on in one step');
select public.save_branch('target', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, (select jsonb_agg(jsonb_build_object('weekday', d, 'opens', '00:00', 'closes', '23:59:59')) from generate_series(0, 6) d));
select is((select status || coalesce(confirmed_at::text, ' unconfirmed') from public.stores where id = (select id from branch)), 'draft unconfirmed', 'changing a branch takes it down until it''s confirmed again');
select public.confirm_branch((select id from branch), true);
reset role;
grant select on branch to authenticated;

-- ── What a shopper sees ──
select public.t_as(1);
set local role authenticated;
select is(public.same_day_shop() -> 'chains', '[]'::jsonb, 'nothing while it''s off');
select is((select count(*)::int from public.chain_items) + (select count(*)::int from public.chains), 0, 'not even by asking the tables');
reset role;
select public.sd('{"enabled": true, "order_from": "00:00", "cutoff": "23:59:59"}');
set local role authenticated;
select is(public.same_day_shop() #>> '{chains,0,name}', 'Target', 'then the one that''s ready');
select is(jsonb_array_length(public.same_day_shop() -> 'chains'), 1, 'and none of the drafts');
select is((select count(*)::int from public.chain_items), 4, 'with its items');
select is((select count(*)::int from public.stores where chain_id is not null), 0, 'a branch is our business, not theirs');
select public.join_pharmacy_waitlist(); select public.join_pharmacy_waitlist();
select is(public.same_day_shop() ->> 'waiting_for_pharmacy', 'true', 'on the pharmacy list, once');
reset role;
update public.chains set logo_path = null where id = 'target';
set local role authenticated;
select is(public.same_day_shop() #>> '{chains,0,name}', 'Target', 'a retailer whose logo isn''t in yet still shows, by name');
reset role;
select public.sd('{"show_retailer_logos": false}');
update public.chains set logo_path = 'logos/target.png' where id = 'target';
set local role authenticated;
select is(public.same_day_shop() ->> 'logos', 'false', 'and logos can go off in one switch');
reset role;
select public.sd('{"show_retailer_logos": true}');

-- ── The price ──
select public.t_server();
create function public.cart(a int, b int default 0) returns jsonb language sql as $$ select jsonb_agg(jsonb_build_object('item_id', x.id, 'qty', q.n)) from (values ('1', a), ('2', b)) q(sku, n) join public.chain_items x on x.sku = q.sku and q.n > 0 $$;
create function public.q(a int, b int default 0, p_bundle boolean default false) returns jsonb language sql as $$ select public.quote_same_day(public.t_user(1), public.t_address(), public.cart(a, b), p_bundle, jsonb_build_object('target', (select id from branch))) $$;
select is(public.q(1, 1) - 'branches' - 'deliver_on' - 'cutoff' - 'order_from' - 'laundry_order_id' - 'name' - 'problem',
  '{"items_cents": 3000, "tax_cents": 233, "delivery_cents": 599, "buffer_cents": 500, "total_cents": 3832, "hold_cents": 4332, "minimum_cents": 1500, "cap_cents": 25000}'::jsonb, 'items, estimated tax, delivery, and the buffer on top');
select is(public.q(4) ->> 'buffer_cents', '1200', 'the buffer is 15% once that''s more than $5');
select is(public.q(0, 1) ->> 'problem', 'minimum', 'too small');
select is(public.quote_same_day(public.t_user(1), public.t_address(), jsonb_build_array(jsonb_build_object('item_id', (select id from public.chain_items where sku = '4'), 'qty', 3)), false, jsonb_build_object('target', (select id from branch))) ->> 'problem', 'cap', 'over the cap');
select is(public.q(5) ->> 'problem', 'qty', 'more than we''ll buy of one thing');
select is(public.quote_same_day(public.t_user(1), public.t_address(), public.cart(1), false, '{}') ->> 'problem', 'branch', 'no branch, no order');
select is(public.quote_same_day(public.t_user(1), public.t_address(), public.cart(1), false, jsonb_build_object('target', gen_random_uuid())) ->> 'problem', 'branch', 'nor one that isn''t theirs');
select is(public.q(1, 0, true) ->> 'problem', 'run', 'no laundry to ride with');
select public.sd('{"cutoff": "00:00"}');
select is(public.q(1) ->> 'problem', 'cutoff', 'after the cutoff');
select public.sd('{"cutoff": "23:59:59"}');
select is((select count(*)::int from public.same_day_branches(public.t_user(1), public.t_address(), public.cart(1), false)), case when public.la()::time < '22:59:59' then 1 else 0 end, 'routing is given the branches that are open');

-- ── Paid first. No exceptions. ──
create function public.t_buy(n int, a int, b int default 0, p_bundle boolean default false) returns uuid language plpgsql as $$
declare v jsonb;
begin
  perform public.t_server();
  v := public.open_same_day_order(public.t_user(1), public.t_address(), public.cart(a, b), (public.q(a, b, p_bundle) ->> 'hold_cents')::int, ('d120000' || n || '-0000-4000-8000-000000000001')::uuid, p_bundle, jsonb_build_object('target', (select id from branch)), '{"gate_code": "#4411", "handoff": "doorman", "note": "Ask for Sam"}');
  perform public.attach_shop_payment((v ->> 'payment_id')::uuid, 'pi_120_' || n);
  return (v ->> 'order_id')::uuid;
end $$;
create temporary table o1 as select public.t_buy(1, 1, 1) as id;
grant select on o1 to authenticated;
create function public.ln(p_name text, p_qty int, p_cents int) returns jsonb language sql stable as $$ select jsonb_build_object('id', i.id, 'qty', p_qty, 'cents', p_cents) from public.shop_order_items i where i.name = p_name and i.order_id = (select id from o1) $$;
select is(public.t_buy(1, 1, 1), (select id from o1), 'the same request is the same order');
select is((select held_cents from private.shop_payments), 4332, 'the hold covers the buffer');
select throws_ok($$ select public.open_same_day_order(public.t_user(1), public.t_address(), public.cart(1), 1, gen_random_uuid(), false, jsonb_build_object('target', (select id from branch))) $$, 'P0001', 'The price changed', 'only at the total they saw');
select public.t_as(3);
set local role authenticated;
select is(public.same_day_queue() - 'orders', '{"waiting_for_payment": 1}'::jsonb, 'before the hold, ops sees only that someone''s paying');
select is(public.same_day_queue() -> 'orders', '[]'::jsonb, 'not the order');
select throws_like($$ select public.ops_start_same_day((select id from o1)) $$, '%isn''t secured%', 'and can''t start it');
select throws_like($$ select public.ops_clear_total((select id from o1), (select id from branch), 100) $$, '%isn''t secured%', 'or check a total');
select throws_like($$ select public.ops_log_receipt((select id from o1), (select id from branch), '[]', 0, 0, null, null) $$, '%isn''t secured%', 'or log a receipt');
reset role;
select public.t_server();
select throws_ok($$ select public.shop_hold_placed('pi_120_1', 4000) $$, 'P0001', null, 'a hold for less isn''t a hold');
select is(public.shop_hold_placed('pi_120_1', 4332), 'placed', 'Stripe says it''s held');
select is((select count(*)::int from public.notifications where user_id = public.t_user(3) and url = '/same-day'), 1, 'now ops hears');
select is((select round(extract(epoch from confirm_by - now()) / 60)::int from public.shop_orders where id = (select id from o1)), 90, 'with 90 minutes to start');
select public.t_as(3);
set local role authenticated;
select is(jsonb_array_length(public.same_day_queue() -> 'orders'), 1, 'and sees it');
select is(public.same_day_queue() #>> '{orders,0,live_money}', 'false', 'marked as test money, since Stripe never said it was real');
select throws_like($$ select public.ops_clear_total((select id from o1), (select id from branch), 100) $$, 'Start this order%', 'one step at a time');
select public.ops_start_same_day((select id from o1));
reset role;
update private.shop_payments set status = 'released';
set local role authenticated;
select throws_like($$ select public.ops_start_same_day((select id from o1)) $$, '%Don''t buy anything%', 'a hold that''s gone stops everything');
reset role;
update private.shop_payments set status = 'held';
update public.shop_orders set placed_at = now() - interval '6 days';
set local role authenticated;
select throws_like($$ select public.ops_start_same_day((select id from o1)) $$, '%too old%', 'so does one that''s about to run out');
reset role;
update public.shop_orders set placed_at = now();

-- ── Buying never costs us ──
set local role authenticated;
select throws_like($$ select public.ops_clear_total((select id from o1), (select id from branch), 3734) $$, 'That''s $0.01 more%', 'a cent over what''s held is refused');
select is(public.ops_clear_total((select id from o1), (select id from branch), 3733), 0, 'the whole hold less delivery is the most');
select throws_like($$ select public.ops_offer_swap((select id from public.shop_order_items where name = 'Mug'), (select id from public.chain_items where sku = '4')) $$, '%more than we''re holding%', 'no swap they can''t cover');

-- ── A swap ──
create temporary table f1 as select public.ops_offer_swap((select id from public.shop_order_items where name = 'Mug'), (select id from public.chain_items where sku = '3')) as id;
select is((select cleared_at from public.shop_order_stores where order_id = (select id from o1)), null, 'the total has to be checked again');
select throws_like($$ select public.ops_clear_total((select id from o1), (select id from branch), 3000) $$, '%hasn''t answered%', 'not until they answer');
select throws_like($$ select public.ops_offer_swap((select id from public.shop_order_items where name = 'Mug'), (select id from public.chain_items where sku = '2')) $$, '%already been asked%', 'one question at a time');
reset role;
grant select on f1 to authenticated;
select public.t_as(2);
set local role authenticated;
select throws_ok($$ select public.answer_swap((select id from f1), true) $$, '42501', null, 'a stranger can''t answer');
select is((select count(*)::int from public.shop_swap_offers), 0, 'or see it');
reset role;
select public.t_as(1);
set local role authenticated;
select is((select name from public.shop_swap_offers), 'Other mug', 'the customer can');
select is(public.answer_swap((select id from f1), true), 'approved', 'one tap');
select is(public.answer_swap((select id from f1), false), 'approved', 'and it stands');
select throws_ok($$ select public.cancel_shop_order((select id from o1)) $$, 'P0001', null, 'they can''t cancel what''s being bought');
reset role;

-- ── The receipt is the charge ──
select public.t_as(3);
set local role authenticated;
select public.ops_clear_total((select id from o1), (select id from branch), 3448);
select throws_like($$ select public.ops_log_receipt((select id from o1), (select id from branch), jsonb_build_array(public.ln('Mug', 1, 2000), public.ln('Other mug', 1, 2200)), 248, 4448, 'T-55', 'Rapidual') $$, '%swap are both%', 'not the item and its swap');
select throws_like($$ select public.ops_log_receipt((select id from o1), (select id from branch), jsonb_build_array(public.ln('Other mug', 1, 2150), public.ln('Towel', 1, 1000)), 240, 3400, 'T-55', 'Rapidual') $$, 'The lines and tax come to $33.90%', 'it has to add up');
select throws_like($$ select public.ops_log_receipt((select id from o1), (select id from branch), jsonb_build_array(public.ln('Other mug', 1, 2500), public.ln('Towel', 1, 1234)), 0, 3734, 'T-55', 'Rapidual') $$, '%more than we''re holding%', 'and fit in the hold');
select throws_like($$ select public.ops_log_receipt((select id from o1), (select id from branch), jsonb_build_array(public.ln('Other mug', 1, 2150), public.ln('Towel', 1, 1000)), 240, 3390, '', '') $$, 'Add the pickup number%', 'and say how to pick it up');
select is(public.ops_log_receipt((select id from o1), (select id from branch), jsonb_build_array(public.ln('Other mug', 1, 2150), public.ln('Towel', 1, 1000)), 240, 3390, 'T-55', 'Rapidual'), 'confirmed', 'logged');
reset role;
select public.t_server();
select is((select action || ' ' || cents from public.claim_shop_payments()), 'capture 3989', 'Stripe is asked for the receipt and delivery, to the cent');
select is((select count(*)::int from public.stops where shop_order_id is not null), 0, 'no driver yet');
select public.shop_payment_captured('pi_120_1', 3989);
select is((select count(*)::int from public.stops where shop_order_id is not null), 0, 'not until it''s ready at the store');
select public.t_as(3);
set local role authenticated;
select public.ops_ready_same_day((select id from o1), (select id from branch));
reset role;
select is((select string_agg(kind || ': ' || notes, ' / ' order by seq) from public.stops where shop_order_id is not null), E'retail_store_pickup: Pickup number T-55\nName: Rapidual / retail_dropoff: From Target\nLeave with the doorman or front desk\nGate code #4411\nAsk for Sam', 'then the driver knows what to say, and how to get in');
select is((select address_line from public.stops where kind = 'retail_store_pickup'), '1 Test Way, Newport Beach', 'at the branch routing picked');

-- ── The weekly store payouts still run ──
select lives_ok(format('select private.%I(null)', (select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.prosrc like '%insert into private.partner_ledger%s.partner_id = p_partner%')), 'a retailer''s sale doesn''t stop local stores being paid');
select is((select count(*)::int from private.partner_ledger), 0, 'and isn''t on their books');

-- ── Money back ──
select public.t_as(3);
set local role authenticated;
select is(public.refund_same_day_items((select id from o1), jsonb_build_array(jsonb_build_object('id', (select id from public.shop_order_items where name = 'Towel'), 'qty', 1)), 'Broken'), 1076, 'the receipt''s price, and its share of the tax');
select is(public.refund_same_day_items((select id from o1), jsonb_build_array(jsonb_build_object('id', (select id from public.shop_order_items where name = 'Other mug'), 'qty', 1)), 'Broken too'), 2913, 'with nothing left, delivery goes back');
reset role;
select is((select sum(cents)::int from private.shop_refunds), 3989, 'and it''s everything they paid');

-- ── The photo at the door ──
update public.stops set status = 'completed' where kind = 'retail_store_pickup';
update public.stops set status = 'completed', proof_photo_path = 'driver/x/proof-1.jpg' where kind = 'retail_dropoff';
select public.t_as(1);
set local role authenticated;
select is(public.shop_door_photo((select id from o1)), 'driver/x/proof-1.jpg', 'they see it');
reset role;
select public.t_as(2);
set local role authenticated;
select is(public.shop_door_photo((select id from o1)), null, 'nobody else does');
select is(public.can_see_shop_photo('driver/x/proof-1.jpg'), false, 'the file neither');
reset role;

-- ── Canceling, and running out of time ──
create temporary table o2 as select public.t_buy(2, 1) as id;
create temporary table o3 as select public.t_buy(3, 1) as id;
create temporary table o4 as select public.t_buy(4, 1) as id;
grant select on o2, o3, o4 to authenticated;
select public.t_server();
select public.shop_hold_placed('pi_120_' || n, (select held_cents from private.shop_payments where stripe_payment_intent_id = 'pi_120_' || n)) from generate_series(2, 4) n;
select public.t_as(1);
set local role authenticated;
select is(public.cancel_shop_order((select id from o2)), 'canceled', 'free until we start');
reset role;
select public.t_as(3);
set local role authenticated;
select public.ops_start_same_day((select id from o4));
reset role;
update public.shop_orders set confirm_by = now() - interval '1 minute' where state = 'placed';
select public.t_server();
select public.same_day_tick();
select public.shop_orders_tick();
select is((select end_reason from public.shop_orders where id = (select id from o3)), 'late', 'one nobody started ends');
select is((select state from public.shop_orders where id = (select id from o4)), 'placed', 'one being bought never does, by either clock');
select is((select string_agg(action, ',') from public.claim_shop_payments() where action <> 'refund'), 'cancel,cancel', 'and both holds go back');
update public.shop_orders set confirm_by = now() + interval '1 hour' where state = 'placed';
select public.t_as(3);
set local role authenticated;
select is(public.ops_log_receipt((select id from o4), (select id from branch), '[]', 0, 0, null, null), 'declined', 'everything was out');
reset role;
select is((select state || ' ' || end_reason from public.shop_orders where id = (select id from o4)), 'canceled stores', 'so they pay nothing');

-- ── A swap nobody answers ──
create temporary table o5 as select public.t_buy(5, 1, 1) as id;
grant select on o5 to authenticated;
select public.t_server();
select public.shop_hold_placed('pi_120_5', 4332);
select public.t_as(3);
set local role authenticated;
select public.ops_start_same_day((select id from o5));
select isnt(public.ops_offer_swap((select id from public.shop_order_items where name = 'Mug' and order_id = (select id from o5)), (select id from public.chain_items where sku = '3')), null, 'asked');
reset role;
update public.shop_swap_offers set answer_by = now() - interval '1 second' where status = 'asked';
select public.t_server();
select public.same_day_tick();
select is((select status from public.shop_swap_offers where order_id = (select id from o5)), 'expired', 'no answer is a skip');
select public.t_as(3);
set local role authenticated;
select is(public.ops_clear_total((select id from o5), (select id from branch), 1078), 2655, 'and ops can go on without it');
reset role;

-- ── Riding with the laundry ──
select public.t_server();
select public.t_scheduled('e1200000-0000-4000-8000-000000000001');
update public.stops set service_date = public.la()::date + 1, lat = 33.62, lng = -117.87, zip = '92660', status = 'pending' where order_id = 'e1200000-0000-4000-8000-000000000001' and kind = 'laundry_pickup';
update public.stops set service_date = public.la()::date + 2 where order_id = 'e1200000-0000-4000-8000-000000000001' and kind = 'laundry_return';
update public.depots set lat = 33.63, lng = -117.94;
select public.t_as(1);
set local role authenticated;
select is(public.my_laundry_run() - 'date' - 'order_id', '{"kind": "laundry_pickup", "chains": ["target"], "fee_cents": 399, "usual_cents": 599}'::jsonb, 'the store on the way in');
reset role;
select public.t_server();
select is((public.q(1, 1, true) ->> 'delivery_cents') || ' ' || (public.q(1, 1, true) ->> 'deliver_on'), '399 ' || (public.la()::date + 1), 'costs less, and comes with the laundry');
select public.sd('{"bundle_detour_miles": 0}');
select is(public.q(1, 1, true) ->> 'delivery_cents', '599', 'unless it''s out of the way');
select public.t_as(1);
set local role authenticated;
select is(public.my_laundry_run(), null, 'and then it isn''t offered');
reset role;
select public.sd('{"bundle_detour_miles": 2, "cutoff": "00:00"}');
select public.t_server();
select is(public.q(1, 1, true) ->> 'problem', null, 'a run tomorrow doesn''t mind today''s cutoff');
select public.sd('{"cutoff": "23:59:59"}');
create temporary table o6 as select public.t_buy(6, 1, 1, true) as id;
grant select on o6 to authenticated;
select public.shop_hold_placed('pi_120_6', (select held_cents from private.shop_payments where stripe_payment_intent_id = 'pi_120_6'));
update public.stops set assigned_driver_id = public.t_user(5), seq = 3 where order_id = 'e1200000-0000-4000-8000-000000000001' and kind = 'laundry_pickup';
select public.t_as(3);
set local role authenticated;
select public.ops_start_same_day((select id from o6));
select public.ops_clear_total((select id from o6), (select id from branch), 3233);
select public.ops_log_receipt((select id from o6), (select id from branch), (select jsonb_agg(jsonb_build_object('id', id, 'qty', 1, 'cents', price_cents)) from public.shop_order_items where order_id = (select id from o6)), 233, 3233, 'T-66', 'Rapidual');
select public.ops_ready_same_day((select id from o6), (select id from branch));
reset role;
select is((select count(*)::int from public.stops where shop_order_id = (select id from o6)), 0, 'ready first still waits for the money');
select public.t_server();
select public.shop_payment_captured('pi_120_6', 3632);
select is((select array_agg(distinct assigned_driver_id::text || service_date) from public.stops where shop_order_id = (select id from o6)), array[public.t_user(5)::text || (public.la()::date + 1)], 'one driver, one trip, on laundry day');

-- ── The numbers ──
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.same_day_numbers(current_date, current_date) $$, '42501', null, 'ours alone');
reset role;
select public.t_as(3);
set local role authenticated;
select is((public.same_day_numbers(public.la()::date - 1, public.la()::date + 3)) - 'by_chain' - 'minutes_to_place' - 'variance_bps' - 'canceled' - 'items' - 'items_out',
  '{"real_money": false, "orders": 6, "paid": 2, "late": 1, "laundry_orders": 1, "attached": 1, "average_cents": 3811, "fees_cents": 998, "held_cents": 8464, "charged_cents": 7621, "swaps_asked": 2, "swaps_yes": 1, "route_days": 0, "miles": null, "miles_saved": null, "stops_per_mile": null}'::jsonb,
  'counted from the orders, and nothing where no route was measured');
reset role;

-- ── Local stores are as they were ──
select is((select count(*)::int from public.live_stores()), 0, 'a retailer''s branch isn''t a local store') from (select public.t_as(1)) x;

-- ── Someone leaves ──
select public.t_server();
update public.shop_orders set user_id = null where id = (select id from o1);
select is((select concat_ws('|', gate_code, handoff, line1, instructions) from public.shop_orders where id = (select id from o1)), '', 'their gate code goes with them');

-- ── Back and forth ──
savepoint there;
\set ON_ERROR_STOP off
\ir 0120_rollback_body.sqlinc
\set ON_ERROR_STOP on
rollback to savepoint there;
select has_table('public', 'chains', 'it won''t roll back over money');
delete from private.shop_refunds;
update private.shop_payments set status = 'released', captured_cents = 0;
\ir 0120_rollback_body.sqlinc
select hasnt_table('public', 'chains', 'rolled back');
select hasnt_column('public', 'shop_orders', 'kind', 'with nothing left behind');
\ir 0120_apply_body.sqlinc
select has_table('public', 'chains', 'and it applies again');
select * from finish();
rollback;
