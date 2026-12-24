-- pgTAP for migration 0060. Local database only. Every number is checked against a
-- before-and-after difference, so data already in the database can't hide a mistake.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
select pg_advisory_xact_lock(hashtextextended('dispatch_tick', 0));
delete from public.driver_locations;
update public.app_settings set value = value || '{"enabled": true, "driver_offers": "live"}' where key = 'on_demand';
create function public.t_metrics() returns jsonb language plpgsql as $$ declare v jsonb; begin perform public.t_as(3); v := public.business_metrics(30); perform public.t_server(); return v; end $$;

select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.business_metrics(30) $$, '42501', 'Admins only', 'a customer can''t read the numbers');
select throws_ok($$ select public.on_demand_board() $$, '42501', 'Admins only', 'or the board');
select throws_ok($$ select public.set_on_demand(true, true) $$, '42501', 'Admins only', 'or turn it on');
select throws_ok($$ select public.set_on_demand_tester('od-1@rapidual.test', 'customer', true) $$, '42501', 'Admins only', 'or add themselves');
reset role;
select public.t_as(3);
select throws_ok($$ select public.business_metrics(0) $$, '22023', null, 'zero days isn''t a range');

create temporary table b as select public.t_metrics() as v;
-- One scheduled order: booked 2, counted 3, paid, returned on time. One more: returned a day late, not paid.
select public.t_scheduled('b6000000-0000-4000-8000-000000000001'), public.t_scheduled('b6000000-0000-4000-8000-000000000002');
update public.orders set estimated_bag_count = 2, bag_count = 3, amount_cents = 1800, counted_at = now(), paid = true, payment_status = 'charged' where id = 'b6000000-0000-4000-8000-000000000001';
update public.orders set estimated_bag_count = 2, bag_count = 2, amount_cents = 1300, counted_at = now(), paid = false, payment_status = 'payment_needed' where id = 'b6000000-0000-4000-8000-000000000002';
-- The scan rules have their own tests. Here only the finished rows matter.
alter table public.stops disable trigger user;
update public.stops set status = 'completed', completed_at = now(), service_date = (now() at time zone 'America/Los_Angeles')::date where order_id = 'b6000000-0000-4000-8000-000000000001';
update public.stops set status = 'completed', completed_at = now(), service_date = (now() at time zone 'America/Los_Angeles')::date - 1 where order_id = 'b6000000-0000-4000-8000-000000000002' and kind = 'laundry_return';
alter table public.stops enable trigger user;
create temporary table a as select public.t_metrics() as v;
create function public.t_diff(k text) returns int language sql as $$ select ((select v ->> k from a)::numeric - (select v ->> k from b)::numeric)::int $$;
select is(public.t_diff('orders_counted'), 2, 'two orders counted');
select is(public.t_diff('bags'), 5, 'five bags');
select is(public.t_diff('pickups'), 1, 'one pickup driven');
select is(public.t_diff('charged_cents'), 1800, 'only paid money is charged');
select is(public.t_diff('owed_cents'), 1300, 'the rest is owed');
select is(public.t_diff('counts_changed'), 1, 'one count was different');
select is(public.t_diff('returns'), 2, 'two came back');
select is(public.t_diff('returns_kept'), 1, 'one on the day we said');
select is(public.t_diff('new_customers'), 1, 'one new customer');
select is(public.t_diff('repeat_customers'), 1, 'who came back');

-- On demand: one match in 30 seconds, one that nobody took.
select public.t_as(4);
select public.go_online();
select public.heartbeat(33.6201, -117.8701);
select public.t_server();
update public.orders set paid = true where id = 'b6000000-0000-4000-8000-000000000002';
create temporary table j as select (public.t_open()).id;
select public.start_job_hold(id) from j;
select public.confirm_job_hold(id) from j;
select public.dispatch_tick();
select public.t_as(4);
select public.accept_offer((select o.id from public.job_offers o where o.state = 'open'));
update public.jobs set hold_confirmed_at = now() - interval '30 seconds' where id = (select id from j);
select public.t_as(3);
select is((select public.on_demand_board() #>> '{jobs,0,state}'), 'accepted', 'the board shows it');
select is((select public.on_demand_board() #>> '{jobs,0,late}'), null, 'and nothing is wrong');
select is((select public.on_demand_board() ->> 'online')::int, 1, 'one driver online');
select ok((select (public.on_demand_board() -> 'jobs' -> 0)::text !~ 'Demand St|33\.6|@'), 'with no address, place, or email');
update public.driver_locations set seen_at = now() - interval '4 minutes';
select is((select public.on_demand_board() #>> '{jobs,0,late}'), 'driver_quiet', 'a quiet driver is flagged');
delete from a;
insert into a select public.t_metrics();
select is((select ((v #>> '{on_demand,requests}')::int) from a) - (select ((v #>> '{on_demand,requests}')::int) from b), 1, 'one request');
select is((select ((v #>> '{on_demand,matched}')::int) from a) - (select ((v #>> '{on_demand,matched}')::int) from b), 1, 'one match');
select ok((select (v #>> '{on_demand,driver_pay_cents}')::int from a) >= 800, 'and what the driver is owed');

-- The switches.
select public.t_as(3);
select lives_ok($$ select public.set_on_demand(false, false) $$, 'off');
select is((select value ->> 'enabled' || ' ' || (value ->> 'driver_offers') from public.app_settings where key = 'on_demand'), 'false off', 'both');
select lives_ok($$ select public.set_on_demand(true, true) $$, 'on');
select is((select value ->> 'driver_offers' from public.app_settings where key = 'on_demand'), 'test', 'turning offers on only ever means the named drivers');
select is(public.set_on_demand_tester('OD-1@rapidual.test ', 'customer', true), 'Person 1', 'a tester is added by email');
select is(public.set_on_demand_tester('od-1@rapidual.test', 'customer', true), 'Person 1', 'twice');
select is((select jsonb_array_length(value -> 'testers') from public.app_settings where key = 'on_demand'), 1, 'is once');
select throws_ok($$ select public.set_on_demand_tester('od-1@rapidual.test', 'driver', true) $$, 'P0001', 'Person 1 isn''t an approved driver yet', 'only approved drivers get test offers');
select throws_ok($$ select public.set_on_demand_tester('nobody@rapidual.test', 'customer', true) $$, 'P0001', 'No account uses that email', 'a typo adds nobody');
select public.set_on_demand_tester(public.t_user(1)::text, 'customer', false);
select is((select jsonb_array_length(value -> 'testers') from public.app_settings where key = 'on_demand'), 0, 'and can be taken off');

select * from finish();
rollback;
