-- pgTAP for migration 0140: tips from a tracking link. Local database only.
begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.od(p int) returns uuid language sql immutable as $$ select ('d1400000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.h(p int) returns text language sql immutable as $$ select lpad(to_hex(p), 64, '0') $$;
create function public.tap(p int) returns uuid language sql immutable as $$ select ('ca140000-0000-4000-8000-0000000000' || lpad(p::text, 2, '0'))::uuid $$;
create function public.pay(p_link int, p_tap int, p_cents int default 400, p_ip text default 'ip') returns text language sql as $$ select public.reserve_tracking_tip(public.h(p_link), p_ip, public.tap(p_tap), p_cents, 'ctoken_local123456') ->> 'code' $$;
create function public.row_of(p_tap int) returns private.tracking_tips language sql as $$ select t from private.tracking_tips t where attempt = public.tap(p_tap) $$;
create function public.said(p_tap int, p_status text, p_cents int default 400) returns text language sql as $$ select public.settle_tracking_tip((public.row_of(p_tap)).id, 'pi_140_' || p_tap, p_status, p_cents) ->> 'code' $$;

-- Laundry 1 to 5 is home, brought by driver 2. A store order, 6, too. 7 is still in the wash.
set local session_replication_role = replica;
insert into public.orders (id, user_id, address_id, stage, bag_count, per_bag_price, scheduled_for, paid, payment_status, amount_cents, counted_at, stripe_payment_method_id) select public.od(n), public.t_user(1), public.t_address(), case n when 7 then 'washing' else 'delivered' end::public.order_stage, 2, 7, now() - interval '3 days', true, 'charged', 1300, now() - interval '2 days', 'pm_140' from generate_series(1, 7) n where n <> 6;
insert into public.shop_orders (id, user_id, client_request_id, kind, state, delivery, delivered_at, placed_at, confirm_by, zip, line1, items_cents, delivery_cents, tax_bps, tax_cents, buffer_cents, deliver_on, handoff, final_items_cents, final_tax_cents) values (public.od(6), public.t_user(1), gen_random_uuid(), 'same_day', 'confirmed', 'delivered', now(), now(), now(), '92660', '1 Test St', 1000, 599, 775, 78, 500, (now() at time zone 'America/Los_Angeles')::date, 'door', 1000, 78);
insert into public.stops (id, service_date, seq, kind, status, assigned_driver_id, order_id, address_line, completed_at, customer_name) select ('e1400000-0000-4000-8000-00000000000' || n)::uuid, (now() at time zone 'America/Los_Angeles')::date - 2, n, 'laundry_return', case n when 7 then 'pending' else 'completed' end::public.stop_status, public.t_user(2), public.od(n), '1 Test St', case when n < 7 then now() - interval '3 days' end, 'Mara Later' from generate_series(1, 7) n where n <> 6;
insert into public.stops (service_date, seq, kind, status, assigned_driver_id, shop_order_id, address_line, completed_at) values ((now() at time zone 'America/Los_Angeles')::date, 1, 'retail_dropoff', 'completed', public.t_user(2), public.od(6), '1 Test St', now());
set local session_replication_role = origin;
select public.t_server();
select public.issue_order_tracking_token(public.h(n), public.od(n), case n when 6 then 'shop' else 'laundry' end, now() + interval '5 days') from generate_series(1, 7) n;
select public.issue_order_tracking_token(public.h(11), public.od(1), 'laundry', now() + interval '5 days');
create function public.shows(p int) returns text language sql as $$ select public.tracking_tip_state((select id from public.order_tracking_tokens where token_hash = public.h(p))) ->> 'state' $$;

-- ── Off until it's on ──
select is(public.shows(1) || ' ' || public.pay(1, 1), 'off closed', 'nothing while links are off');
update public.app_settings set value = value || '{"enabled": true, "tips": false}' where key = 'public_tracking_links';
select is(public.shows(1) || ' ' || public.pay(1, 1), 'off closed', 'or while only tips are off');
update public.app_settings set value = value - 'tips' where key = 'public_tracking_links';
select is(public.shows(1), 'open', 'on with the links, unless it says otherwise');

-- ── Only the server ──
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.reserve_tracking_tip(public.h(1), 'ip', gen_random_uuid(), 400, 'ctoken_local123456') $$, '42501', null, 'a customer can''t reserve one');
select throws_ok($$ select public.settle_tracking_tip(null, 'pi_x_x', 'succeeded', 400) $$, '42501', null, 'or say one was paid');
select throws_ok($$ select * from private.tracking_tips $$, '42501', null, 'or read them');
select throws_ok($$ select public.tracking_tip_refunded('pi_x_x', 1) $$, '42501', null, 'or say one went back');
reset role; set local role anon;
select throws_ok($$ select public.tracking_tip_state(gen_random_uuid()) $$, '42501', null, 'neither can a visitor');
select throws_ok($$ select * from public.my_link_tips('2026-01-01', '2028-01-01') $$, '42501', null, 'who has no pay to look at');
reset role; select public.t_server();

