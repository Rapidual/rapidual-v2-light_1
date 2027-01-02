-- pgTAP for migration 0130. Local database only, with made-up orders.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.sw(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'order_updates' $$;
create function public.d(p_like text) returns public.push_dispatches language sql stable security definer as $$ select * from public.push_dispatches where dedupe_key like p_like order by created_at desc limit 1 $$;
create function public.steps(p_kind text, p uuid) returns text language sql as $$ select string_agg((s ->> 'key') || ' ' || (s ->> 'state') || case when s ->> 'at' is not null then ' at' else '' end, ', ') from jsonb_array_elements(public.order_timeline(p_kind, p) -> 'steps') s $$;
create function public.step_at(p_kind text, p uuid, p_key text) returns timestamptz language sql as $$ select (s ->> 'at')::timestamptz from jsonb_array_elements(public.order_timeline(p_kind, p) -> 'steps') s where s ->> 'key' = p_key $$;
create function public.said(p_key text) returns uuid language sql as $$ select ('b1300000-0000-4000-8000-0000000000' || p_key)::uuid $$;

-- ── Off, nothing new is said ──
select is((select value ->> 'enabled' from public.app_settings where key = 'order_updates'), 'false', 'it ships off');
create function public.book(p_id uuid) returns void language sql as $$ insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) select p_id, public.t_user(1), public.t_address(), 'scheduled', 2, min(starts_at) from public.available_pickup_days(public.t_address(), 14) $$;
select public.t_as(1); set local role authenticated;
select public.book(public.said('01'));
select is(public.order_timeline('laundry', public.said('01')), '{"on": false}'::jsonb, 'and the timeline isn''t there');
select throws_ok($$ select public.update_log() $$, '42501', null, 'the log is for Ops');
select throws_ok($$ select public.resend_update('x') $$, '42501', null, 'and so is sending again');
reset role;
select is((select count(*)::int from public.push_dispatches where dedupe_key like 'booked-%'), 0, 'a booking says nothing new');
delete from public.orders;
select public.sw('{"enabled": true}');

-- ── Which step each message is ──
select is(private.after_quiet('2027-01-05 21:30 America/Los_Angeles'), '2027-01-06 07:00 America/Los_Angeles'::timestamptz, 'after 9 PM waits for 7 AM');
select is(private.after_quiet('2027-01-05 06:59 America/Los_Angeles'), '2027-01-05 07:00 America/Los_Angeles'::timestamptz, 'so does before 7');
select is(private.after_quiet('2027-01-05 12:00 America/Los_Angeles'), null, 'the day doesn''t');
select is((select string_agg(coalesce(private.milestone_of(e, k), 'none'), ' ' order by n) from (values (1, 'laundry.driver_on_way', 'a'), (2, 'laundry.at_washhq', 'a'), (3, 'shop.delivered', 'a'), (4, null, 'swap-1'), (5, null, 'shop-confirmed-1'), (6, null, 'clean-1'), (7, 'driver.offer', 'a'), (8, null, 'autopilot-1')) v(n, e, k)),
  'driver_en_route at_washhq delivered_with_photo substitution_needed store_purchased ready_for_return none none', 'every step has one name');

-- ── Laundry ──
select public.t_as(1); set local role authenticated;
select public.book(public.said('02'));
select is(public.steps('laundry', public.said('02')), 'booked now at, pickup_way next, picked_up next, at_washhq next, clean next, return_way next, delivered next', 'booked is where it is, with the real time');
select throws_ok($$ select public.order_timeline('laundry', gen_random_uuid()) $$, '42501', null, 'no such order');
select public.t_as(2);
select throws_ok($$ select public.order_timeline('laundry', public.said('02')) $$, '42501', 'That order isn''t yours', 'or somebody else''s');
reset role;
select is((select milestone || ' ' || order_id || ' ' || title from public.d('booked-%')), 'order_confirmed ' || public.said('02') || ' Your pickup is booked', 'they hear it''s booked');
select matches((public.d('booked-%')).body, '^\w+, \w+ \d+, .+\. We''ll tell you when your driver is on the way\.$', 'with the day and the time');
select public.t_server();
update public.push_dispatches set created_at = now() - interval '1 hour';
set local session_replication_role = replica;
insert into public.bag_events (bag_id, from_status, to_status, created_at) select id, 'tagged', 'picked_up', '2027-01-05 17:00Z' from public.bags where order_id = public.said('02');
insert into public.bag_events (bag_id, from_status, to_status, created_at) select id, 'picked_up', 'at_washhq', '2027-01-05 19:00Z' from public.bags where order_id = public.said('02');
update public.bags set custody = 'at_washhq' where order_id = public.said('02');
update public.orders set stage = 'washing' where id = public.said('02');
update public.bags set custody = 'ready' where id = (select id from public.bags where order_id = public.said('02') order by seq limit 1);
set local session_replication_role = origin;
select public.t_as(1); set local role authenticated;
select is(public.steps('laundry', public.said('02')), 'booked done at, pickup_way done, picked_up done at, at_washhq now at, clean next, return_way next, delivered next', 'one clean bag isn''t clean laundry, and a step nobody recorded has no time');
select is(public.step_at('laundry', public.said('02'), 'at_washhq'), '2027-01-05 19:00Z'::timestamptz, 'times are the scans''');
reset role; select public.t_server();
set local session_replication_role = replica;
update public.bags set custody = 'ready' where order_id = public.said('02') and custody <> 'ready';
insert into public.bag_events (bag_id, from_status, to_status, created_at) select id, 'washing', 'ready', '2027-01-06 01:00Z' from public.bags where order_id = public.said('02');
set local session_replication_role = origin;
insert into public.return_handoffs (order_id, bags) values (public.said('02'), 2) on conflict do nothing;
select is((select milestone || ' ' || title from public.d('clean-%')), 'ready_for_return Your laundry is clean', 'they hear when all of it is clean');
select public.t_as(1); set local role authenticated;
select matches(public.steps('laundry', public.said('02')), 'at_washhq done at, clean now at, return_way next', 'and the timeline moves');

