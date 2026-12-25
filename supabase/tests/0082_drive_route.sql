-- pgTAP for migration 0082. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

create function public.t_today() returns date language sql as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
select public.t_scheduled('d8200000-0000-4000-8000-000000000001'), public.t_scheduled('d8200000-0000-4000-8000-000000000002');
create temp table s as select id, order_id, kind from public.stops where order_id in ('d8200000-0000-4000-8000-000000000001', 'd8200000-0000-4000-8000-000000000002') and kind = 'laundry_pickup';
grant select on s to authenticated;
create function public.stops_for(n int) returns uuid[] language sql security definer as $$ select array_agg(x.id order by x.order_id) from (select id, order_id from public.stops where kind = 'laundry_pickup' and order_id::text like 'd8200000%' order by order_id limit n) x $$;
create function public.sw(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'drive_routing' $$;
insert into public.driver_shifts (driver_id) values (public.t_user(4));

-- ── The plan ──
select public.t_as(4);
set local role authenticated;
select is(public.my_route_plan(), '{"enabled": false, "offers": false, "plan": null}', 'off, and says so');
select public.sw('{"enabled": true}');
select is(public.my_route_plan() - 'plan', '{"enabled": true, "offers": false}', 'on');
reset role;
-- Stand-ins for the routing engine's tables, when they aren't here yet.
create table if not exists public.route_plans (id uuid primary key default gen_random_uuid(), driver_id uuid not null, service_date date not null, depot_lat double precision not null default 0, depot_lng double precision not null default 0, matrix_source text not null,
  distance_m int not null default 0, duration_s int not null default 0, drive_s int not null default 0, service_s int not null default 0, wait_s int not null default 0, late_stops int not null default 0, on_time_stops int not null default 0, feasible boolean not null, computed_at timestamptz not null default now());
create table if not exists public.route_plan_stops (plan_id uuid not null, seq int not null, stop_id uuid, kind text not null, eta_min numeric not null, wait_min numeric not null default 0, late_min numeric not null default 0, leg_meters int not null, leg_seconds int not null, load_bags int not null, load_parcels int not null);
insert into public.route_plans (id, driver_id, service_date, depot_lat, depot_lng, matrix_source, distance_m, duration_s, drive_s, service_s, wait_s, late_stops, on_time_stops, feasible) values
  ('f8200000-0000-4000-8000-000000000001', public.t_user(4), public.t_today(), 33.6846, -117.851, 'mapbox', 9000, 3600, 1800, 1800, 0, 0, 2, true);
insert into public.route_plan_stops (plan_id, seq, stop_id, kind, eta_min, wait_min, late_min, leg_meters, leg_seconds, load_bags, load_parcels) values
  ('f8200000-0000-4000-8000-000000000001', 2, null, 'depot_unload', 600, 0, 0, 5000, 900, 0, 0),
  ('f8200000-0000-4000-8000-000000000001', 1, (select id from s limit 1), 'laundry_pickup', 510, 35, 3, 4000, 700, 2, 0);
set local role authenticated;
select is(public.my_route_plan() #>> '{plan,stops,0,kind}', 'laundry_pickup', 'their stops, in order');
select is((public.my_route_plan() #>> '{plan,stops,0,eta_min}')::numeric, 545::numeric, 'with times. Early means waiting for the window');
select is(public.my_route_plan() #>> '{plan,stops,1,kind}', 'depot_unload', 'and the drop at WashHQ');
select is(public.my_route_plan(public.t_today() + 1) -> 'plan', 'null', 'another day has its own');
reset role;
select public.t_as(5);
set local role authenticated;
select is(public.my_route_plan() -> 'plan', 'null', 'another driver never sees it');
reset role;
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.my_route_plan() $$, '42501', null, 'a customer can''t ask');

-- ── Offers ──
select throws_ok($$ select public.offer_stops(public.t_user(4), public.stops_for(2)) $$, '42501', null, 'only an admin offers');
reset role;
select public.t_as(3);
set local role authenticated;
select throws_ok($$ select public.offer_stops(public.t_user(4), public.stops_for(2)) $$, 'P0001', 'Offers to drivers are off', 'and only with the switch on');
select public.sw('{"offers": true}');
select throws_ok($$ select public.offer_stops(public.t_user(5), public.stops_for(2)) $$, 'P0001', 'That driver isn''t online', 'to someone online');
select throws_ok($$ select public.offer_stops(public.t_user(4), array[gen_random_uuid()]) $$, 'P0001', 'One of those stops is gone', 'for stops that exist');
select lives_ok($$ select public.offer_stops(public.t_user(4), public.stops_for(2), 14, 5200) $$, 'two stops, one card');
select throws_ok($$ select public.offer_stops(public.t_user(4), public.stops_for(1)) $$, 'P0001', 'That driver is already looking at an offer', 'one at a time');
reset role;
select public.t_as(4);
set local role authenticated;
select is(public.my_route_offer() - 'id' - 'seconds_left' - 'service_date', '{"added_minutes": 14, "added_meters": 5200, "pay_cents": null, "laundry_pickups": 2, "laundry_returns": 0, "store_pickups": 0, "store_drops": 0, "bags": 4, "cities": ["Newport Beach"]}'::jsonb, 'the card has counts and cities, no address, and no made-up pay');
select throws_ok($$ insert into public.route_offers (driver_id, service_date, stop_ids, expires_at) values (public.t_user(4), current_date, array[gen_random_uuid()], now()) $$, '42501', null, 'drivers can''t write one');
create temp table o as select (public.my_route_offer() ->> 'id')::uuid as id;
reset role;
select public.t_as(5);
set local role authenticated;
select throws_ok(format('select public.answer_route_offer(%L, true)', (select id from o)), '42501', null, 'or answer someone else''s');
reset role;
select public.t_as(4);
set local role authenticated;
select is(public.answer_route_offer((select id from o), true), '{"ok": true}', 'accept');
select is(public.answer_route_offer((select id from o), true), '{"ok": true}', 'twice is once');
select is((select count(*)::int from public.stops where id = any (public.stops_for(2)) and assigned_driver_id = public.t_user(4) and accepted_at is not null), 2, 'both are theirs, already accepted');
select is(auth.uid(), public.t_user(4), 'and they''re still themselves');
select is(public.my_route_offer(), null, 'the card is gone');
reset role;

-- Someone else took one of them first.
select public.t_server();
update public.stops set assigned_driver_id = null where id = any (public.stops_for(2));
select public.t_as(3);
set local role authenticated;
select lives_ok($$ select public.offer_stops(public.t_user(4), public.stops_for(2)) $$, 'offered again');
reset role;
select public.t_server();
update public.stops set assigned_driver_id = public.t_user(6) where id = (public.stops_for(1))[1];
select public.t_as(4);
delete from o; insert into o select id from public.route_offers where state = 'open';
set local role authenticated;
select is(public.answer_route_offer((select id from o), true), '{"ok": false, "reason": "gone"}', 'all of them or none');
select is((select count(*)::int from public.stops where id = any (public.stops_for(2)) and assigned_driver_id = public.t_user(4)), 0, 'none');
reset role;

-- No, and too late.
select public.t_server();
update public.stops set assigned_driver_id = null where id = any (public.stops_for(2));
insert into public.route_offers (driver_id, service_date, stop_ids, expires_at) select public.t_user(4), service_date, array[id], now() + interval '1 minute' from public.stops where id = (public.stops_for(1))[1];
delete from o; insert into o select id from public.route_offers where state = 'open';
select public.t_as(4);
set local role authenticated;
select is(public.answer_route_offer((select id from o), false), '{"ok": true}', 'no is an answer');
select is(public.answer_route_offer((select id from o), true), '{"ok": false, "reason": "gone"}', 'and it stands');
reset role;
insert into public.route_offers (driver_id, service_date, stop_ids, expires_at) select public.t_user(4), service_date, array[id], now() - interval '1 second' from public.stops where id = (public.stops_for(1))[1];
delete from o; insert into o select id from public.route_offers where state = 'open';
set local role authenticated;
select is(public.my_route_offer(), null, 'an old one doesn''t show');
select is(public.answer_route_offer((select id from o), true), '{"ok": false, "reason": "gone"}', 'or count');
reset role;

-- Again, and back. A switch someone turned on stays on.
\ir 0082_apply_body.sqlinc
select is((select value from public.app_settings where key = 'drive_routing'), '{"enabled": true, "offers": true, "offer_seconds": 60}', 'running it again keeps the switches');
\ir 0082_rollback_body.sqlinc
select hasnt_table('public', 'route_offers', 'rolls back');
\ir 0082_apply_body.sqlinc
select is((select value - 'offer_seconds' from public.app_settings where key = 'drive_routing'), '{"enabled": false, "offers": false}', 'and a fresh start is off');
select * from finish();
rollback;