-- ── What it won't take ──
select is(string_agg(public.pay(1, 1, c), ' '), 'amount amount amount amount', '$1 to $100, and nothing else') from unnest(array[0, 99, 10001, -400]) c;
select is(public.reserve_tracking_tip(public.h(1), 'ip', public.tap(1), 400, 'pm_card_visa') ->> 'code', 'invalid', 'only a card typed into Stripe''s own form');
select is(public.pay(7, 1), 'closed', 'not before it''s delivered');
select is(public.pay(99, 1), 'invalid', 'not on a link we never made');
select public.issue_order_tracking_token(public.h(12), public.od(1), 'laundry', now() - interval '1 second'); select public.issue_order_tracking_token(public.h(13), public.od(1), 'laundry', now() + interval '1 day'); select public.revoke_order_tracking_token(public.h(13));
select is(public.pay(12, 1) || ' ' || public.pay(13, 1), 'expired invalid', 'or one that''s over');
select is((select count(*)::int from private.tracking_tips), 0, 'and none of that left a row');

-- ── One tip ──
select is(public.pay(1, 1), 'create', 'a place is saved');
select is((public.row_of(1)).driver_id, public.t_user(2), 'for the driver who brought it, which nobody told us');
select is(public.pay(1, 1), 'resume', 'the same tap is the same tip');
select is(public.pay(1, 1, 500), 'invalid', 'and can''t change its amount');
select is(public.pay(1, 2) || ' ' || public.pay(11, 3), 'busy busy', 'another tap waits, and so does another link to the same delivery');
select is(public.shows(1) || ' ' || public.shows(11), 'busy busy', 'and both pages say so');
select is((select count(*)::int from private.driver_ledger), 0, 'nobody''s paid yet');
select throws_ok($$ select public.said(1, 'succeeded', 300) $$, '22023', null, 'Stripe''s amount has to be ours');
select is(public.said(1, 'requires_action') || ' ' || public.said(1, 'succeeded') || ' ' || public.said(1, 'succeeded') || ' ' || public.said(1, 'requires_payment_method'), 'action paid paid paid', 'paid once, however often we hear it, and a late no can''t undo it');
select throws_ok($$ select public.settle_tracking_tip((public.row_of(1)).id, 'pi_someone_else', 'succeeded', 400) $$, '22023', null, 'or another payment');
select results_eq($$ select driver_id, kind, amount_cents from private.driver_ledger where source like 'linktip:%' $$, $$ values (public.t_user(2), 'tip', 400) $$, 'all of it is the driver''s, once');
select is(public.pay(1, 4) || ' ' || public.pay(11, 5), 'paid paid', 'then the delivery has its tip');
select is(public.tracking_tip_state((select id from public.order_tracking_tokens where token_hash = public.h(11))), '{"state": "paid"}', 'another link hears that much, and not how much');
select ok(public.tracking_tip_state((select id from public.order_tracking_tokens where token_hash = public.h(1))) @> '{"state": "paid", "amount_cents": 400}', 'the one that paid keeps its receipt');
update public.app_settings set value = value || '{"tips": false}' where key = 'public_tracking_links';
select is(public.shows(1) || ' ' || public.shows(2), 'paid off', 'even with tips turned off since');
update public.app_settings set value = value - 'tips' where key = 'public_tracking_links';

