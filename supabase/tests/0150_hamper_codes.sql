-- pgTAP for migration 0150. Local database only. Everyone and every code here is made up.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.sw(k text) returns void language sql security definer as $$ update public.app_settings set value = value || '{"enabled": true}' where key = k $$;
create function public.ord(p int) returns uuid language sql immutable as $$ select ('b1480000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.bag(p int, n int) returns uuid language sql stable security definer as $$ select b.id from public.bags b where b.order_id = public.ord(p) and b.seq = n $$;
create function public.hs(p int) returns text language sql stable security definer as $$ select string_agg(b.seq || ' ' || coalesce(b.hamper, '-') || ' ' || b.custody, ', ' order by b.seq) from public.bags b where b.order_id = public.ord(p) $$;
create function public.st(p int, k text) returns uuid language sql stable security definer as $$ select s.id from public.stops s where s.order_id = public.ord(p) and s.kind = k::public.stop_kind $$;
create function public.at_plant(p int, c text) returns void language plpgsql security definer as $$ declare s text; begin perform public.t_server(); foreach s in array array['picked_up', 'at_washhq', 'counted', 'washing', 'ready'] loop update public.bags set custody = s::public.bag_custody where order_id = public.ord(p) and public.bag_custody_rank(custody) < public.bag_custody_rank(s::public.bag_custody); exit when s = c; end loop; end $$;
update public.profiles set is_washhq = true, is_driver = false where id = public.t_user(7);
select public.sw('bag_checks');

-- ── Any way it's written ──
select is(public.hamper_code(w), 'RPD4K7Q9M', 'reads ' || w) from unnest(array['RPD 4K7Q 9M', 'rpd 4k7q 9m', 'RPD-4K7Q-9M', ' rpd4k7q9m ', 'RPD–4K7Q—9M', 'R P D 4 K 7 Q 9 M', 'https://rapidual.com/b/RPD-4K7Q-9M', 'https://rapidual.com/b?c=rpd4k7q9m&x=1', E'RPD 4K7Q 9M\n']) w;
select is(public.hamper_code(w), null, 'not a hamper: ' || coalesce(w, 'nothing')) from unnest(array['RPL-7KQ4WMXR-B1', 'RPD 4K7Q', 'RPD 4K7Q 9MX', '4K7Q 9M', 'SKU123', 'https://example.com', '', null]) w;

select public.t_server();
insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) select public.ord(n), public.t_user(1), public.t_address(), 'scheduled', 2, o.at from generate_series(1, 4) n, (select (min(d::date) + time '10:00') at time zone 'America/Los_Angeles' as at from generate_series(current_date + 1, current_date + 8, interval '1 day') d where extract(dow from d) = (select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660')) o;
update public.stops set assigned_driver_id = public.t_user(4), accepted_at = now(), service_date = (now() at time zone 'America/Los_Angeles')::date, seq = right(order_id::text, 1)::int * 2 + (kind = 'laundry_return')::int + 100 where order_id in (select public.ord(n) from generate_series(1, 4) n);

-- ── Pickup: each hamper becomes a bag ──
select public.t_as(4); set local role authenticated;
select lives_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_pickup'), 'rpd 4k7q 9m') $$, 'the driver scans a hamper');
select is(public.hs(1), '1 RPD4K7Q9M picked_up, 2 - tagged', 'and it''s bag 1');
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_pickup'), 'RPD-4K7Q-9M') $$, '23505', null, 'the same one again is the same bag');
select lives_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_pickup'), 'RPD 2BBB 22') $$, 'the next one');
select is(public.hs(1), '1 RPD4K7Q9M picked_up, 2 RPD2BBB22 picked_up', 'is bag 2');
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_pickup'), 'RPD 3CCC 33') $$, 'P0001', 'Every bag on this order is already scanned. If they left one more, take it, and WashHQ adds it at the count.', 'one more than they booked');
select lives_ok($$ update public.stops set status = 'completed' where id = public.st(1, 'laundry_pickup') $$, 'the pickup finishes');
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(2, 'laundry_pickup'), 'RPD 4K7Q 9M') $$, 'P0001', 'Bag RPD 4K7Q 9M is already in use on order #0001. Check the code, or call us.', 'a hamper in use can''t go on another order');
select lives_ok($$ insert into public.stop_scans (stop_id, tag_id) select public.st(2, 'laundry_pickup'), b.tag_id from public.bags b where b.id = public.bag(2, 1) $$, 'the old code on the customer''s phone still works');
select is(public.hs(2), '1 - picked_up, 2 - tagged', 'with no hamper');
update public.bags set hamper = 'RPD9ZZZ99' where id = public.bag(2, 1);
select is(public.hs(2), '1 - picked_up, 2 - tagged', 'a phone can''t write one in');

-- ── With the list of what we printed ──
select throws_ok($$ select public.add_hampers(array['RPD 4K7Q 9M']) $$, '42501', null, 'a driver can''t add codes');
reset role; select public.t_as(3); set local role authenticated;
select is(public.add_hampers(array['RPD 4K7Q 9M', 'rpd-2bbb-22', 'RPD 3CCC 33', 'RPD 3CCC 33', 'nope']), '{"added": 3, "total": 3, "not_codes": ["nope"]}'::jsonb, 'an admin adds them, any way they''re written');
select throws_ok($$ select * from public.hampers $$, '42501', null, 'nobody reads the list');
reset role; select public.t_as(4); set local role authenticated;
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(2, 'laundry_pickup'), 'RPD 9ZZZ 99') $$, 'P0001', 'We don''t know bag RPD 9ZZZ 99. Check the code under the square and type it again.', 'then a code we never printed is refused');
select lives_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(2, 'laundry_pickup'), 'RPD 3CCC 33') $$, 'and one we did is fine');

