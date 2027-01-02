-- pgTAP for migration 0136. Local database only.
begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.tod() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
create function public.it(p int) returns uuid language sql immutable as $$ select ('c1360000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.so(p int) returns uuid language sql immutable as $$ select ('d1360000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.line(p int) returns uuid language sql immutable as $$ select ('e1360000-0000-4000-8000-00000000000' || p)::uuid $$;
update public.profiles set is_admin = true, full_name = 'Ada Buyer' where id = public.t_user(7);
select is((select value from public.app_settings where key = 'buyer_queue'), '{"enabled": false, "testers": []}'::jsonb, 'ships off');
insert into public.chain_items (id, chain_id, sku, name, price_cents, product_url, image_path, status, image_source) select public.it(n), 'target', '136-' || n, 'Thing ' || n, 1000, 'https://example.test/' || n, 'items/target/' || n || '.png', 'live', 'https://example.test/' || n || '.png' from generate_series(1, 3) n;
update public.chains set status = 'live' where id = 'target';
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values (public.it(9), 'target', 'Target', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live', now());
-- Orders 1 and 2 are paid. 3's card never held.
insert into public.shop_orders (id, user_id, client_request_id, kind, state, placed_at, confirm_by, zip, line1, items_cents, delivery_cents, tax_bps, tax_cents, buffer_cents, deliver_on, handoff) select public.so(n), public.t_user(least(n, 2)), gen_random_uuid(), 'same_day', case when n = 3 then 'placing' else 'placed' end, now(), now() + interval '90 minutes', '92660', '1 Demand St', 2000, 599, 775, 155, 500, public.tod(), 'door' from generate_series(1, 3) n;
insert into public.shop_order_stores (order_id, store_id, store_name, commission_bps) select public.so(n), public.it(9), 'Target', 0 from generate_series(1, 3) n;
insert into public.shop_order_items (id, order_id, store_id, chain_item_id, name, price_cents, qty) select public.line(n), public.so(n), public.it(9), public.it(1), 'Thing 1', 1000, 2 from generate_series(1, 3) n;
insert into private.shop_payments (order_id, held_cents, status, stripe_payment_intent_id) select public.so(n), 3254, case when n = 3 then 'new' else 'held' end, 'pi_136_' || n from generate_series(1, 3) n;

-- ── Only us ──
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.buying_board() $$, '42501', null, 'not a customer');
select throws_ok($$ select public.start_run(array[public.so(1)]) $$, '42501', null, 'nor starting');
select throws_ok($$ select public.mark_found(array[public.line(1)], true) $$, '42501', null, 'nor marking');
select throws_ok($$ select public.offer_swap_all(array[public.line(1)], public.it(2), 1000) $$, '42501', null, 'nor asking');
reset role;
select public.t_as(3); set local role authenticated;
select is(public.buying_board(), '{"on": false}'::jsonb, 'off');
reset role; update public.app_settings set value = value || '{"enabled": true}' where key = 'buyer_queue';
select public.t_as(3); set local role authenticated;
select is((select (b #>> array['orders', public.so(1)::text, 'deliver_by'])::timestamptz from public.buying_board() b), (public.tod() + time '18:00') at time zone 'America/Los_Angeles', 'by the end of the day');
select is((select (select count(*)::int from jsonb_object_keys(b -> 'orders')) from public.buying_board() b), 2, 'the one with no money isn''t there');

-- ── Starting a run ──
select public.mark_found(array[public.line(1)], true);
select is(public.buying_board() -> 'found', '[]'::jsonb, 'nothing''s found in an order nobody started');
reset role;
select public.t_as(3);
create temp table run as select public.start_run(array[public.so(1), public.so(2), public.so(3), public.so(1)]) as v;
select is((select (v ->> 'started') || ' ' || (v #>> '{skipped,0,why}') from run), '2 The money for this order isn''t secured. Don''t buy anything.', 'both paid ones start, and the unpaid one says why');
select is((select ops_started_at from public.shop_orders where id = public.so(3)), null, 'and isn''t started');
select public.t_as(7);
select is(public.start_run(array[public.so(1), public.so(2)]) ->> 'started', '0', 'someone else can''t start them again');
select throws_ok($$ select public.start_run('{}') $$, '22023', null, 'a run has orders in it');

-- ── The shelf ──
select public.t_as(3); set local role authenticated;
select public.mark_found(array[public.line(1), public.line(2)], true); select public.mark_found(array[public.line(1)], true);
select is(jsonb_array_length(public.buying_board() -> 'found'), 2, 'found for both');
select is(public.offer_swap_all(array[public.line(1), public.line(2)], public.it(2), 1100) ->> 'asked', '2', 'it''s out, and both are asked');
select is(jsonb_array_length(public.buying_board() -> 'found') || ' ' || (select count(*) from jsonb_object_keys(public.buying_board() -> 'asked')), '0 2', 'so it isn''t found anymore');
select is((select v ->> 'asked' || ' ' || (v #>> '{skipped,0,why}') from (select public.offer_swap_all(array[public.line(1)], public.it(3), 1000) as v) x), '0 They''ve already been asked about this one.', 'nobody is asked twice');
reset role;
select is((select count(*)::int from public.notifications where title = 'Thing 1 is out'), 2, 'each customer hears');
-- One says yes. The other never answers, and at the deadline it's a no.
select public.t_as(1); set local role authenticated;
select is((select public.answer_swap(f.id, true) from public.shop_swap_offers f where f.item_id = public.line(1)), 'approved', 'one says yes');
reset role;
update public.shop_swap_offers set answer_by = now() - interval '1 second' where item_id = public.line(2);
select public.same_day_tick();
select is((select status from public.shop_swap_offers where item_id = public.line(2)), 'expired', 'no answer is a no, without anyone doing anything');
select public.t_as(2); set local role authenticated;
select is((select public.answer_swap(f.id, true) from public.shop_swap_offers f where f.item_id = public.line(2)), 'expired', 'and a late yes is still a no');
reset role; select public.t_as(3); set local role authenticated;
select is((select count(*)::int from jsonb_object_keys(public.buying_board() -> 'asked')), 0, 'nothing left to wait for');
-- A receipt that doesn't add up, typed from the paper.
select public.ops_clear_total(public.so(1), public.it(9), 2371);
select throws_ok($$ select public.ops_log_receipt(public.so(1), public.it(9), (select jsonb_agg(jsonb_build_object('id', i.id, 'qty', 2, 'cents', 2200)) from public.shop_order_items i where i.order_id = public.so(1) and i.replaces is not null), 171, 2731, '12-34', 'Rapidual') $$, '22023', 'The lines and tax come to $23.71, not $27.31.', 'the total on the paper has to be what the lines come to');
reset role;

-- Riding with their laundry, it's due when the laundry is.
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) select 'b1360000-0000-4000-8000-000000000001', public.t_user(1), public.t_address(), 'scheduled', 1, (select (min(d::date) + time '10:00') at time zone 'America/Los_Angeles' from generate_series(current_date + 1, current_date + 8, interval '1 day') d where extract(dow from d) = (select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660')) where public.booking_blocked_for(public.t_user(1)) is not true;
select public.t_server();
update public.shop_orders set laundry_order_id = 'b1360000-0000-4000-8000-000000000001', deliver_on = (select service_date from public.stops where order_id = 'b1360000-0000-4000-8000-000000000001' and kind = 'laundry_pickup') where id = public.so(2);
select is((select private.store_deliver_by(o) from public.shop_orders o where o.id = public.so(2)), (select private.stop_due(s) from public.stops s where s.order_id = 'b1360000-0000-4000-8000-000000000001' and s.kind = 'laundry_pickup'), 'due with the laundry it rides with');

\ir 0148_rollback_body.sqlinc
\ir 0146_rollback_body.sqlinc
\ir 0137_rollback_body.sqlinc
\ir 0136_rollback_body.sqlinc
select hasnt_function('public', 'buying_board', 'undone');
\ir 0136_apply_body.sqlinc
\ir 0136_apply_body.sqlinc
select has_function('public', 'buying_board', 'and done twice');
select * from finish();
rollback;