-- ── With the app's own tip ──
select is(public.reserve_order_tip(public.od(1), public.t_user(1), 500) ->> 'code', 'already_tipped', 'the app won''t charge a second');
select is(public.pay(2, 6), 'create', 'one being paid on a link');
select is(public.reserve_order_tip(public.od(2), public.t_user(1), 500) ->> 'code', 'amount_reserved', 'holds the app off');
select is(public.said(6, 'canceled'), 'failed', 'until it''s given up');
select is(public.reserve_order_tip(public.od(2), public.t_user(1), 500) ->> 'code', 'create', 'then the app can');
select is(public.pay(2, 7), 'busy', 'and the link waits for it');
select public.attach_tip_intent(public.od(2), public.t_user(1), 'pi_app_2', 500); select public.record_succeeded_tip(public.od(2), public.t_user(1), 'pi_app_2', 500);
select is(public.pay(2, 8) || ' ' || public.shows(2), 'paid paid', 'once it''s paid, it''s paid');
select is(public.said(6, 'succeeded'), 'refund', 'a payment we gave up on, that went through after the app''s, goes back');
select is((public.row_of(6)).status || ' ' || (select count(*) from private.driver_ledger where source like 'linktip:%'), 'duplicate 1', 'and pays nobody');
select is(public.tracking_tip_refunded('pi_140_6', 400), true, 'gone back');
select is(public.said(6, 'succeeded'), 'refunded', 'once');

-- ── One left hanging ──
select is(public.pay(3, 9), 'create', 'somebody starts');
select is(public.said(9, 'requires_action'), 'action', 'and closes the page at the bank''s check');
update private.tracking_tips set updated_at = now() - interval '3 minutes' where attempt = public.tap(9);
select is(public.pay(3, 10), 'look', 'the next one asks Stripe about it first');
select is(public.said(9, 'canceled') || ' ' || public.pay(3, 10), 'failed create', 'then takes its place');
select is(public.said(9, 'succeeded') || ' ' || (public.row_of(10)).status, 'paid canceled', 'if the first went through after all, it wins');
select is(public.said(10, 'succeeded'), 'refund', 'and the second goes back');

-- ── Trying cards ──
select is((select string_agg(public.pay(4, n) || ' ' || public.said(n, 'requires_payment_method'), ' ' order by n) from generate_series(20, 24) n), 'create failed create failed create failed create failed create failed', 'five cards say no');
select is(public.pay(4, 25), 'limit', 'and that''s enough for today');
select is(public.pay(5, 26), 'create', 'another delivery is still fine'); select public.said(26, 'failed', null);
update private.tracking_tips set ip_hash = 'one-person' where status = 'failed'; select is((select count(*)::int from private.tracking_tips where ip_hash = 'one-person'), 6, 'six from one place'); 
insert into private.tracking_tips (order_id, order_kind, stop_id, driver_id, amount_cents, attempt, confirmation, ip_hash, status) select gen_random_uuid(), 'shop', gen_random_uuid(), public.t_user(2), 100, gen_random_uuid(), 'ctoken_local123456', 'one-person', 'failed' from generate_series(1, 2);
select is(public.pay(5, 27, 400, 'one-person') || ' ' || public.pay(5, 28, 400, 'someone-else'), 'limit create', 'eight, on any deliveries, stops them and nobody else');
update private.tracking_tips set created_at = now() - interval '8 days' where ip_hash = 'one-person'; select public.said(28, 'canceled'); select public.pay(5, 29);
select is((select count(*)::int from private.tracking_tips where ip_hash = 'one-person'), 0, 'after a week, we don''t know where they came from'); select public.said(29, 'canceled');

