-- pgTAP for migration 0083. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

create function public.t_today() returns date language sql as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
create function public.o(n int) returns uuid language sql immutable as $$ select ('d8300000-0000-4000-8000-00000000abc' || n)::uuid $$;
create function public.sw(p boolean) returns void language sql security definer as $$ update public.app_settings set value = jsonb_build_object('enabled', p) where key = 'admin_console' $$;
create function public.stop_of(n int, k text) returns uuid language sql security definer as $$ select id from public.stops where order_id = public.o(n) and kind::text = k $$;
create function public.refunds_of(n int) returns int language sql security definer as $$ select coalesce(sum(amount_cents), 0)::int from private.order_refunds where order_id = public.o(n) and status <> 'failed' $$;
select public.t_scheduled(public.o(1)), public.t_scheduled(public.o(2)), public.t_scheduled(public.o(3));
update public.profiles set full_name = 'Casey Quimby', phone = '(949) 555-0142' where id = public.t_user(1);
update public.orders set counted_at = now(), bag_count = 2, amount_cents = 1300, paid = true, payment_status = 'paid', stripe_payment_intent_id = 'pi_83_1' where id = public.o(1);
update public.orders set counted_at = now(), bag_count = 1, amount_cents = 700, paid = false, payment_status = 'payment_needed' where id = public.o(2);

-- ── Who ──
select public.t_as(4);
set local role authenticated;
select is(public.admin_console(), false, 'a driver sees no console');
select throws_ok('select public.admin_live_board()', '42501', null, 'or board');
select throws_ok('select * from public.admin_daily()', '42501', null, 'or numbers');
select throws_ok('select * from public.admin_orders()', '42501', null, 'or orders');
select throws_ok('select public.admin_order(public.o(1))', '42501', null, 'or one order');
select throws_ok('select * from public.admin_drivers()', '42501', null, 'or drivers');
select throws_ok($$ select public.pause_driver(public.t_user(5), 'no reason') $$, '42501', null, 'can''t pause anyone');
select throws_ok('select public.resume_driver(public.t_user(5))', '42501', null, 'or bring them back');
select throws_ok($$ select * from public.start_order_refund(public.o(1), 100, 'other', 'why not', public.t_user(4), gen_random_uuid()) $$, '42501', null, 'and no one refunds from a phone');
reset role;
select public.t_as(3);
set local role authenticated;
select is(public.admin_console(), false, 'an admin sees it off');
select public.sw(true);
select is(public.admin_console(), true, 'and on');

-- ── On time ──
reset role;
select is(private.pickup_window_end('2026-12-28 09:30-08'), '2026-12-28 11:00-08'::timestamptz, 'the window they picked');
select is(private.pickup_window_end('2026-12-28 11:00-08'), '2026-12-28 14:00-08'::timestamptz, 'which starts on the hour');
select is(private.pickup_window_end('2026-12-28 19:00-08'), '2026-12-28 22:00-08'::timestamptz, 'an evening pickup keeps its window');
-- Today, whatever day the tests run on.
alter table public.orders disable trigger user;
update public.orders set scheduled_for = (public.t_today() + time '09:00') at time zone 'America/Los_Angeles' where id in (public.o(1), public.o(2));
alter table public.orders enable trigger user;
select public.t_server();
update public.stops set assigned_driver_id = public.t_user(4), service_date = public.t_today(), seq = 1 where id = public.stop_of(1, 'laundry_pickup');
update public.stops set assigned_driver_id = public.t_user(4), service_date = public.t_today(), seq = 2 where id = public.stop_of(2, 'laundry_pickup');
update public.stops set service_date = public.t_today() where id = public.stop_of(3, 'laundry_pickup');
update public.bags set custody = 'picked_up' where order_id in (public.o(1), public.o(2));
update public.stops set status = 'completed' where id in (public.stop_of(1, 'laundry_pickup'), public.stop_of(2, 'laundry_pickup'));
update public.stops set completed_at = (public.t_today() + time '10:30') at time zone 'America/Los_Angeles' where id = public.stop_of(1, 'laundry_pickup');
update public.stops set completed_at = (public.t_today() + time '11:30') at time zone 'America/Los_Angeles' where id = public.stop_of(2, 'laundry_pickup');
insert into public.driver_shifts (driver_id) values (public.t_user(4));
insert into public.driver_locations (driver_id, spot, lat, lng, seen_at) values (public.t_user(4), st_setsrid(st_makepoint(-117.9, 33.6), 4326)::geography, 33.6, -117.9, now());

