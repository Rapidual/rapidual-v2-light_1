-- pgTAP for migration 0127. Local database only, with made-up orders and a made-up store.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.sw(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'ops_room' $$;
create function public.tod() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;

-- ── Branches ──
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status) values ('c1270000-0000-4000-8000-000000000001', 'target', 'Target Test', 'other', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.87, 'draft');
insert into public.store_hours (store_id, weekday, opens, closes) select 'c1270000-0000-4000-8000-000000000001', d, '08:00', '22:00' from generate_series(0, 6) d;
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.note_branch_places('[]') $$, '42501', null, 'only an admin says where a branch is');
reset role;
select public.t_as(3);
set local role authenticated;
select is(public.note_branch_places('[{"chain":"target","line1":" 1 TEST way","zip":"92660","placed":"address"},{"chain":"target","line1":"1 Test Way","zip":"92660","placed":"guess"},{"chain":"cvs","line1":"1 Test Way","zip":"92660","placed":"both"}]'), 1, 'one real branch, matched however it''s typed');
select is((select placed || ' ' || status from public.stores where id = 'c1270000-0000-4000-8000-000000000001'), 'address draft', 'knowing the address isn''t checking it');
select throws_ok($$ select public.confirm_branch('c1270000-0000-4000-8000-000000000001', true) $$, '22023', 'Check its address, hours, and pickup spot first.', 'and nobody is sent there until a person has');
reset role;
update public.stores set placed = 'both' where id = 'c1270000-0000-4000-8000-000000000001';
set local role authenticated;
select throws_ok($$ select public.confirm_branch('c1270000-0000-4000-8000-000000000001', true) $$, '22023', null, 'even when two maps agree');
reset role;

-- ── The room, off ──
select is((select value ->> 'enabled' from public.app_settings where key = 'ops_room'), 'false', 'it ships off');
set local role authenticated;
select is(public.ops_room(), '{"on": false}'::jsonb, 'and says nothing');
reset role;
select public.sw('{"enabled": true}');
select public.t_as(4);
set local role authenticated;
select throws_ok($$ select public.ops_room() $$, '42501', null, 'a driver never sees it');
reset role;

-- ── What's open, and when it's due ──
select public.t_server();
select public.t_scheduled('b1270000-0000-4000-8000-000000000001');
select public.t_scheduled('b1270000-0000-4000-8000-000000000002');
set local session_replication_role = replica;
delete from public.stops where order_id::text like 'b127%';
update public.orders set scheduled_for = (public.tod() + time '8:00') at time zone 'America/Los_Angeles' where id::text like 'b127%';
insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, final_items_cents, final_tax_cents, kind, state, delivery, placed_at, confirm_by, deliver_on) values
  ('d1270000-0000-4000-8000-000000000001', public.t_user(1), gen_random_uuid(), '92660', 2000, 599, 775, 155, 2000, 155, 'same_day', 'confirmed', 'waiting', now(), now(), public.tod()),
  ('d1270000-0000-4000-8000-000000000002', public.t_user(2), gen_random_uuid(), '92660', 2000, 599, 775, 155, null, null, 'same_day', 'placed', 'waiting', now(), now() + interval '20 minutes', public.tod()),
  ('d1270000-0000-4000-8000-000000000003', public.t_user(2), gen_random_uuid(), '92660', 2000, 599, 775, 155, null, null, 'same_day', 'placing', 'waiting', null, null, public.tod());