-- ── What they turned off, and what they can't ──
insert into public.notification_choices (user_id, muted) values (auth.uid(), array['order.confirmed']);
select throws_ok($$ update public.notification_choices set muted = array['shop.swap'] where user_id = auth.uid() $$, '23514', null, 'a question can''t be turned off');
select public.book(public.said('03'));
reset role;
select is((select private.update_state(public.d('booked-%'))), 'muted', 'one they turned off never reaches the phone');
select is((select count(*)::int from public.notifications where dedupe_key = 'booked-' || public.said('03')), 1, 'and is still in the app');

-- ── A store order ──
select public.t_server();
insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values ('c1300000-0000-4000-8000-000000000001', 'target', 'Target Test', 'other', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.87, 'live', now());
insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, kind, state) values (public.said('10'), public.t_user(1), gen_random_uuid(), '92660', 2000, 599, 775, 155, 'same_day', 'placing');
set local session_replication_role = origin;
update public.shop_orders set state = 'placed', placed_at = '2027-01-05 17:00Z', confirm_by = now() + interval '2 hours' where id = public.said('10');
select is((select private.update_state(public.d('placed-%'))), 'muted', 'the same switch covers both kinds of order');
delete from public.notification_choices;
insert into public.push_tokens (token, user_id, platform) values ('ExponentPushToken[test-0130]', public.t_user(1), 'ios');
update public.shop_orders set ops_started_at = '2027-01-05 17:20Z' where id = public.said('10');
insert into public.shop_order_stores (order_id, store_id, store_name, state, commission_bps) values (public.said('10'), 'c1300000-0000-4000-8000-000000000001', 'Target', 'waiting', 0);
insert into public.shop_order_items (id, order_id, store_id, name, price_cents, qty, line_cents) values ('e1300000-0000-4000-8000-000000000001', public.said('10'), 'c1300000-0000-4000-8000-000000000001', 'Blue mug', 1000, 2, 2000);
insert into public.shop_swap_offers (id, order_id, item_id, name, price_cents, qty, answer_by) values ('f1300000-0000-4000-8000-000000000001', public.said('10'), 'e1300000-0000-4000-8000-000000000001', 'Green mug', 1000, 2, now() + interval '15 minutes');
select private.tell(public.t_user(1), 'Blue mug is out', 'Want Green mug instead?', '/shop/order/' || public.said('10'), 'swap-f1300000-0000-4000-8000-000000000001');
select is((select milestone || ' ' || order_id from public.d('swap-%')), 'substitution_needed ' || public.said('10'), 'a swap belongs to its order, not its own id');
select ok((select next_attempt_at <= now() from public.d('swap-%')), 'and goes now, at any hour');
select public.t_as(1); set local role authenticated;
select is(public.steps('store', public.said('10')) || ' ' || (public.order_timeline('store', public.said('10')) ->> 'asking'), 'placed done at, buying now at, bought next, on_way next, delivered next true', 'the timeline says there''s a question');
reset role; select public.t_server();
update public.shop_orders set state = 'canceled', closed_at = now() where id = public.said('10');
select public.t_as(1); set local role authenticated;
select is(public.order_timeline('store', public.said('10')) - 'on', '{"ended": true, "steps": []}'::jsonb, 'a canceled order has no steps left to wait for');
reset role; select public.t_server();
update public.shop_orders set state = 'placed' where id = public.said('10');

