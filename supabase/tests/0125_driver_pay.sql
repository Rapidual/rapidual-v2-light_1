-- pgTAP for migration 0125. Local database only, with made-up drivers and routes.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.tod() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
create function public.d(n int default 1) returns date language sql stable security definer as $$ select private.pay_period_start(public.tod()) - 14 + n $$;
create function public.t(n int, at time) returns timestamptz language sql stable as $$ select (public.d(n) + at) at time zone 'America/Los_Angeles' $$;
create function public.sw(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'driver_pay' $$;
create function public.owed(p_kind text) returns bigint language sql stable security definer as $$ select coalesce(sum(amount_cents), 0)::bigint from private.driver_ledger where driver_id = public.t_user(4) and kind = p_kind $$;

-- ── Off, and who can touch it ──
select is((select value ->> 'enabled' from public.app_settings where key = 'driver_pay'), 'false', 'it ships off');
select is((select count(*)::int from private.driver_pay_rules), 0, 'with no rates made up');
select public.t_as(4);
set local role authenticated;
select is(public.driver_pay(), false, 'a driver sees nothing new');
select throws_ok($$ select public.my_earnings(public.tod(), public.tod()) $$, '42501', 'This isn''t open yet.', 'or anything half done');
select throws_ok($$ select public.save_pay_rates(public.tod() + 1, '{}') $$, '42501', null, 'a driver doesn''t set the rates');
select throws_ok($$ select public.driver_pay_board() $$, '42501', null, 'or read everyone''s pay');
select throws_ok($$ select public.fix_driver_miles(public.t_user(4), public.tod(), 99, 'please') $$, '42501', null, 'or change the miles');
reset role;

-- ── Rates ──
select public.t_as(3);
set local role authenticated;
select throws_ok($$ select public.save_pay_rates(public.tod(), '{"laundry_stop_cents":400}') $$, '22023', 'Fill in every rate.', 'every rate has to be there');
select throws_like($$ select public.save_pay_rates(public.tod(), '{"laundry_stop_cents":40000,"store_stop_cents":400,"bundled_store_cents":300,"mile_cents":38}') $$, 'That''s more than we allow%', 'a typo doesn''t pay $400 a stop');
select throws_like($$ select public.save_pay_rates(public.tod(), '{"laundry_stop_cents":400,"store_stop_cents":400,"bundled_store_cents":300,"mile_cents":38,"min_wage_cents":1500}') $$, 'The minimum wage that day is $%', 'the floor can''t go under the law');
select lives_ok($$ select public.save_pay_rates(public.tod(), '{"laundry_stop_cents":400,"store_stop_cents":400,"bundled_store_cents":300,"mile_cents":38}') $$, 'the first rates can start today');
select throws_like($$ select public.save_pay_rates(public.tod(), '{"laundry_stop_cents":100,"store_stop_cents":400,"bundled_store_cents":300,"mile_cents":38}') $$, 'New rates start tomorrow%', 'after that, never under someone already driving');
select lives_ok($$ select public.save_pay_rates(public.tod() + 1, '{"laundry_stop_cents":500,"store_stop_cents":400,"bundled_store_cents":350,"mile_cents":38}') $$, 'and no release is needed');
select is((select (public.driver_pay_board() #>> '{rates,laundry_stop_cents}') || ' ' || (public.driver_pay_board() #>> '{next,laundry_stop_cents}')), '400 500', 'Ops sees today''s and the next');
reset role;
select is((select f.wage_cents || ' ' || f.mile_cents from private.floor_rates('2026-12-31') f), '1690 37', 'the state''s numbers for 2026');
select is((select f.wage_cents || ' ' || f.mile_cents from private.floor_rates('2027-01-01') f), '1740 38', 'and for 2027, on the day they change');
select is((select private.pay_period_start('2026-12-31') || ' ' || private.pay_period_start('2027-01-11') || ' ' || private.pay_period_start('2026-12-27')), '2026-12-28 2027-01-11 2026-12-14', 'fourteen days, from a Monday');
delete from private.driver_pay_rules;
insert into private.driver_pay_rules (effective_from, laundry_stop_cents, store_stop_cents, bundled_store_cents, mile_cents) values (public.d(0), 400, 400, 300, 38);

-- ── A day in the 14 that just ended ──
select public.t_server();
select public.t_scheduled('b1250000-0000-4000-8000-000000000001');
select public.t_scheduled('b1250000-0000-4000-8000-000000000002');
set local session_replication_role = replica;
delete from public.stops where order_id::text like 'b125%';
insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, laundry_order_id) values
  ('d1250000-0000-4000-8000-00000000000a', public.t_user(1), gen_random_uuid(), '92660', 2000, 399, 775, 155, 'b1250000-0000-4000-8000-000000000002'), ('d1250000-0000-4000-8000-00000000000b', public.t_user(1), gen_random_uuid(), '92660', 2000, 599, 775, 155, null);
insert into public.stops (id, service_date, seq, kind, status, assigned_driver_id, order_id, shop_order_id, address_line, lat, lng, accepted_at, completed_at) values
  ('e1250000-0000-4000-8000-000000000001', public.d(), 1, 'laundry_pickup', 'completed', public.t_user(4), 'b1250000-0000-4000-8000-000000000001', null, 'a', 33.62, -117.87, public.t(1, '9:00'), public.t(1, '10:00')),
  ('e1250000-0000-4000-8000-000000000002', public.d(), 2, 'laundry_return', 'completed', public.t_user(4), 'b1250000-0000-4000-8000-000000000002', null, 'b', 33.63, -117.87, public.t(1, '9:00'), public.t(1, '10:10')),
  ('e1250000-0000-4000-8000-000000000003', public.d(), 3, 'retail_store_pickup', 'completed', public.t_user(4), null, 'd1250000-0000-4000-8000-00000000000a', 'c', 33.62, -117.87, public.t(1, '9:00'), public.t(1, '9:40')),
  ('e1250000-0000-4000-8000-000000000004', public.d(), 4, 'retail_dropoff', 'completed', public.t_user(4), null, 'd1250000-0000-4000-8000-00000000000a', 'b', 33.63, -117.87, public.t(1, '9:00'), public.t(1, '10:10')),
  ('e1250000-0000-4000-8000-000000000005', public.d(), 5, 'retail_store_pickup', 'completed', public.t_user(4), null, 'd1250000-0000-4000-8000-00000000000b', 'd', 33.62, -117.87, public.t(1, '13:00'), public.t(1, '13:20')),
  ('e1250000-0000-4000-8000-000000000006', public.d(), 6, 'retail_dropoff', 'completed', public.t_user(4), null, 'd1250000-0000-4000-8000-00000000000b', 'e', 33.62, -117.87, public.t(1, '13:00'), public.t(1, '13:40')),
  -- Never finished, and never theirs to finish.
  ('e1250000-0000-4000-8000-000000000007', public.d(), 7, 'laundry_pickup', 'pending', public.t_user(4), 'b1250000-0000-4000-8000-000000000002', null, 'f', 33.62, -117.87, public.t(1, '9:00'), null);
insert into public.driver_shifts (driver_id, started_at, ended_at) values (public.t_user(4), public.t(1, '8:30'), public.t(1, '14:00'));
insert into public.bag_events (bag_id, to_status, created_at) select id, 'at_washhq', public.t(1, '10:30') from public.bags where order_id = 'b1250000-0000-4000-8000-000000000001';
insert into private.driver_miles values (public.t_user(4), public.t(1, '9:30'), 5), (public.t_user(4), public.t(1, '11:30'), 7), (public.t_user(4), public.t(1, '13:10'), 3);
insert into public.driver_locations (driver_id, spot, lat, lng, seen_at) values (public.t_user(5), extensions.st_setsrid(extensions.st_makepoint(-117.87, 33.62), 4326)::extensions.geography, 33.62, -117.87, now());
delete from public.driver_locations;
set local session_replication_role = origin;

select is((select minutes || ' ' || miles from private.engaged_days(public.t_user(4), public.d(), public.d())), '130 8.000', '9 to 10:30, when the bags were in, and 1 to 1:40. Stops held together count once, and so do only the miles in that time');
select private.post_earnings();
select is((select count(*)::int from private.driver_ledger), 0, 'nothing''s owed while it''s off');
select public.sw(jsonb_build_object('testers', jsonb_build_array(public.t_user(4))));
select private.post_earnings();
select is(public.owed('laundry'), 800::bigint, 'two laundry stops');
select is(public.owed('store'), 800::bigint, 'a store order on its own pays for both its stops');
select is(public.owed('bundle'), 300::bigint, 'one that rode along pays once');
select is(public.owed('miles'), 304::bigint, 'eight miles at 38 cents');
create temporary table want as select (round(1.2 * f.wage_cents * 130 / 60.0) + round(f.mile_cents * 8))::bigint as floor from private.floor_rates(public.d()) f;
grant select on want to authenticated;
select is(public.owed('top_up'), (select floor - 2204 from want), 'and the difference up to the guarantee');
select is((select engaged_minutes || ' ' || base_earnings_cents || ' ' || floor_cents || ' ' || top_up_cents from public.driver_prop22_periods where driver_id = public.t_user(4)), (select '130 2204 ' || floor || ' ' || floor - 2204 from want), 'the 14 days are on the record');
select private.post_earnings(); select private.post_earnings();
select is((select sum(amount_cents) from private.driver_ledger)::bigint, (select floor from want), 'running it again adds nothing');
select is((select max(earned_at) < private.pay_week_start() from private.driver_ledger), true, 'all of it in the next payday');

-- ── Tips are on top ──
insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at) values (public.t_user(4), 'tip', 5000, 'tip:test', public.t(1, '11:00'));
select private.post_earnings();
select is(public.owed('top_up'), (select floor - 2204 from want), 'a $50 tip doesn''t shrink the guarantee by a cent');
select public.t_as(4);
set local role authenticated;
select is((select (public.my_earnings(public.d(), public.d()) #>> '{days,0,tip_cents}') || ' ' || (public.my_earnings(public.d(), public.d()) #>> '{days,0,online_minutes}')), '5000 330', 'the driver sees all of it, and their time online');
select is(public.my_earnings(public.d(), public.d()) #>> '{period,closed}', 'true', 'and that the 14 days are done');
select is(public.my_earnings(public.d(), public.d()) #>> '{period,top_up_cents}', (select (floor - 2204)::text from want), 'with what was added');
reset role;

-- ── A phone that lost the road ──
select public.t_server();
delete from private.driver_miles;
set local session_replication_role = replica;
update public.stops set lat = 33.70 where id = 'e1250000-0000-4000-8000-000000000002';
set local session_replication_role = origin;
select ok((select short and miles > 11 and phone_miles = 0 from private.engaged_days(public.t_user(4), public.d(), public.d())), 'never under the straight line between the stops, and it''s marked for Ops');
select public.t_as(3);
set local role authenticated;
select throws_like($$ select public.fix_driver_miles(public.t_user(4), public.d(), 3, 'Odometer') $$, 'It has to be more than%', 'a correction only goes up');
select throws_ok($$ select public.fix_driver_miles(public.t_user(4), public.d(), 20, ' ') $$, '22023', 'Say where the number came from.', 'and says why');
select public.fix_driver_miles(public.t_user(4), public.d(), 20, 'Odometer photo');
select is(public.driver_pay_board(public.d()) #>> '{drivers,0,miles}', '20.000', 'Ops sees the corrected miles');
select is(public.driver_pay_board(public.d()) #>> '{drivers,0,name}', 'Person 4', 'by driver');
reset role;
select is(public.owed('miles'), 760::bigint, 'and the rest of the mileage is owed');
select is((select reason || ' ' || (made_by = public.t_user(3)) from private.driver_day_fixes), 'Odometer photo true', 'who and why is kept');

-- ── The phone's own miles ──
select public.t_server();
create function public.move(p_lat float, p_after interval, p_acc real default null) returns void language sql as $$
  insert into public.driver_locations as l (driver_id, spot, lat, lng, accuracy_m, seen_at) values (public.t_user(4), extensions.st_setsrid(extensions.st_makepoint(-117.87, p_lat), 4326)::extensions.geography, p_lat, -117.87, p_acc, now() + p_after)
  on conflict (driver_id) do update set lat = excluded.lat, spot = excluded.spot, accuracy_m = excluded.accuracy_m, seen_at = excluded.seen_at $$;
select public.move(33.6000, '0'); select public.move(33.6100, '1 min'); select public.move(33.6101, '2 min'); select public.move(33.6200, '3 min');
select is((select round(sum(miles)::numeric, 2) from private.driver_miles), 1.38, 'it adds up as they drive, and a wobble adds nothing');
select public.move(34.5, '3 min 10 sec'); select public.move(34.5, '4 min'); select public.move(34.6, '40 min'); select public.move(34.7, '41 min', 900);
select is((select round(sum(miles)::numeric, 2) from private.driver_miles), 1.38, 'a jump, a long silence, or a poor fix doesn''t');
delete from public.driver_locations;
select is((select count(*)::int from private.driver_anchor), 0, 'where they were goes when the shift does');
select public.move(33.6, '0');
delete from private.driver_miles;
select public.sw('{"testers": []}');
select public.move(33.61, '1 min');
select is((select count(*)::int from private.driver_miles), 0, 'nothing is counted while it''s off');

-- ── Undo, and again ──
select throws_like($$ do $x$ begin if exists (select 1 from private.driver_ledger where kind = 'laundry') then raise exception 'Drivers have earned route pay.'; end if; end $x$ $$, 'Drivers have earned%', 'earned pay is there to protect');
alter table private.driver_ledger disable trigger driver_ledger_keep;
delete from private.driver_ledger where kind in ('laundry', 'store', 'bundle', 'miles', 'top_up');
alter table private.driver_ledger enable trigger driver_ledger_keep;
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
\ir 0126_rollback_body.sqlinc
\ir 0125_rollback_body.sqlinc
select hasnt_table('private', 'driver_pay_rules', 'the rollback takes it all out');
select hasnt_function('public', 'my_earnings', 'the screens'' numbers too');
select doesnt_match(pg_get_functiondef('private.post_earnings(uuid)'::regprocedure), 'post_route_pay', 'and pay is written as it was');
select lives_ok($$ select private.post_earnings() $$, 'which still works');
\ir 0125_apply_body.sqlinc
\ir 0125_apply_body.sqlinc
select has_function('public', 'my_earnings', 'it goes back on, twice is fine');
select lives_ok($$ select private.post_earnings() $$, 'and still works');
select * from finish();
rollback;