insert into public.shop_order_stores (order_id, store_id, store_name, state, commission_bps) select id, 'c1270000-0000-4000-8000-000000000001', 'Target', 'confirmed', 0 from public.shop_orders where id::text like 'd127%';
insert into public.shop_order_items (id, order_id, store_id, name, price_cents, qty, confirmed_qty, line_cents) values ('e1270000-0000-4000-8000-000000000001', 'd1270000-0000-4000-8000-000000000001', 'c1270000-0000-4000-8000-000000000001', 'Mug', 1000, 2, 2, 2000);
insert into private.shop_payments (order_id, status, held_cents, captured_cents, stripe_payment_intent_id) values ('d1270000-0000-4000-8000-000000000001', 'captured', 3200, 2754, 'pi_1'), ('d1270000-0000-4000-8000-000000000002', 'held', 3200, 0, 'pi_2');
insert into public.stops (id, service_date, seq, kind, status, assigned_driver_id, order_id, shop_order_id, customer_name, address_line) values
  ('e1270000-0000-4000-8000-0000000000a1', public.tod(), 1, 'laundry_pickup', 'pending', public.t_user(4), 'b1270000-0000-4000-8000-000000000001', null, 'P1', 'a'),
  ('e1270000-0000-4000-8000-0000000000a2', public.tod() - 1, 1, 'laundry_return', 'pending', null, 'b1270000-0000-4000-8000-000000000002', null, 'P1', 'a'),
  ('e1270000-0000-4000-8000-0000000000a3', public.tod(), 2, 'retail_dropoff', 'pending', public.t_user(4), null, 'd1270000-0000-4000-8000-000000000001', 'P1', 'a'),
  ('e1270000-0000-4000-8000-0000000000a4', public.tod(), 3, 'laundry_return', 'completed', public.t_user(4), 'b1270000-0000-4000-8000-000000000001', null, 'P1', 'a'),
  ('e1270000-0000-4000-8000-0000000000a5', public.tod() + 1, 1, 'laundry_pickup', 'pending', null, 'b1270000-0000-4000-8000-000000000002', null, 'P1', 'a');
