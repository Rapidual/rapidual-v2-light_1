-- pgTAP for migration 0139: what #195 to #199, #221, and #227 to #245 do together. Local database only.
begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.so(p int) returns uuid language sql immutable as $$ select ('d1390000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.it(p int) returns uuid language sql immutable as $$ select ('c1390000-0000-4000-8000-00000000000' || p)::uuid $$;
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values (public.it(9), 'target', 'Target', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live', now());
insert into public.chain_items (id, chain_id, sku, name, price_cents, product_url) values (public.it(1), 'target', '139', 'Thing', 1000, 'https://example.test/1');
-- 1 is being bought. Nobody has started 2. Both are past their time. 3 is done.
insert into public.shop_orders (id, user_id, client_request_id, kind, state, delivery, placed_at, confirm_by, zip, line1, items_cents, delivery_cents, tax_bps, tax_cents, buffer_cents, deliver_on, handoff, ops_started_at)
  select public.so(n), public.t_user(1), gen_random_uuid(), 'same_day', case n when 3 then 'confirmed' else 'placed' end, case n when 3 then 'delivered' end, now() - interval '2 hours', now() - interval '1 hour', '92660', '1 Test St', 1000, 599, 775, 78, 500, (now() at time zone 'America/Los_Angeles')::date, 'door', case n when 1 then now() - interval '90 minutes' end from generate_series(1, 3) n;
insert into public.shop_order_stores (order_id, store_id, store_name, commission_bps, state) select public.so(n), public.it(9), 'Target', 0, case n when 3 then 'confirmed' else 'waiting' end from generate_series(1, 3) n;
insert into public.shop_order_items (id, order_id, store_id, chain_item_id, name, price_cents, qty) select public.it(4 + n), public.so(n), public.it(9), public.it(1), 'Thing', 1000, 1 from generate_series(1, 3) n;

-- ── Late means nobody has started ──
update public.app_settings set value = value || '{"enabled": true}' where key = 'founder_ops';
select is((select string_agg(b ->> 'ref', ',') from jsonb_array_elements(private.founder_ops_kpis((now() at time zone 'America/Los_Angeles')::date) -> 'sla_breaches') b where b ->> 'reason' = 'confirm_overdue'), public.so(2)::text, 'only the one nobody is buying is late');

-- ── A store's own tools don't touch an order we buy ──
update public.app_settings set value = value || '{"enabled": true}' where key = 'retailer_ops';
select public.t_as(3); set local role authenticated;
select throws_ok(format('select public.retailer_oos_apply(%L, %L)', public.so(2), public.it(9)), '22023', 'We buy this one. It''s in Same-day orders.', 'not even for an admin');
reset role;
select is((select state from public.shop_orders where id = public.so(2)), 'placed', 'and it''s as it was');

-- ── One message, once ──
select public.t_as(1); set local role authenticated;
select throws_ok($$ select public.claim_txn_notice('txn:x:1:push', auth.uid()) $$, '42501', null, 'a customer can''t claim one');
select throws_ok($$ select public.txn_notice_held('order.confirmed', 'push', auth.uid()) $$, '42501', null, 'or ask');
reset role; select public.t_server();
select is(public.claim_txn_notice('txn:order.confirmed:1:push', public.t_user(1)), true, 'the first time, yes');
select is(public.claim_txn_notice('txn:order.confirmed:1:push', public.t_user(1)), false, 'the second, no');
select public.release_txn_notice('txn:order.confirmed:1:push');
select is(public.claim_txn_notice('txn:order.confirmed:1:push', public.t_user(1)), true, 'one that didn''t send can go again');
select is((select string_agg(e || '=' || coalesce(public.txn_notice_held(e, 'push', public.t_user(1)), 'send'), ', ' order by n) from unnest(array['order.confirmed', 'driver.en_route', 'laundry.checked_in', 'laundry.out_for_return', 'laundry.feedback_48h']) with ordinality x(e, n)),
  'order.confirmed=send, driver.en_route=the app already sends this, laundry.checked_in=the app already sends this, laundry.out_for_return=the app already sends this, laundry.feedback_48h=send', 'three of them the app sends itself');
select is(public.txn_notice_held('driver.en_route', 'email', public.t_user(1)), null, 'which is about pushes, not email');
insert into public.notification_choices (user_id, muted) values (public.t_user(1), array['order.confirmed']) on conflict (user_id) do update set muted = excluded.muted;
select is(public.txn_notice_held('order.confirmed', 'push', public.t_user(1)), 'they turned it off', 'a choice counts here too');
update public.app_settings set value = value || '{"enabled": true}' where key = 'order_updates';
select is(public.txn_notice_held('order.confirmed', 'push', public.t_user(1)), 'the app already sends this', 'with order updates on, the app says it');
update public.app_settings set value = value || '{"enabled": true}' where key = 'comms_engine';
select is(public.txn_notice_held('order.confirmed', 'email', public.t_user(1)), 'comms-dispatcher sends this', 'and with the other engine on, that one emails');
select is(public.txn_notice_held('report.escalated', 'email', null), null, 'our own alarm always goes');

-- ── A link goes when the person does ──
select public.issue_order_tracking_token(lpad(to_hex(n), 64, '0'), public.so(3), 'shop', now() + interval '1 day', 'full') from generate_series(1, 2) n;
insert into public.tracking_link_feedback (token_id, order_id, rating, comment) select id, order_id, 5, 'Left it by my blue door' from public.order_tracking_tokens limit 1;
insert into public.tracking_link_feedback (token_id, order_id, rating) select id, order_id, 5 from public.order_tracking_tokens where id not in (select token_id from public.tracking_link_feedback);
update public.shop_orders set state = 'canceled' where id in (public.so(1), public.so(2));
select is(public.account_deletion_block_reason(public.t_user(1)), null, 'nothing is in the way');
select lives_ok($$ select public.anonymize_deleted_account(public.t_user(1)) $$, 'the account goes');
select is((select count(*)::int from public.order_tracking_tokens) + (select count(*)::int from public.tracking_link_feedback), 0, 'and so do its links, and what was written on them');
delete from auth.users where id = public.t_user(1);
select is((select count(*)::int from private.txn_notices), 0, 'and the list of what we sent them');

-- ── Undo, and again ──
\ir 0139_rollback_body.sqlinc
select hasnt_table('private', 'txn_notices', 'undone');
select ok(pg_get_functiondef('public.answer_shop_order(uuid, uuid, jsonb)'::regprocedure) !~ 'same_day', 'as 0086 left it');
select ok(pg_get_functiondef('private.founder_ops_kpis(date)'::regprocedure) !~ 'ops_started_at', 'as 0102 left it');
\ir 0139_apply_body.sqlinc
\ir 0139_apply_body.sqlinc
select has_table('private', 'txn_notices', 'and it applies twice');
select * from finish();
rollback;
