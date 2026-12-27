-- pgTAP for migration 0093. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.st(p int) returns uuid language sql immutable as $$ select ('b9300000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.pr(p int) returns uuid language sql immutable as $$ select ('c9300000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.od(p int) returns uuid language sql immutable as $$ select ('d930000' || p || '-0000-4000-8000-000000000001')::uuid $$;
create function public.shop(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'shop' $$;
create function public.la() returns timestamp language sql stable as $$ select now() at time zone 'America/Los_Angeles' $$;
insert into public.partners (id, name, contact_name, phone, status) values (public.t_user(2), 'Test Partner', 'Tess', '9495550100', 'approved');
insert into public.partner_members (partner_id, user_id) values (public.t_user(2), public.t_user(2));
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values
  (public.st(1), public.t_user(2), 'Big Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live'),
  (public.st(2), public.t_user(2), 'Small Books', 'books', '2 Test Way', 'Newport Beach', '92660', 33.626, -117.905, 'live'),
  (public.st(3), public.t_user(2), 'Not live', 'books', '3 Test Way', 'Newport Beach', '92660', 33.626, -117.905, 'draft');
-- Open all day, every day, so the hour this runs doesn't matter.
insert into public.store_hours (store_id, weekday, opens, closes) select s, d, '00:00', '23:59' from unnest(array[public.st(1), public.st(2), public.st(3)]) s, generate_series(0, 6) d;
update public.app_settings set value = 'true' where key = 'marketplace_open';
-- Nor the weekday, which 0119 checks.
update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key = 'pickup_windows';
insert into public.products (id, store_id, external_id, name, price_cents, stock, status, created_at) values
  (public.pr(1), public.st(1), 'a', 'Blue mug', 2000, 5, 'live', now()), (public.pr(2), public.st(1), 'b', 'Green mug', 2400, null, 'live', now() - interval '1 day'), (public.pr(3), public.st(1), 'c', 'Red mug', 1500, 0, 'live', now()),
  (public.pr(4), public.st(2), 'd', 'Tide tables', 1200, 2, 'live', now() - interval '9 days'), (public.pr(5), public.st(1), 'e', 'Hidden mug', 2000, 9, 'hidden', now()), (public.pr(6), public.st(3), 'f', 'Far book', 2000, 9, 'live', now());
select public.shop('{"enabled": true, "order_from": "00:00", "order_until": "23:59:59", "tax_bps": {"92660": 775}}');

-- ── Off ──
select public.t_as(1);
set local role authenticated;
select is((select count(*)::int from public.shop_today('92660')) + (select count(*)::int from public.shop_finds()), 0, 'off');
reset role;
update public.app_settings set value = '{"enabled": true}' where key = 'shop_plus';

-- ── Today. These two need an hour of the day left, so they say so late at night. ──
set local role authenticated;
select is((select count(*)::int from public.shop_today('92660')), case when public.la()::time < '23:29' then 2 else 0 end, 'both live stores, until there''s no time to answer');
select is((select max((order_by at time zone 'America/Los_Angeles')::time)::text from public.shop_today('92660')), case when public.la()::time < '23:29' then '23:29:00' end, 'the store''s closing, less the time it has to answer');
select is((select count(*)::int from public.shop_today('90001')), 0, 'not outside the area');
select is((select count(*)::int from public.shop_today('92625')), 0, 'or where there''s no tax rate, since checkout would say no');
reset role;
select public.shop(jsonb_build_object('order_until', to_char(public.la() - interval '1 minute', 'HH24:MI')));
select is((select count(*)::int from public.shop_today('92660')), case when public.la()::time < '00:01' then 2 else 0 end, 'not after our own cutoff');
select public.shop('{"order_until": "23:59:59"}');
insert into public.app_settings (key, value) values ('closed_dates', jsonb_build_array(jsonb_build_object('date', to_char(public.la(), 'YYYY-MM-DD'), 'name', 'Test Day'))) on conflict (key) do update set value = excluded.value;
select is((select count(*)::int from public.shop_today('92660')), 0, 'not on a day we''re closed');
delete from public.app_settings where key = 'closed_dates';
insert into public.store_closed_days (store_id, day) values (public.st(1), public.la()::date);
select is((select count(*)::int from public.shop_today('92660') where store_id = public.st(1)), 0, 'or a day the store is');
delete from public.store_closed_days;
select public.shop('{"enabled": false}');
select is((select count(*)::int from public.shop_today('92660')), 0, 'and not until ordering is on');
select public.shop('{"enabled": true}');

-- ── Finds ──
set local role authenticated;
select results_eq('select name from public.shop_finds(33.62, -117.9)', $$ values ('Blue mug'::text), ('Tide tables'), ('Green mug') $$, 'one from each store first, and nothing sold out, hidden, or not live');
select is((select count(*)::int from public.shop_finds(null, null, 1)), 1, 'as many as asked');
reset role;

-- ── Searches ──
create function public.look(n int, p_term text, p_found int default 0) returns void language plpgsql as $$ begin perform public.t_as(n); perform public.note_search(p_term, p_found); end $$;
select public.look(n, 'Birthday  Candles') from unnest(array[1, 4, 5]) n;
select public.look(n, 'mug', 2) from unnest(array[1, 4, 5]) n;
select public.look(n, 'balloons') from unnest(array[1, 1, 4, 2]) n;
select public.look(n, x) from generate_series(4, 6) n, unnest(array['412 main st', 'casey@example.test', 'x', '949-555-0100']) x;
select is((select count(*)::int from private.shop_searches where term !~ '^[a-z ]+$'), 0, 'numbers and emails are never kept');
select public.t_as(2);
set local role authenticated;
select results_eq(format('select * from public.store_demand(%L)', public.st(1)), $$ values ('birthday candles'::text, 3) $$, 'what three people looked for and nobody had');
reset role;
select public.t_as(1);
set local role authenticated;
select throws_ok(format('select * from public.store_demand(%L)', public.st(1)), '42501', null, 'only the store');
select throws_ok(format('select public.store_pulse(%L)', public.st(1)), '42501', null, 'the same for its week');
select throws_ok('select * from private.shop_searches', '42501', null, 'and nobody reads who looked');
reset role;

-- ── Orders, for the week and the notes ──
create function public.t_order(p int, p_ago interval, p_state text, p_had int) returns void language plpgsql security definer as $$
begin
  insert into public.shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, confirm_by)
  values (public.od(p), public.t_user(1), gen_random_uuid(), '1 Demand St', 'Newport Beach', '92660', 33.62, -117.87, 4000, 599, 775, 310, 'placed', now() - p_ago, now() + interval '30 minutes');
  insert into public.shop_order_stores (order_id, store_id, store_name, state, answered_at) values (public.od(p), public.st(1), 'Big Gifts', p_state, case when p_state <> 'waiting' then now() - p_ago + interval '4 minutes' end);
  insert into public.shop_order_items (order_id, store_id, product_id, name, price_cents, qty, confirmed_qty) values (public.od(p), public.st(1), public.pr(1), 'Blue mug', 2000, 2, p_had);
  insert into private.shop_payments (order_id, status, held_cents, captured_cents, stripe_payment_intent_id) values (public.od(p), case when p_had > 0 then 'captured' else 'held' end, 4909, case when p_had > 0 then 100 else 0 end, 'pi_93_' || p);
end $$;
select public.t_order(1, '0', 'waiting', null), public.t_order(2, '0', 'confirmed', 2), public.t_order(3, '7 days', 'confirmed', 1);

select public.t_as(1);
set local role authenticated;
select lives_ok(format('select public.set_gift_note(%L, ''Happy birthday, Mom'')', public.od(1)), 'a note');
select lives_ok(format('select public.set_gift_note(%L, ''  Happy birthday, Mom!  '')', public.od(1)), 'changed');
select is((select note from public.shop_gift_notes), 'Happy birthday, Mom!', 'once');
select throws_ok(format('select public.set_gift_note(%L, ''Too late'')', public.od(2)), 'P0001', 'It''s already packed, so the note can''t change.', 'not once it''s packed');
select throws_ok(format('select * from public.store_gift_notes(%L)', public.st(1)), '42501', null, 'only the store asks');
reset role;
select public.t_as(4);
set local role authenticated;
select throws_ok(format('select public.set_gift_note(%L, ''Mine'')', public.od(1)), 'P0002', null, 'or writes on someone else''s order');
select is((select count(*)::int from public.shop_gift_notes), 0, 'or reads it');
reset role;
select public.t_as(2);
set local role authenticated;
select results_eq(format('select * from public.store_gift_notes(%L)', public.st(1)), format('select %L::uuid, ''Happy birthday, Mom!''::text', public.od(1)), 'the store sees the words, and not who wrote them');
select is(public.store_pulse(public.st(1)) - 'answer_minutes', '{"orders": 1, "orders_before": 1, "cents": 4000, "cents_before": 2000, "had_percent": 75, "missed": 0, "low": 1}'::jsonb, 'their week');
select is((public.store_pulse(public.st(1)) ->> 'answer_minutes')::int, 4, 'and how fast they answer');

-- ── Stock ──
select lives_ok(format('select public.set_product_stock(%L, 12, ''0123456789012'')', public.pr(1)), 'counted by barcode');
select is((select stock || barcode from public.products where id = public.pr(1)), '120123456789012', 'saved');
select lives_ok(format('select public.set_product_stock(%L, 11)', public.pr(1)), 'again without one');
select is((select barcode from public.products where id = public.pr(1)), '0123456789012', 'keeps it');
select throws_ok(format('select public.set_product_stock(%L, 1, ''0123456789012'')', public.pr(2)), 'P0001', 'That barcode is already on another product.', 'one barcode, one product');
select throws_ok(format('select public.set_product_stock(%L, -1)', public.pr(1)), '22023', null, 'a real count');
reset role;
select public.t_as(1);
set local role authenticated;
select throws_ok(format('select public.set_product_stock(%L, 1)', public.pr(1)), '42501', null, 'not someone else''s');
reset role;
update public.products set source = 'shopify' where id = public.pr(4);
select public.t_as(2);
set local role authenticated;
select throws_ok(format('select public.set_product_stock(%L, 1)', public.pr(4)), 'P0001', 'This comes from your shop system. Change it there.', 'the shop system wins');
reset role;
select ok((select bool_and(confdeltype = 'c') from pg_constraint where conrelid in ('private.shop_searches'::regclass, 'public.shop_gift_notes'::regclass) and contype = 'f'), 'searches and notes go with the account');
select * from finish();
rollback;