-- ── Where it's counted ──
select is(public.pay(6, 30, 700) || ' ' || public.said(30, 'succeeded', 700), 'create paid', 'a store order takes one too');
select is((select sum(cents)::int from private.money_in() where kind = 'tip' and intent_id like 'pi_140%'), 1500, 'money in: every paid tip, and none that went back');
select is((select sum(credit)::int from private.book_lines((now() at time zone 'America/Los_Angeles')::date, (now() at time zone 'America/Los_Angeles')::date) where account = 'Tips owed to drivers' and note = 'All of it is the driver''s'), 2000, 'the books owe drivers all of it, the app''s $5 too');
select is((select count(*)::int from private.book_lines((now() at time zone 'America/Los_Angeles')::date, (now() at time zone 'America/Los_Angeles')::date) where account = 'Needs a look' and event like '%140%'), 0, 'and they balance');
select is((select string_agg(code || ' ' || tip_cents, ', ' order by tip_cents) from private.order_profit((now() at time zone 'America/Los_Angeles')::date - 3, (now() at time zone 'America/Los_Angeles')::date) where order_id in (public.od(1), public.od(6))), private.shop_code(public.od(1)) || ' 400, ' || private.shop_code(public.od(6)) || ' 700', 'each order shows its own');
select is((select string_agg(state || ' ' || cents, ', ' order by intent_id) from private.our_payments() where what = 'tip' and intent_id in ('pi_140_1', 'pi_140_10', 'pi_140_6')), 'captured 400, failed 400', 'the money watch asks Stripe about paid ones, and any still owed back');
select public.t_as(2); set local role authenticated;
select is((select sum(charged_cents)::int from public.driver_attributed_tips('2026-01-01', '2030-01-01')), 2000, 'the driver sees every one');
select is((select sum((d ->> 'stops_completed')::int)::int from jsonb_array_elements(public.driver_earnings('2026-01-01', '2030-01-01') -> 'days') d), 6, 'and every stop they did, a week later too');
select ok(public.driver_earnings('2026-01-01', '2030-01-01')::text !~ 'Mara Later', 'but not whose it was, once it''s closed to them');
reset role; select public.t_as(1); set local role authenticated;
select is(public.driver_earnings('2026-01-01', '2030-01-01') -> 'days', '[]', 'a customer has no pay to see');
select is((select count(*)::int from public.my_link_tips('2026-01-01', '2030-01-01')), 0, 'and nobody else does');
reset role; select public.t_server();
select is(public.tracking_tip_refunded('pi_140_30', 700), true, 'one we refund by hand');
select is((select sum(debit)::int from private.book_lines((now() at time zone 'America/Los_Angeles')::date, (now() at time zone 'America/Los_Angeles')::date) where account = 'Refunds: tips'), 700, 'is our cost');
select is((select sum(amount_cents)::int from private.driver_ledger where source like 'linktip:%'), 1500, 'and the driver keeps theirs');
select is(public.tracking_tip_refunded('pi_not_ours', null), false, 'somebody else''s refund isn''t ours to write');

-- ── Somebody deletes their account ──
set local session_replication_role = replica; delete from public.orders where id = public.od(7); delete from public.order_tracking_tokens where order_id = public.od(7); set local session_replication_role = origin;
select lives_ok($$ select public.anonymize_deleted_account(public.t_user(1)) $$, 'the account goes');
select is(public.pay(5, 31) || ' ' || (select count(*) from public.order_tracking_tokens), 'invalid 0', 'its links go, and can''t take a tip');
select is((select count(*)::int from private.tracking_tips t where status = 'paid' and not exists (select 1 from public.order_tracking_tokens k where k.id = t.token_id)), 3, 'what the driver was paid stays, with no way back to who it was');
select is((select count(*)::int from private.link_tip_for(public.od(1), 'laundry')), 0, 'and no new one can start');

-- ── Undo, and again ──
\set ON_ERROR_STOP off
savepoint undo;
select throws_ok(format('do $x$ begin %s end $x$', 'if exists (select 1 from private.tracking_tips where status in (''paid'', ''processing'', ''duplicate'')) then raise exception ''tracking_tips has paid tips in it. Export and empty it first.''; end if;'), 'P0001', null, 'it won''t undo over a record of money');
rollback to undo;
delete from private.tracking_tips; drop function public.said(int, text, int), public.row_of(int);
\ir 0140_rollback_body.sqlinc
select hasnt_table('private', 'tracking_tips', 'undone');
select ok(not exists (select 1 from pg_proc where prosrc ~ 'tracking_tips|my_link_tips' and pronamespace in ('public'::regnamespace, 'private'::regnamespace)), 'and nothing left mentions it');
\ir 0140_apply_body.sqlinc
\ir 0140_apply_body.sqlinc
select has_table('private', 'tracking_tips', 'and it applies twice');
select ok(to_regprocedure('private.swap_line(regprocedure, text, text)') is null, 'leaving no tools behind');
select * from finish();
rollback;