-- ── WashHQ ──
reset role; select public.t_as(4); set local role authenticated;
select throws_ok($$ select public.take_hamper(public.ord(2), 'RPD 3CCC 33') $$, '42501', null, 'a driver can''t do WashHQ''s part');
reset role; update public.hampers set retired_at = now() where code = 'RPD3CCC33'; insert into public.hampers (code) values ('RPD5EEE55'), ('RPD6FFF66'), ('RPD7GGG77'); select public.t_as(7); set local role authenticated;
select is(public.take_hamper(public.ord(2), 'rpd5eee55') - 'bag_id', '{"seq": 1, "added": false, "bags": 2}'::jsonb, 'the bag with no hamper gets this one, and it''s in');
select is(public.hs(2), '1 RPD5EEE55 at_washhq, 2 RPD3CCC33 picked_up', 'both bags have one now');
select is(public.take_hamper(public.ord(2), 'RPD 6FFF 66') - 'bag_id', '{"seq": 3, "added": true, "bags": 3}'::jsonb, 'one more than we knew about is added');
select throws_ok($$ select public.take_hamper(public.ord(2), 'RPD 6FFF 66') $$, 'P0001', null, 'once');
select throws_ok($$ select public.take_hamper(public.ord(3), 'RPD 7GGG 77') $$, 'P0001', 'The driver hasn''t picked this order up yet.', 'not before pickup');
select throws_ok($$ select public.take_hamper(public.ord(2), 'hello') $$, 'P0001', 'That isn''t a bag code. It looks like RPD 4K7Q 9M.', 'something that isn''t a code');
reset role; select public.at_plant(2, 'counted'); select public.t_as(7); set local role authenticated;
select throws_ok($$ select public.take_hamper(public.ord(2), 'RPD 7GGG 77') $$, 'P0001', 'This order is already counted. Set that bag aside and call us.', 'and not after the count');

-- ── Back home, by hamper, with the loading check on ──
reset role; select public.at_plant(1, 'ready'); select public.t_as(4); set local role authenticated;
select is(public.load_bag('rpd 4k7q 9m') ->> 'loaded', '1', 'a hamper goes in the car by its code');
select public.load_bag('RPD-2BBB-22');
select lives_ok($$ update public.stops set status = 'enroute' where id = public.st(1, 'laundry_return') $$, 'both are in');
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_return'), 'RPD 7GGG 77') $$, 'P0001', 'Bag RPD 7GGG 77 isn''t on this order. Check the code under the square.', 'a hamper that isn''t theirs');
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_return'), 'RPD 5EEE 55') $$, 'P0001', null, 'or is someone else''s');
insert into public.stop_scans (stop_id, tag_id) values (public.st(1, 'laundry_return'), 'RPD 4K7Q 9M'), (public.st(1, 'laundry_return'), 'RPD 2BBB 22');
select lives_ok($$ update public.stops set status = 'completed' where id = public.st(1, 'laundry_return') $$, 'delivered');

-- ── The same hamper, next time ──
select lives_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(3, 'laundry_pickup'), 'RPD 4K7Q 9M') $$, 'the hamper that went home comes back on a new order');
select is(public.hs(3), '1 RPD4K7Q9M picked_up, 2 - tagged', 'as its bag 1');
select is(public.hs(1), '1 RPD4K7Q9M delivered, 2 RPD2BBB22 delivered', 'and the old order remembers it');

-- ── A missing one ──
insert into public.stop_scans (stop_id, tag_id) values (public.st(3, 'laundry_pickup'), 'RPD 2BBB 22');
reset role; select public.t_as(7); set local role authenticated;
select public.report_missing_bag(public.bag(3, 1));
reset role; select public.t_as(4); set local role authenticated;
select throws_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(4, 'laundry_pickup'), 'RPD 4K7Q 9M') $$, 'P0001', 'We''ve been looking for bag RPD 4K7Q 9M. Bring it to WashHQ, and use another one here.', 'a driver who finds it is told');
reset role; select public.t_as(7); set local role authenticated;
select is(public.scan_missing_bag('rpd 4k7q 9m') ->> 'status', 'found', 'WashHQ scans the hamper, and it''s found');
select is(public.hs(3), '1 RPD4K7Q9M at_washhq, 2 RPD2BBB22 picked_up', 'back on its order, in its own hamper');
select public.report_missing_bag(public.bag(3, 1));
select public.close_missing_bag((select (x ->> 'id')::uuid from jsonb_array_elements(public.missing_bags_list()) x limit 1), false);
reset role; select public.t_as(4); set local role authenticated;
select lives_ok($$ insert into public.stop_scans (stop_id, tag_id) values (public.st(4, 'laundry_pickup'), 'RPD 4K7Q 9M') $$, 'given up as lost, the hamper can be used again');

-- ── Undo, and again ──
reset role; select public.t_server();
\ir 0150_rollback_body.sqlinc
select hasnt_column('public', 'bags', 'hamper', 'the rollback takes it out');
select public.t_as(4); set local role authenticated;
select lives_ok($$ insert into public.stop_scans (stop_id, tag_id) select public.st(4, 'laundry_pickup'), b.tag_id from public.bags b where b.id = public.bag(4, 2) $$, 'and the old codes still scan');
reset role; select public.t_server();
\ir 0150_apply_body.sqlinc
\ir 0150_apply_body.sqlinc
select has_column('public', 'bags', 'hamper', 'applying it twice is fine');
select * from finish();
rollback;
