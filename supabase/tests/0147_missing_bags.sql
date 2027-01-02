-- pgTAP for migration 0147. Local database only. Everyone here is made up.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.sw(k text) returns void language sql security definer as $$ update public.app_settings set value = value || '{"enabled": true}' where key = k $$;
create function public.ord(p int) returns uuid language sql immutable as $$ select ('b1470000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.bag(p int, n int) returns uuid language sql stable security definer as $$ select b.id from public.bags b where b.order_id = public.ord(p) and b.seq = n $$;
create function public.tags(p int) returns text language sql stable security definer as $$ select coalesce(string_agg(b.seq || ' ' || b.custody, ', ' order by b.seq), 'none') from public.bags b where b.order_id = public.ord(p) $$;
create function public.st(p int, k text) returns uuid language sql stable security definer as $$ select s.id from public.stops s where s.order_id = public.ord(p) and s.kind = k::public.stop_kind $$;
create function public.stage(p int) returns text language sql stable security definer as $$ select coalesce((select o.stage::text from public.orders o where o.id = public.ord(p)), 'gone') $$;
/* The one bag with that number that went missing from that order. */
create function public.miss(p int, n int) returns uuid language sql stable security definer as $$ select m.id from public.missing_bags m where m.order_id = public.ord(p) and m.seq = n order by (m.status = 'open') desc limit 1 $$;
create function public.told(w text) returns text[] language sql stable security definer as $$ select array_agg(distinct n.body order by n.body) from public.notifications n where n.user_id = public.t_user(1) and n.title = w $$;
create function public.at_plant(p int, c text) returns void language plpgsql security definer as $$ declare s text; begin perform public.t_server(); foreach s in array array['picked_up', 'at_washhq', 'counted', 'washing', 'ready'] loop update public.bags set custody = s::public.bag_custody where order_id = public.ord(p) and public.bag_custody_rank(custody) < public.bag_custody_rank(s::public.bag_custody); exit when s = c; end loop; end $$;
update public.profiles set is_washhq = true, is_driver = false where id = public.t_user(7);
select public.sw('bag_checks'); select public.sw('plant_station');

select public.t_server();
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) select public.ord(n), public.t_user(1), public.t_address(), 'scheduled', case when n = 3 then 1 else 3 end, o.at from generate_series(1, 7) n, (select (min(d::date) + time '10:00') at time zone 'America/Los_Angeles' as at from generate_series(current_date + 1, current_date + 8, interval '1 day') d where extract(dow from d) = (select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660')) o;
update public.stops set assigned_driver_id = public.t_user(4), accepted_at = now(), service_date = (now() at time zone 'America/Los_Angeles')::date, seq = right(order_id::text, 1)::int * 2 + (kind = 'laundry_return')::int + 100 where order_id in (select public.ord(n) from generate_series(1, 7) n);

-- ── Three picked up, two at WashHQ ──
select public.t_as(4); set local role authenticated;
insert into public.stop_scans (stop_id, tag_id) select public.st(1, 'laundry_pickup'), b.tag_id from public.bags b where b.order_id = public.ord(1);
update public.stops set status = 'completed' where id = public.st(1, 'laundry_pickup');
select throws_ok($$ select public.report_missing_bag(public.bag(1, 2)) $$, '42501', null, 'a driver can''t say so');
select throws_ok($$ select public.missing_bags_list() $$, '42501', null, 'or read the list');
reset role; select public.t_as(7); set local role authenticated;
update public.bags set custody = 'at_washhq' where id in (public.bag(1, 1), public.bag(1, 3));
select is(public.stage(1), 'picked_up', 'until someone says so, the order waits');
select is(public.report_missing_bag(public.bag(1, 2), 'Not in the car') ->> 'held', 'false', 'WashHQ says bag 2 is missing');
select is(public.tags(1) || ' / ' || public.stage(1), '1 at_washhq, 3 at_washhq / at_washhq', 'and the other two go on');
select is(jsonb_array_length(public.missing_bags_list()), 1, 'it''s on the list');
select is(public.missing_bags_list() -> 0 ->> 'phone', null, 'with no phone number for WashHQ');
reset role;
select is(public.told('We''re looking for one of your bags'), array['We have 2 of your 3 bags. Those are going ahead while we look for the other. You only pay for the bags we count.'], 'the customer hears, in plain words');
select is((select details from public.ops_alerts where kind = 'missing_bag'), 'WashHQ can''t find bag 2 of 3 on laundry order #0001, tag ' || (select tag_id from public.missing_bags) || '. The rest are going ahead. Not in the car', 'Ops has it in Reports');
select public.t_server(); select public.refresh_ops_alerts(now());
select is((select status from public.ops_alerts where kind = 'missing_bag'), 'open', 'and the regular scan doesn''t close it');
select is((select count(*) from public.stop_scans where stop_id = public.st(1, 'laundry_pickup')), 3::bigint, 'the driver''s three scans are kept');
select public.t_as(1); set local role authenticated;
select is(public.order_missing_bags(public.ord(1)) -> 0 ->> 'status', 'open', 'it shows on their order');
select is(public.order_missing_bags(public.ord(1)) -> 0 ? 'note', false, 'without what staff wrote');
reset role; select public.t_as(2); set local role authenticated;
select is(public.order_missing_bags(public.ord(1)), '[]'::jsonb, 'nobody else sees it');
select throws_ok($$ select * from public.missing_bags $$, '42501', null, 'and nobody reads the table');

-- ── The two go all the way home, with the loading check on ──
reset role; select public.t_server(); update public.orders set bag_count = 2, counted_at = now() where id = public.ord(1); select public.at_plant(1, 'ready');
select is((select bags from public.return_handoffs where order_id = public.ord(1)), 2, 'dispatch hears two bags are ready');
select public.t_as(4); set local role authenticated;
select public.load_bag(b.tag_id) from public.bags b where b.order_id = public.ord(1);
select lives_ok($$ update public.stops set status = 'enroute' where id = public.st(1, 'laundry_return') $$, 'two in the car is all of them');
insert into public.stop_scans (stop_id, tag_id) select public.st(1, 'laundry_return'), b.tag_id from public.bags b where b.order_id = public.ord(1);
select lives_ok($$ update public.stops set status = 'completed' where id = public.st(1, 'laundry_return') $$, 'and two at the door finishes it');
reset role; select is(public.stage(1), 'delivered', 'delivered, with one still to find');

-- ── Found after the others are home ──
select public.t_as(7);
select is(public.scan_missing_bag(lower((select tag_id from public.missing_bags where id = public.miss(1, 2)))), '{"late": true, "status": "found"}'::jsonb, 'scanning it is finding it');
select is(public.scan_missing_bag('RPL-NOTATAG0-B1'), null, 'any other tag isn''t');
select is(public.stage(1), 'delivered', 'a finished order stays finished');
select is(jsonb_array_length(public.missing_bags_list()), 1, 'it stays on the list until they have it');
select lives_ok($$ select public.missing_bag_returned(public.miss(1, 2)) $$, 'they have it');
select is(public.missing_bags_list(), '[]'::jsonb, 'and it''s off the list');
select is(public.told('We found your bag'), array['We''ll wash it and call you about bringing it back. There''s no extra charge.'], 'the customer hears that too');
select is((select status from public.ops_alerts where kind = 'missing_bag'), 'resolved', 'Reports is clear');

-- ── Found before the count ──
select public.at_plant(2, 'picked_up'); delete from public.notifications; select public.t_as(7); set local role authenticated;
update public.bags set custody = 'at_washhq' where id in (public.bag(2, 2), public.bag(2, 3));
select public.report_missing_bag(public.bag(2, 1));
select is(public.close_missing_bag(public.miss(2, 1), true), '{"late": false, "status": "found"}'::jsonb, 'found in time');
select is(public.tags(2), '1 at_washhq, 2 at_washhq, 3 at_washhq', 'it''s back on the order, with its own number');
reset role;
select is((select b.tag_id from public.bags b where b.id = public.bag(2, 1)), (select tag_id from public.missing_bags where id = public.miss(2, 1)), 'and its own tag');
select is((select count(*) from public.bag_events where bag_id = public.bag(2, 1)), 2::bigint, 'and its history');
select is(public.told('We found your bag'), array['It''s back with the rest of your order.'], 'the customer hears');

-- ── Lost after they paid for three, and then it turns up in the wash ──
select public.t_server(); update public.orders set paid = true, payment_status = 'paid', amount_cents = 1800, counted_at = now() where id = public.ord(2); select public.at_plant(2, 'washing'); delete from public.notifications;
select public.t_as(7); set local role authenticated;
select public.report_missing_bag(public.bag(2, 2));
select is(public.missing_bags_list() -> 0 ->> 'paid_bags', '3', 'staff see they paid for three');
select public.close_missing_bag(public.miss(2, 2), false);
select throws_ok($$ select public.missing_bag_returned(public.miss(2, 2)) $$, 'P0001', null, 'a lost one can''t be handed back');
select is(public.told('We couldn''t find your bag'), array['We''re sorry. We''ll call you to make it right. You can reach us from Help any time.'], 'lost, and the customer hears');
select public.close_missing_bag(public.miss(2, 2), true);
select is(public.tags(2), '1 washing, 2 counted, 3 washing', 'it turns up, ready to wash with no new count');
select throws_ok($$ select public.close_missing_bag(public.miss(2, 2), false) $$, 'P0001', null, 'a found bag can''t be lost by mistake');
select is(public.told('We found your bag'), array['It''s back with the rest of your order. There''s no extra charge.'], 'and it''s free');

-- ── The rest are packed for today ──
reset role; select public.at_plant(4, 'ready'); select public.t_as(7); set local role authenticated;
select public.report_missing_bag(public.bag(4, 3));
reset role; select is((select bags from public.return_handoffs where order_id = public.ord(4)), 2, 'the handoff counts two');
select public.t_as(7); set local role authenticated;
select is(public.close_missing_bag(public.miss(4, 3), true) ->> 'late', 'true', 'found while the others wait to go: they don''t wait for it');
select is(public.tags(4), '1 ready, 2 ready', 'so the two still go today');

-- ── The only bag ──
reset role; select public.at_plant(3, 'picked_up'); delete from public.notifications; select public.t_as(7); set local role authenticated;
select is(public.report_missing_bag(public.bag(3, 1)) ->> 'held', 'true', 'nothing else to go on with');
select is(public.report_missing_bag(public.bag(3, 1)) ->> 'id', public.miss(3, 1)::text, 'saying it twice is one report');
select is(public.tags(3), '1 picked_up', 'so it stays, and the order waits');
select is(public.told('We''re looking for one of your bags'), array['We picked up your bag and can''t find it right now. We''re looking, and we''ll tell you as soon as we know. You haven''t been charged.'], 'the customer hears');
update public.bags set custody = 'at_washhq' where id = public.bag(3, 1);
select is(public.missing_bags_list() @> jsonb_build_array(jsonb_build_object('order_id', public.ord(3))), false, 'scanning it in closes it');
select is(public.told('We found your bag'), array['It''s at WashHQ, and your order is moving again.'], 'and says so');
select public.report_missing_bag(public.bag(3, 1)); select public.close_missing_bag(public.miss(3, 1), false);
select is(public.stage(3), 'gone', 'lost for good, with nothing charged: the order is canceled');
reset role; select is((select count(*) from public.missing_bags where order_id is null and status = 'lost'), 1::bigint, 'and we still know what happened');

-- ── Every bag ──
select public.at_plant(5, 'picked_up'); select public.t_as(7); set local role authenticated;
select public.report_missing_bag(public.bag(5, 1)); select public.report_missing_bag(public.bag(5, 2)); select public.report_missing_bag(public.bag(5, 3));
select is(public.tags(5), '3 picked_up', 'the last of three waits');
select public.close_missing_bag(public.miss(5, 3), false);
select is(public.stage(5), 'picked_up', 'one lost, two still to find');
select public.close_missing_bag(public.miss(5, 1), true);
select is(public.tags(5), '1 at_washhq', 'one found: the order goes on with it');

-- ── Counting one more than expected, with a number missing in the middle ──
reset role; select public.at_plant(6, 'at_washhq'); select public.t_as(7); set local role authenticated;
select public.report_missing_bag(public.bag(6, 2));
select lives_ok($$ select public.ensure_bag_count(public.ord(6), 3) $$, 'a third one on the bench gets a tag');
select is(public.tags(6), '1 at_washhq, 3 at_washhq, 4 at_washhq', 'with a new number');

-- ── What can't be missing ──
select throws_ok($$ select public.report_missing_bag(public.bag(7, 1)) $$, 'P0001', 'The driver hasn''t picked that bag up yet.', 'one the driver never had');
select throws_ok($$ select public.report_missing_bag(gen_random_uuid()) $$, 'P0001', null, 'one that isn''t there');

-- ── Undo, and again ──
reset role; select public.t_server();
\ir 0148_rollback_body.sqlinc
\ir 0147_rollback_body.sqlinc
select is(public.tags(6), '1 at_washhq, 2 at_washhq, 3 at_washhq, 4 at_washhq', 'the rollback puts a missing bag back');
select hasnt_table('public', 'missing_bags', 'and takes the list out');
\ir 0147_apply_body.sqlinc
\ir 0147_apply_body.sqlinc
select has_table('public', 'missing_bags', 'applying it twice is fine');
select * from finish();
rollback;