-- ── Ops ──
-- The first pickup's message went out an hour ago. In daytime it isn't waiting for morning, so say it got there.
update public.push_dispatches set delivered_at = created_at where dedupe_key like 'booked-%' and delivered_at is null;
update public.push_dispatches set dead_at = now(), attempt_count = 5, last_error = 'push was not accepted after 5 attempts' where dedupe_key like 'swap-%';
select public.t_as(3); set local role authenticated;
select is((public.update_log() #>> '{rows,0,key}') || ' ' || (public.update_log() #>> '{rows,0,state}') || ' ' || (public.update_log() #>> '{rows,0,can_resend}') || ' ' || jsonb_array_length(public.update_log() -> 'rows'), 'swap-f1300000-0000-4000-8000-000000000001 failed true 1', 'a swap that didn''t get there is first, and the rest isn''t noise');
select is(jsonb_array_length(public.update_log('all', '0002') -> 'rows'), 2, 'and any order''s messages can be found');
select throws_ok($$ select public.resend_update('booked-' || public.said('03')) $$, 'P0001', 'They turned these off. Call them if it can''t wait.', 'never past what they turned off');
select is(public.resend_update('swap-f1300000-0000-4000-8000-000000000001'), 'sending', 'one tap sends it again');
select throws_ok($$ select public.resend_update('swap-f1300000-0000-4000-8000-000000000001') $$, 'P0001', 'It''s going out now. Give it a minute.', 'not twice');
reset role; select public.t_server();
select is((select dead_at is null and dead_acknowledged_at is not null and attempt_count = 1 from public.d('swap-%')), true, 'back in the same line, with its tries');
select is((select count(*)::int from private.update_resends where by_id = public.t_user(3)), 1, 'and who did it');
update public.push_dispatches set dead_at = now() where dedupe_key like 'swap-%'; update public.shop_swap_offers set status = 'approved';
select public.t_as(3); set local role authenticated;
select throws_ok($$ select public.resend_update('swap-f1300000-0000-4000-8000-000000000001') $$, 'P0001', 'It isn''t true anymore, so we won''t send it.', 'a question they''ve answered isn''t asked again');
reset role; select public.t_server();
delete from public.push_tokens;
select is(private.update_state(public.d('swap-%')), 'no_phone', 'nothing to send it to is its own answer');
update public.notifications set read = true where dedupe_key like 'swap-%';
select is(private.update_state(public.d('swap-%')), 'seen', 'opened in the app counts');

-- ── Text and email ──
select is((select count(*)::int from public.notification_outbox), 0, 'nothing is queued while those are off');
update public.app_settings set value = '{"enabled": true}' where key = 'comms_engine';
update public.shop_swap_offers set status = 'asked';
delete from public.push_dispatches where dedupe_key like 'swap-%';
select private.tell(public.t_user(1), 'Blue mug is out', 'Want Green mug instead?', '/shop/order/' || public.said('10'), 'swap-f1300000-0000-4000-8000-000000000001');
select is((select string_agg(channel || ' ' || milestone || ' ' || (facts ->> 'substituteItem'), ', ' order by channel) from public.notification_outbox), 'email retail_item_substitution Green mug, sms retail_item_substitution Green mug', 'the same step, ready for text and email. Push stays where it is');
select private.tell(public.t_user(1), 'Again', 'Again', '/shop/order/' || public.said('10'), 'swap-f1300000-0000-4000-8000-000000000001');
select is((select count(*)::int from public.notification_outbox), 2, 'once');

-- ── Undo, and again ──
\ir 0147_rollback_body.sqlinc
\ir 0146_rollback_body.sqlinc
\ir 0137_rollback_body.sqlinc
\ir 0136_rollback_body.sqlinc
\ir 0135_rollback_body.sqlinc
\ir 0134_rollback_body.sqlinc
\ir 0133_rollback_body.sqlinc
\ir 0132_rollback_body.sqlinc
\ir 0131_rollback_body.sqlinc
\ir 0130_rollback_body.sqlinc
select hasnt_column('public', 'push_dispatches', 'milestone', 'the rollback takes it out');
select ok((select count(*) > 0 from public.push_dispatches), 'and keeps what was sent');
\ir 0130_apply_body.sqlinc
\ir 0130_apply_body.sqlinc
select has_function('public', 'update_log', 'it goes back on, twice is fine');
select is((public.d('swap-%')).milestone, 'substitution_needed', 'older messages get their step too');
select * from finish();
rollback;