-- ── The board ──
select public.t_as(3);
set local role authenticated;
create temp table b as select public.admin_live_board() as v;
select is((select jsonb_array_length(v -> 'drivers') from b), 1, 'one driver out today');
select is((select v #>> '{drivers,0,done}' from b), '2', 'two done');
select is((select (v #>> '{drivers,0,on_time}') || ' of ' || (v #>> '{drivers,0,timed}') from b), '1 of 2', 'one inside its window');
select is((select v #>> '{drivers,0,at,lat}' from b), '33.6', 'where they are');
select is((select v #>> '{unassigned}' from b), '1', 'and one stop with nobody');
select is((select v #>> '{washhq,placeholder}' from b), 'true', 'WashHQ is a stand-in, and says so');
reset role;
update public.driver_locations set seen_at = now() - interval '11 minutes';
set local role authenticated;
select is(public.admin_live_board() #>> '{drivers,0,at}', null, 'an old position isn''t shown');

-- ── The days ──
select is((select count(*)::int from public.admin_daily(7)), 7, 'a row for every day, quiet ones too');
select results_eq('select pickups, timed, on_time, bags, charged_cents from public.admin_daily(1)', $$ values (2, 2, 1, 3, 1300::bigint) $$, 'today, from the real rows. Only paid orders are charged');
select throws_ok('select * from public.admin_daily(500)', '22023', null, 'not forever');

-- ── Finding an order ──
select is((select count(*)::int from public.admin_orders() where id::text like 'd8300000%'), 3, 'all of them');
select is((select count(*)::int from public.admin_orders('quim')), 3, 'by name');
select is((select count(*)::int from public.admin_orders('949 555')), 3, 'by phone');
select is((select id from public.admin_orders('#abc1')), public.o(1), 'by the number on the receipt');
select is((select count(*)::int from public.admin_orders('zzz')), 0, 'or not at all');
select is((select count(*)::int from public.admin_orders('%')), 0, 'a wildcard is just a character');
select is((select id from public.admin_orders(null, 'unpaid')), public.o(2), 'who hasn''t paid');
select is((select count(*)::int from public.admin_orders(null, 'reports')), 0, 'no reports yet');
select is(public.admin_order(public.o(1)) ->> 'refundable_cents', '1300', 'what could go back');
select is(public.admin_order(public.o(2)) ->> 'refundable_cents', '0', 'nothing, on an unpaid one');
select throws_ok('select public.admin_order(gen_random_uuid())', 'P0002', null, 'one that isn''t there');
reset role;

-- ── Refunds. The server asks for these, after checking the admin ──
select public.t_server();
create function public.go(n int, cents int, why text, req text default 'e8300000-0000-4000-8000-000000000001', note text default 'Shirt still dirty', who int default 3) returns setof record language sql as
  $$ select refund_id, intent, cents, attempt from public.start_order_refund(public.o(n), cents, why, note, public.t_user(who), req::uuid) $$;
select throws_ok($$ select public.go(1, 500, 'quality', who => 4) $$, '42501', null, 'not by a driver''s hand');
select throws_ok($$ select public.go(1, 500, 'quality', note => ' ') $$, '22023', null, 'needs a reason');
select throws_ok($$ select public.go(1, 500, 'because') $$, '22023', null, 'a real one');
select throws_ok($$ select public.go(1, 1301, 'quality') $$, 'P0001', 'That''s more than is left on this order', 'no more than they paid');
select throws_ok($$ select public.go(2, 100, 'quality') $$, 'P0001', null, 'nothing on an unpaid one');
create temp table r as select * from public.start_order_refund(public.o(1), 500, 'quality', 'Shirt still dirty', public.t_user(3), 'e8300000-0000-4000-8000-000000000001');
select results_eq('select intent, cents, attempt from r', $$ values ('pi_83_1', 500, 1) $$, 'written before Stripe is asked');
select is((select count(*)::int from public.start_order_refund(public.o(1), 500, 'quality', 'Shirt still dirty', public.t_user(3), 'e8300000-0000-4000-8000-000000000001')), 1, 'a second tap is the same refund');
select is(public.refunds_of(1), 500, 'once');
select is((select public.finish_order_refund(refund_id, 1, 'failed', 're_83_1', 'Card closed') from r), true, 'Stripe says no');
select is((select attempt from public.start_order_refund(public.o(1), 500, 'quality', 'x', public.t_user(3), 'e8300000-0000-4000-8000-000000000001')), 2, 'try again');
select is((select public.finish_order_refund(refund_id, 2, 'succeeded', 're_83_2') from r), true, 'it went');
select is((select title from public.notifications where dedupe_key = 'order-refund-e8300000-0000-4000-8000-000000000001'), '$5.00 is on its way back', 'the customer hears, once it''s sent');
select throws_ok($$ select public.go(1, 801, 'late', 'e8300000-0000-4000-8000-000000000002') $$, 'P0001', null, 'the rest is what''s left');
select is((select count(*)::int from public.start_order_refund(public.o(1), 800, 'late', 'A day late', public.t_user(3), 'e8300000-0000-4000-8000-000000000002')), 1, 'all of it');
select throws_ok($$ select public.go(3, 100, 'late', 'e8300000-0000-4000-8000-000000000002') $$, 'P0001', 'That refund is for another order', 'a request belongs to one order');
update public.orders set counted_at = now(), bag_count = 20, amount_cents = 20000, paid = true, payment_status = 'paid', stripe_payment_intent_id = 'pi_83_3' where id = public.o(3);
select throws_ok($$ select public.go(3, 10001, 'damage', 'e8300000-0000-4000-8000-000000000003') $$, 'P0001', 'Damage is covered up to $100 an order', 'damage stops at $100');
select lives_ok($$ select public.start_order_refund(public.o(3), 10000, 'damage', 'Torn coat', public.t_user(3), 'e8300000-0000-4000-8000-000000000003') $$, 'and not before');
select throws_ok($$ select public.go(3, 1, 'damage', 'e8300000-0000-4000-8000-000000000004') $$, 'P0001', 'Damage is covered up to $100 an order', 'across the whole order');
select public.sw(false);
select throws_ok($$ select public.go(3, 1, 'late', 'e8300000-0000-4000-8000-000000000005') $$, 'P0001', 'The admin console is off', 'off stops new ones');
select is((select count(*)::int from public.start_order_refund(public.o(3), 10000, 'damage', 'Torn coat', public.t_user(3), 'e8300000-0000-4000-8000-000000000003')), 1, 'and never strands one already started');
select public.sw(true);
select public.t_as(1);
set local role authenticated;
select is(public.my_order_refund_cents(public.o(1)), 500, 'the customer sees what went back');
reset role;
select public.t_as(2);
set local role authenticated;
select is(public.my_order_refund_cents(public.o(1)), 0, 'only on their own');
reset role;

-- Someone sent $30 of order 3 back from Stripe's dashboard, on top of the $100 sent here.
select public.t_server();
alter table public.orders add column if not exists amount_refunded integer not null default 0;
select is((select sum(cents)::int from private.refundable(public.o(3))), 10000, 'only refunds made here so far');
update public.orders set amount_refunded = 10000 where id = public.o(3);
select is((select sum(cents)::int from private.refundable(public.o(3))), 10000, 'Stripe''s own total counts ours too, so nothing is taken off twice');
update public.orders set amount_refunded = 13000 where id = public.o(3);
select is((select sum(cents)::int from private.refundable(public.o(3))), 7000, 'and a dashboard refund comes off what''s left');
update public.orders set amount_refunded = 10000 where id = public.o(3);
select public.t_as(2);

-- A bag count refund after another refund takes only what's left of the charge.
insert into public.claims (id, order_id, user_id, issue, claimed_bags) values ('c8300000-0000-4000-8000-000000000001', public.o(3), public.t_user(1), 'bag_count', 1);
select public.t_server();
select throws_ok($$ select * from public.decide_bag_count('c8300000-0000-4000-8000-000000000001', 1, 15000, public.t_user(3)) $$, 'P0001', null, 'it can''t pay the same money back twice');
select is((select cents from public.decide_bag_count('c8300000-0000-4000-8000-000000000001', 10, 9000, public.t_user(3))), 9000, 'what''s left is fine');

-- ── Pausing a driver ──
select public.t_as(3);
set local role authenticated;
select throws_ok($$ select public.pause_driver(public.t_user(4), 'Late twice') $$, 'P0001', null, 'not with someone''s laundry in the car');
reset role;
select public.t_server();
update public.bags set custody = 'at_washhq' where order_id in (public.o(1), public.o(2));
update public.stops set assigned_driver_id = public.t_user(4), seq = 9 where id = public.stop_of(3, 'laundry_pickup');
select public.t_as(3);
set local role authenticated;
select throws_ok($$ select public.pause_driver(public.t_user(4), '') $$, '22023', null, 'says why');
select is(public.pause_driver(public.t_user(4), 'Late twice'), 1, 'one stop goes back');
select is(public.pause_driver(public.t_user(4), 'Late twice'), 0, 'twice is once');
select is(auth.uid(), public.t_user(3), 'the admin is still the admin');
select is((select paused_note from public.admin_drivers() where id = public.t_user(4)), 'Late twice', 'the list says so');
select is((select online_since from public.admin_drivers() where id = public.t_user(4)), null, 'their shift is over');
reset role;
select is((select is_driver from public.profiles where id = public.t_user(4)), false, 'they can''t drive');
select is((select assigned_driver_id from public.stops where id = public.stop_of(3, 'laundry_pickup')), null, 'and the stop needs someone');
select is((select count(*)::int from public.stops where assigned_driver_id = public.t_user(4) and status = 'completed'), 2, 'what they did is still theirs');
select public.t_as(3);
set local role authenticated;
select public.sw(false);
select throws_ok($$ select public.pause_driver(public.t_user(5), 'Late twice') $$, 'P0001', null, 'off, no one is paused');
select lives_ok('select public.resume_driver(public.t_user(4))', 'but anyone can come back');
reset role;
select is((select is_driver from public.profiles where id = public.t_user(4)), true, 'driving again');

-- Miles left: what's done doesn't count, and neither does the drive home once nothing is left. Uses the routing engine's tables when they're here.
do $$ begin
  if to_regclass('public.route_plans') is null then
    create table public.route_plans (id uuid primary key default gen_random_uuid(), driver_id uuid, service_date date, depot_lat float8, depot_lng float8, matrix_source text, distance_m int, duration_s int, drive_s int, service_s int, wait_s int, late_stops int, on_time_stops int, feasible boolean, computed_at timestamptz default now());
    create table public.route_plan_stops (plan_id uuid, stop_id uuid, seq integer, kind text, eta_min numeric, wait_min numeric not null default 0, leg_meters int, leg_seconds int, load_bags int, load_parcels int);
  end if;
end $$;
set local session_replication_role = replica;
delete from public.stops where assigned_driver_id = public.t_user(5) and order_id is distinct from public.o(1);
update public.stops set assigned_driver_id = public.t_user(5), service_date = public.t_today(), seq = case when kind = 'laundry_pickup' then 91 else 92 end, status = case when kind = 'laundry_pickup' then 'completed'::stop_status else 'pending'::stop_status end where order_id = public.o(1);
with p as (insert into public.route_plans (driver_id, service_date, depot_lat, depot_lng, matrix_source, distance_m, duration_s, drive_s, service_s, wait_s, late_stops, on_time_stops, feasible)
  values (public.t_user(5), public.t_today(), 33.68, -117.83, 'fallback', 9999, 1, 1, 1, 0, 0, 0, true) returning id)
insert into public.route_plan_stops (plan_id, stop_id, seq, kind, eta_min, leg_meters, leg_seconds, load_bags, load_parcels)
  select p.id, v.* from p, (values (public.stop_of(1, 'laundry_pickup'), 1, 'laundry_pickup', 540, 1000, 1, 1, 0), (public.stop_of(1, 'laundry_return'), 2, 'laundry_return', 550, 2000, 1, 1, 0), (null, 3, 'depot_unload', 560, 4000, 1, 0, 0)) v;
set local session_replication_role = origin;
create function public.left_for() returns text language sql as $$ select d ->> 'meters_left' from jsonb_array_elements(public.admin_live_board() -> 'drivers') d where d ->> 'id' = public.t_user(5)::text $$;
select public.t_as(3);
select public.sw(true);
select is(public.left_for(), '6000', 'miles left are the stop ahead and the drive back');
set local session_replication_role = replica;
update public.route_plan_stops set wait_min = 30 where kind = 'laundry_return';
set local session_replication_role = origin;
select is((select x ->> 'eta_min' from jsonb_array_elements(public.admin_live_board() -> 'drivers') d, jsonb_array_elements(d -> 'stops') x where x ->> 'id' = public.stop_of(1, 'laundry_return')::text)::numeric, 580::numeric, 'getting there early means waiting for the window');
set local session_replication_role = replica;
update public.stops set status = 'completed' where order_id = public.o(1);
set local session_replication_role = origin;
select is(public.left_for(), null, 'nothing left, no miles');
select public.sw(false);

-- Again, and back.
\ir 0083_apply_body.sqlinc
select is((select value from public.app_settings where key = 'admin_console'), '{"enabled": false}', 'running it again keeps the switch');
\ir 0083_rollback_body.sqlinc
select hasnt_function('public', 'admin_orders', 'rolls back');
select hasnt_column('private', 'order_refunds', 'reason', 'and the refunds table is as it was');
select is((select position('x.taken from (' in pg_get_functiondef('public.decide_bag_count(uuid, integer, integer, uuid)'::regprocedure)) > 0), true, 'so is the bag count refund');
\ir 0083_apply_body.sqlinc
select has_function('public', 'admin_orders', 'and forward again');
select * from finish();
rollback;