set local session_replication_role = origin;
create function public.st(p_n int, p_key text) returns text language sql stable as $$ select s ->> p_key from jsonb_array_elements(public.ops_room() -> 'stops') s where s ->> 'id' = 'e1270000-0000-4000-8000-0000000000a' || p_n $$;
select public.t_as(3);
set local role authenticated;
select is(jsonb_array_length(public.ops_room() -> 'stops'), 3, 'open today, or left open. Not finished, and not tomorrow''s');
select is(public.st(1, 'due_at')::timestamptz, (public.tod() + time '11:00') at time zone 'America/Los_Angeles', 'a pickup is due by the end of its window');
select is(public.st(3, 'due_at')::timestamptz, (public.tod() + time '18:00') at time zone 'America/Los_Angeles', 'a delivery by 6');
select is(public.st(2, 'due_at')::timestamptz < now(), true, 'yesterday''s is past due');
select is(public.st(2, 'driver_id'), null, 'and shows it has no driver');
select is(public.st(2, 'ready'), 'false', 'or that it isn''t clean yet');
select is(public.ops_room() #>> '{to_buy,0,id}', 'd1270000-0000-4000-8000-000000000002', 'a store order we still have to buy');
select is(jsonb_array_length(public.ops_room() -> 'to_buy'), 1, 'but not one whose card isn''t held');
reset role;

-- ── Reports ──
insert into public.claims (id, user_id, issue, details, shop_order_id, photo_path) values ('f1270000-0000-4000-8000-000000000001', public.t_user(1), 'missing', 'One mug', 'd1270000-0000-4000-8000-000000000001', 'x/y.jpg');
insert into public.ops_alerts (fingerprint, kind, issue, details, shop_order_id) values ('low:1', 'low_rating', 'other', '2 stars', 'd1270000-0000-4000-8000-000000000001');
set local role authenticated;
select is((select string_agg((r ->> 'source') || ' ' || (r ->> 'kind') || ' ' || (r ->> 'refundable_cents'), ', ' order by r ->> 'source' desc) from jsonb_array_elements(public.ops_room() -> 'reports') r), 'customer missing 2754, alert low_rating 2754', 'a report and a low rating, with what could go back');

-- ── Money back ──
select throws_ok($$ select public.refund_same_day_amount('d1270000-0000-4000-8000-000000000001', 500, 'nice', 'They asked', gen_random_uuid()) $$, '22023', 'Say why, in a few words', 'a reason from the list');
select throws_ok($$ select public.refund_same_day_amount('d1270000-0000-4000-8000-000000000001', 500, 'late', '', gen_random_uuid()) $$, '22023', 'Say why, in a few words', 'and in words');
select throws_ok($$ select public.refund_same_day_amount('d1270000-0000-4000-8000-000000000001', 2755, 'late', 'Two hours late', gen_random_uuid()) $$, 'P0001', 'That''s more than is left on this order', 'never a cent more than we took');
select throws_ok($$ select public.refund_same_day_amount('d1270000-0000-4000-8000-000000000002', 100, 'late', 'Two hours late', gen_random_uuid()) $$, 'P0001', 'There''s nothing to refund yet', 'nothing from a hold');
select is(public.refund_same_day_amount('d1270000-0000-4000-8000-000000000001', 599, 'late', ' Two hours late ', 'a1270000-0000-4000-8000-000000000001'), 599, 'part of it');
select is(public.refund_same_day_amount('d1270000-0000-4000-8000-000000000001', 599, 'late', 'Two hours late', 'a1270000-0000-4000-8000-000000000001'), 599, 'tapped twice');
reset role;
select is((select count(*) || ' ' || min(reason) || ' ' || min(note) || ' ' || bool_and(made_by = public.t_user(3)) || ' ' || min(status) from private.shop_refunds), '1 late Two hours late true new', 'is one refund, with who and why');
set local role authenticated;
select throws_ok($$ select public.refund_same_day_amount('d1270000-0000-4000-8000-000000000001', 2156, 'other', 'Rest of it', gen_random_uuid()) $$, 'P0001', 'That''s more than is left on this order', 'the first one counts');
select is(public.refund_same_day_items('d1270000-0000-4000-8000-000000000001', '[{"id":"e1270000-0000-4000-8000-000000000001","qty":1}]', 'One was missing'), 1077, 'an item is worth its price and tax, whatever we gave for being late');
select is((select r ->> 'refundable_cents' from jsonb_array_elements(public.ops_room() -> 'reports') r where r ->> 'source' = 'customer'), '1078', 'what''s left goes down');
select is((select jsonb_array_length(r -> 'refunds') from jsonb_array_elements(public.ops_room() -> 'reports') r where r ->> 'source' = 'customer'), 2, 'and both are on the report');
select is(public.refund_same_day_items('d1270000-0000-4000-8000-000000000001', '[{"id":"e1270000-0000-4000-8000-000000000001","qty":1}]', 'So was the other'), 1078, 'the last item, up to what''s left');
select throws_ok($$ select public.refund_same_day_amount('d1270000-0000-4000-8000-000000000001', 1, 'other', 'One more', gen_random_uuid()) $$, 'P0001', 'That''s more than is left on this order', 'and then there''s nothing');
reset role;
select is((select sum(cents)::int from private.shop_refunds), 2754, 'all of it, to the cent');
update private.shop_refunds set status = 'failed' where request_id = 'a1270000-0000-4000-8000-000000000001';
set local role authenticated;
select is(public.refund_same_day_amount('d1270000-0000-4000-8000-000000000001', 599, 'late', 'Two hours late', 'a1270000-0000-4000-8000-000000000001'), 599, 'one Stripe refused can go again');
reset role;
select is((select status || ' ' || attempt from private.shop_refunds where request_id = 'a1270000-0000-4000-8000-000000000001'), 'new 2', 'as the same refund');
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.refund_same_day_amount('d1270000-0000-4000-8000-000000000001', 1, 'other', 'Please', gen_random_uuid()) $$, '42501', null, 'a customer can''t refund themselves');
reset role;

-- ── Undo, and again ──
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
select hasnt_column('public', 'stores', 'placed', 'the rollback takes it all out');
select hasnt_function('public', 'ops_room', 'the room too');
select doesnt_match(pg_get_functiondef('public.refund_same_day_items(uuid, jsonb, text)'::regprocedure), 'shop_left|reason', 'and item refunds are as they were');
select is((select count(*)::int from private.shop_refunds), 3, 'with every refund still on the record');
\ir 0127_apply_body.sqlinc
\ir 0127_apply_body.sqlinc
select has_function('public', 'ops_room', 'it goes back on, twice is fine');
select * from finish();
rollback;
