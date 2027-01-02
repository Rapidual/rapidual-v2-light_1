-- pgTAP for migration 0144. Local database only. Everyone here is made up.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.sw(k text) returns void language sql security definer as $$ update public.app_settings set value = value || '{"enabled": true}' where key = k $$;
create function public.ord(p int) returns uuid language sql immutable as $$ select ('b1440000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.tag(p int, n int) returns text language sql stable security definer as $$ select b.tag_id from public.bags b where b.order_id = public.ord(p) and b.seq = n $$;
create function public.st(p int, k text) returns uuid language sql stable security definer as $$ select s.id from public.stops s where s.order_id = public.ord(p) and s.kind = k::public.stop_kind $$;
create function public.stage(p int) returns text language sql stable security definer as $$ select o.stage::text from public.orders o where o.id = public.ord(p) $$;
create function public.tags(p int) returns bigint language sql stable security definer as $$ select count(*) from public.bags b where b.order_id = public.ord(p) $$;
select public.sw('bag_checks'); select public.sw('order_updates');

-- Three people booked three bags each, on the next day a driver goes to 92660.
select public.t_server();
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) select public.ord(n), public.t_user(1), public.t_address(), 'scheduled', 3, o.at from generate_series(1, 3) n, (select (min(d::date) + time '10:00') at time zone 'America/Los_Angeles' as at from generate_series(current_date + 1, current_date + 8, interval '1 day') d where extract(dow from d) = (select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660')) o;
update public.stops set assigned_driver_id = public.t_user(4), accepted_at = now(), service_date = (now() at time zone 'America/Los_Angeles')::date, seq = right(order_id::text, 1)::int * 2 + (kind = 'laundry_return')::int + 100 where order_id in (public.ord(1), public.ord(2), public.ord(3));
select is(public.tags(1), 3::bigint, 'three bags, three tags');

-- ── One left two ──
select public.t_as(4); set local role authenticated;
insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_pickup'), public.tag(1, 1)), (public.st(1, 'laundry_pickup'), public.tag(1, 2));
select throws_ok($$ update public.stops set status = 'completed' where id = public.st(1, 'laundry_pickup') $$, 'P0001', null, 'two of three isn''t finished by itself');
select lives_ok($$ update public.stops set status = 'exception', exception = 'wrong_bag_count', exception_note = 'Scanned 2 of 3' where id = public.st(1, 'laundry_pickup') $$, 'the driver says there are only two');
reset role;
select is(public.tags(1) || ' ' || public.stage(1), '2 picked_up', 'the third tag is gone, and the customer sees it''s picked up');
select public.t_server();
do $$ declare c text; begin foreach c in array array['at_washhq', 'counted', 'washing', 'ready'] loop update public.bags set custody = c::public.bag_custody where order_id = public.ord(1); end loop; end $$;
select public.t_as(4); set local role authenticated;
select public.load_bag(public.tag(1, 1)), public.load_bag(public.tag(1, 2));
select lives_ok($$ update public.stops set status = 'enroute' where id = public.st(1, 'laundry_return') $$, 'two in the car is all of them');
insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_return'), public.tag(1, 1)), (public.st(1, 'laundry_return'), public.tag(1, 2));
select lives_ok($$ update public.stops set status = 'completed' where id = public.st(1, 'laundry_return') $$, 'and two at the door finishes it');
reset role;
select is(public.stage(1), 'delivered', 'delivered');
select is((select count(*) from public.notifications where dedupe_key like 'no-bags-%'), 0::bigint, 'nobody is told there were no bags');

-- ── There was a third one after all ──
select public.t_as(4); set local role authenticated;
insert into public.stop_scans (stop_id, tag_id) values (public.st(2, 'laundry_pickup'), public.tag(2, 1));
update public.stops set status = 'exception', exception = 'wrong_bag_count' where id = public.st(2, 'laundry_pickup');
reset role; select public.t_server();
update public.bags set custody = 'at_washhq' where order_id = public.ord(2);
select public.ensure_bag_count(public.ord(2), 3);
select is(public.tags(2) || ' ' || public.stage(2), '3 at_washhq', 'counting three gives the others new tags, already at WashHQ');

-- ── Nothing at the door ──
select public.t_as(4); set local role authenticated;
update public.stops set status = 'exception', exception = 'no_show' where id = public.st(3, 'laundry_pickup');
reset role;
select is(public.tags(3) || ' ' || public.stage(3), '3 scheduled', 'nothing was picked up, so nothing changes');
select is((select title || ' ' || (user_id = public.t_user(1)) || ' ' || url from public.notifications where dedupe_key = 'no-bags-' || public.st(3, 'laundry_pickup')), 'We came for your laundry true /orders/' || public.ord(3), 'and the customer is told');

-- ── Someone stuck from before, then undo, and again ──
\ir 0144_rollback_body.sqlinc
select hasnt_function('private', 'pickup_fell_short', 'the rollback takes it out');
select public.t_server(); set local session_replication_role = replica;
update public.stops set status = 'exception', exception = 'wrong_bag_count' where id = public.st(3, 'laundry_pickup');
update public.bags set custody = 'picked_up' where order_id = public.ord(3) and seq = 1;
set local session_replication_role = origin;
\ir 0144_apply_body.sqlinc
\ir 0144_apply_body.sqlinc
select is(public.tags(3), 1::bigint, 'an order already stuck is freed');
select * from finish();
rollback;
