-- pgTAP for migration 0137. Local database only. The races themselves are in scripts/race-chaos.py, with real connections.
begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.so(p int) returns uuid language sql immutable as $$ select ('d1370000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.it(p int) returns uuid language sql immutable as $$ select ('c1370000-0000-4000-8000-00000000000' || p)::uuid $$;
update public.app_settings set value = value || '{"enabled": true}' where key in ('ops_room', 'order_help');
insert into public.chain_items (id, chain_id, sku, name, price_cents, product_url, image_path, status, image_source) select public.it(n), 'target', '137-' || n, 'Thing ' || n, 1000, 'https://example.test/' || n, 'items/target/7' || n || '.png', 'live', 'https://example.test/' || n || '.png' from generate_series(1, 2) n;
update public.chains set status = 'live' where id = 'target';
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values (public.it(9), 'target', 'Target', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live', now());
-- 1 is being bought. 2 was bought, and $27.54 was taken.
insert into public.shop_orders (id, user_id, client_request_id, kind, state, placed_at, confirm_by, zip, line1, items_cents, delivery_cents, tax_bps, tax_cents, buffer_cents, deliver_on, handoff, final_items_cents, final_tax_cents, ops_started_at, ops_by)
  select public.so(n), public.t_user(1), gen_random_uuid(), 'same_day', case n when 1 then 'placed' else 'confirmed' end, now(), now() + interval '30 minutes', '92660', '1 Test St', 2000, 599, 775, 155, 500, (now() at time zone 'America/Los_Angeles')::date, 'door', case n when 2 then 2000 end, case n when 2 then 155 end, now(), public.t_user(3) from generate_series(1, 2) n;
insert into public.shop_order_stores (order_id, store_id, store_name, commission_bps, state) select public.so(n), public.it(9), 'Target', 0, case n when 1 then 'waiting' else 'confirmed' end from generate_series(1, 2) n;
insert into public.shop_order_items (id, order_id, store_id, chain_item_id, name, price_cents, qty) values (public.it(5), public.so(1), public.it(9), public.it(1), 'Thing 1', 1000, 2);
insert into private.shop_payments (order_id, held_cents, status, stripe_payment_intent_id, captured_cents) select public.so(n), 3254, case n when 1 then 'held' else 'captured' end, 'pi_137_' || n, case n when 1 then 0 else 2754 end from generate_series(1, 2) n;

-- ── Too late by a second ──
insert into public.shop_swap_offers (id, order_id, item_id, chain_item_id, name, price_cents, qty, answer_by) values (public.it(6), public.so(1), public.it(5), public.it(2), 'Thing 2', 1000, 2, now() - interval '1 second');
select public.t_as(1); set local role authenticated;
select is(public.answer_swap(public.it(6), true), 'expired', 'a yes after the deadline is a no');
reset role; select public.t_server();
select is((select string_agg(title || ' ' || (user_id = public.t_user(3)), ',') from public.notifications where dedupe_key = 'swap-answer-' || public.it(6)), 'No answer about a swap true', 'and whoever is buying hears it');
select public.same_day_tick();
select is((select count(*)::int from public.notifications where dedupe_key = 'swap-answer-' || public.it(6)), 1, 'once, even after the clock looks');
select is((select count(*)::int from public.shop_order_items where replaces = public.it(5)), 0, 'nothing is added to the order');

-- ── A refund the bank turned down ──
select public.t_as(3); set local role authenticated;
select public.refund_same_day_amount(public.so(2), 2000, 'missing', 'the lamp', public.it(7));
reset role; update private.shop_refunds set status = 'failed', failure = 'the bank said no';
create temporary table f as select id from private.shop_refunds; grant select on f to authenticated;
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.retry_shop_refund((select id from f)) $$, '42501', null, 'a customer can''t send one');
reset role; select public.t_as(3); set local role authenticated;
select public.refund_same_day_amount(public.so(2), 2600, 'missing', 'another way', public.it(8));
select throws_ok($$ select public.retry_shop_refund((select id from f)) $$, 'P0001', 'That''s more than is left on this order', 'it went back another way, so not twice');
reset role; update private.shop_refunds set status = 'failed' where cents = 2600;
select public.t_as(3); set local role authenticated;
select lives_ok($$ select public.retry_shop_refund((select id from f)) $$, 'with room for it, it goes again');
select lives_ok($$ select public.retry_shop_refund((select id from f)) $$, 'and a second tap');
reset role;
select is((select status || ' ' || attempt from private.shop_refunds where id = (select id from f)), 'new 2', 'is the same try');

-- ── The same question twice ──
select public.t_as(1); set local role authenticated;
select is(public.ask_order_help(public.so(1), 'concierge', 'Inside, please', public.it(4)), public.ask_order_help(public.so(1), 'concierge', 'Inside, please', public.it(4)), 'one question');
reset role;
select is((select count(*)::int from public.claims where request_id = public.it(4)), 1, 'saved once');
select is((select count(*)::int from public.notifications where title = 'A message for the concierge'), 1, 'and we hear it once');

-- ── Still only for the server ──
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.open_job_with_code(auth.uid(), public.t_address(), 2, 1, 1, gen_random_uuid(), 'X') $$, '42501', null, 'a customer can''t open a pickup around the server');
select throws_ok($$ select public.open_same_day_order_with_code(auth.uid(), public.t_address(), '[]', 1, gen_random_uuid(), false, '{}', 'X') $$, '42501', null, 'or a store order');
reset role;

\ir 0148_rollback_body.sqlinc
\ir 0146_rollback_body.sqlinc
\ir 0137_rollback_body.sqlinc
select ok((select prosrc !~ 'open_job:' from pg_proc where proname = 'open_job_with_code'), 'undone');
\ir 0137_apply_body.sqlinc
\ir 0137_apply_body.sqlinc
select ok((select prosrc ~ 'open_job:' from pg_proc where proname = 'open_job_with_code'), 'and done twice');
select is((select string_agg(proname, ' ' order by proname) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('open_job_with_code', 'open_same_day_order_with_code', 'answer_swap', 'retry_shop_refund', 'ask_order_help') and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute') <> (proname in ('answer_swap', 'retry_shop_refund', 'ask_order_help')))), null, 'who can call them hasn''t changed');
select * from finish();
rollback;
