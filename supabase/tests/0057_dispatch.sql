-- pgTAP for migration 0057. Local database only. The race between two connections is
-- in scripts/test-dispatch-race.sh, because one connection can't race itself.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
-- The 5-second job runs on this database too. Hold its lock so the two don't take turns.
select pg_advisory_xact_lock(hashtextextended('dispatch_tick', 0));
delete from public.driver_locations;
update public.app_settings set value = value || '{"enabled": true, "driver_offers": "live"}' where key = 'on_demand';

create temporary table told (body jsonb);
grant all on told to public;
create or replace function public.post_push_http(p_body jsonb) returns bigint language sql security definer as $$ insert into pg_temp.told values (p_body); select 1::bigint $$;

create function public.t_online(n int, p_lat float8, p_lng float8) returns void language plpgsql as $$
begin
  perform public.t_as(n);
  perform public.go_online();
  perform public.heartbeat(p_lat, p_lng);
  perform public.t_server();
end $$;
create function public.t_offer_to(p_job uuid) returns int language sql as $$
  select right(driver_id::text, 1)::int from public.job_offers where job_id = p_job and state = 'open' $$;
create function public.t_offer(p_job uuid) returns uuid language sql as $$ select id from public.job_offers where job_id = p_job and state = 'open' $$;

-- ── Who gets asked ─────────────────────────────────────────
select public.t_online(4, 33.640, -117.87); -- 1.4 miles away
select public.t_online(5, 33.622, -117.87); -- around the corner
select public.t_online(6, 33.680, -117.87); -- 4 miles away
create temporary table j as select id from public.t_open();
grant select on j to authenticated;
select is(public.dispatch_tick(), 0, 'nothing before the hold');
select public.confirm_job_hold((select id from j));

update public.app_settings set value = value || '{"driver_offers": "off"}' where key = 'on_demand';
select is(public.dispatch_tick(), 0, 'offers off: nobody is asked');
update public.app_settings set value = value || jsonb_build_object('driver_offers', 'test', 'offer_drivers', jsonb_build_array(public.t_user(4))) where key = 'on_demand';
select public.dispatch_tick();
select is(public.t_offer_to((select id from j)), 4, 'test mode: only a named driver, even with a closer one');
update public.app_settings set value = value || '{"driver_offers": "live", "offer_drivers": []}' where key = 'on_demand';
select is(public.dispatch_tick(), 0, 'one offer at a time');
select ok((select expires_at between clock_timestamp() + interval '15 seconds' and clock_timestamp() + interval '21 seconds' from public.job_offers where state = 'open'), 'good for 20 seconds');
select ok((select pay_cents >= 800 from public.job_offers where state = 'open'), 'worth at least $8');
select is((select count(*)::int from told where body ->> 'event' = 'driver.offer' and body ->> 'userId' = public.t_user(4)::text), 1, 'with one push, sent right away');
select is((select body #>> '{facts,expiresAt}' from told limit 1)::timestamptz, (select expires_at from public.job_offers where state = 'open'), 'that knows when it stops mattering');
select ok((select body::text !~ 'Demand|Person|Newport|92660' from told limit 1), 'and names no person and no place');
select is((select count(*)::int from public.push_dispatches where user_id = public.t_user(4) and created_at >= now()), 0, 'nothing waits in the queue to arrive late');

-- ── Declining, and running out ─────────────────────────────
create temporary table first_offer as select public.t_offer((select id from j)) as id;
grant select on first_offer to authenticated;
select public.t_as(5);
set local role authenticated;
select is((select count(*)::int from public.job_offers), 0, 'nobody sees another driver''s offer');
select throws_ok($$ select public.accept_offer((select id from first_offer)) $$, '42501', 'That offer isn''t yours', 'or takes it');
select throws_ok($$ select public.decline_offer((select id from first_offer)) $$, '42501', 'That offer isn''t yours', 'or turns it down');
reset role;
select public.t_as(4);
set local role authenticated;
select is((select city from public.my_offer()), 'Newport Beach', 'the offer shows the city, not the street');
select lives_ok($$ select public.decline_offer((select id from first_offer)) $$, 'no thanks');
select is((public.accept_offer((select id from first_offer))) ->> 'reason', 'gone', 'which is final');
reset role;
select public.t_server();
select is(public.t_offer_to((select id from j)), 5, 'the next driver is asked at once');
update public.job_offers set expires_at = clock_timestamp() - interval '1 second' where state = 'open';
create temporary table late as select id from public.job_offers where job_id = (select id from j) and driver_id = public.t_user(5);
grant select on late to authenticated;
select public.t_as(5);
set local role authenticated;
select is((select count(*)::int from public.my_offer()), 0, 'an offer that ran out isn''t shown');
select is((public.accept_offer((select id from late))) ->> 'reason', 'gone', 'or accepted late');
reset role;
select public.t_server();
select public.dispatch_tick();
select is(public.t_offer_to((select id from j)), null, 'four miles is too far at first');
update public.jobs set search_started_at = search_started_at - interval '40 seconds' where id = (select id from j);
update public.job_offers set created_at = created_at - interval '40 seconds';
select public.dispatch_tick();
select is(public.t_offer_to((select id from j)), 6, 'and in range 30 seconds later');

-- ── Accepting ──────────────────────────────────────────────
create temporary table won as select public.t_offer((select id from j)) as id;
grant select on won to authenticated;
select public.t_as(6);
select ok((public.accept_offer((select id from won)) ->> 'ok')::boolean, 'taken');
select ok((public.accept_offer((select id from won)) ->> 'ok')::boolean, 'a second tap gets the same answer');
select public.t_server();
create temporary table o as select order_id as id from public.jobs where id = (select id from j);
select is((select count(*)::int from public.orders where user_id = public.t_user(1)), 1, 'one order');
select is((select state || ' ' || right(driver_id::text, 1) from public.jobs where id = (select id from j)), 'accepted 6', 'one driver');
select is((select count(*)::int from public.job_events where job_id = (select id from j) and to_state = 'accepted'), 1, 'one row on the record');
select is((select assigned_driver_id from public.stops where order_id = (select id from o) and kind = 'laundry_pickup'), public.t_user(6), 'the pickup is theirs');
select isnt((select accepted_at from public.stops where order_id = (select id from o) and kind = 'laundry_pickup'), null, 'and already accepted, so they aren''t asked twice');
select is((select assigned_driver_id from public.stops where order_id = (select id from o) and kind = 'laundry_return'), null, 'the return is not');
select ok((select legacy.n from (select count(*)::int as n from public.job_offers where state = 'open') legacy) = 0, 'and nobody else is still being asked');

-- The Orders tab can delete a scheduled order. This one has a driver, who may be owed a fee.
select public.t_as(1);
set local role authenticated;
select throws_ok($$ delete from public.orders $$, 'P0001', 'Cancel this from Pick up now', 'deleting the order can''t skip the cancel fee');
reset role;
select public.t_server();

-- What the customer sees.
select public.t_as(1);
set local role authenticated;
select is((select first_name from public.job_driver_position((select id from j))), 'Person', 'the customer sees a first name');
select isnt((select lat from public.job_driver_position((select id from j))), null, 'and where they are');
reset role;
select public.t_as(2);
set local role authenticated;
select is((select count(*)::int from public.job_driver_position((select id from j))), 0, 'nobody else does');
reset role;
update public.driver_locations set seen_at = now() - interval '2 minutes' where driver_id = public.t_user(6);
select public.t_as(1);
set local role authenticated;
select is((select lat from public.job_driver_position((select id from j))), null, 'an old position isn''t shown');
reset role;

-- ── Handing it back ────────────────────────────────────────
select public.t_as(5);
select throws_ok($$ select public.drop_job((select id from j)) $$, '42501', 'That job isn''t yours', 'only its driver can hand it back');
select public.t_as(6);
select lives_ok($$ select public.drop_job((select id from j), 'Flat tire') $$, 'they can');
select public.t_server();
select is((select state::text from public.jobs where id = (select id from j)), 'offering', 'it goes back to the search');
select is((select count(*)::int from public.orders where id = (select id from o)), 0, 'and the order made for them is gone');
select is((select reason from public.job_events where job_id = (select id from j) order by id desc limit 1), 'Flat tire', 'with the reason');

-- ── A driver who goes silent ───────────────────────────────
select public.t_online(7, 33.621, -117.87);
select public.dispatch_tick();
select isnt(public.t_offer_to((select id from j)), null, 'someone is asked again');
create temporary table silent as select o.id, o.driver_id from public.job_offers o where o.job_id = (select id from j) and o.state = 'open';
select set_config('request.jwt.claim.sub', driver_id::text, true), set_config('request.jwt.claims', json_build_object('sub', driver_id, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.role', 'authenticated', true) from silent;
select ok((public.accept_offer((select id from silent)) ->> 'ok')::boolean, 'and says yes');
select public.t_server();
update public.driver_locations set seen_at = now() - interval '7 minutes' where driver_id = (select driver_id from silent);
select public.dispatch_tick();
select is((select state::text from public.jobs where id = (select id from j)), 'accepted', 'a driver matched a moment ago gets time');
update public.jobs set matched_at = now() - interval '7 minutes' where id = (select id from j);
select public.dispatch_tick();
select is((select state::text from public.jobs where id = (select id from j)), 'offering', 'after six silent minutes the job moves on');

-- ── Nobody takes it ────────────────────────────────────────
update public.job_offers set state = 'declined' where state = 'open';
delete from public.driver_locations;
update public.jobs set search_started_at = now() - interval '6 minutes' where id = (select id from j);
select public.dispatch_tick();
select is((select state::text from public.jobs where id = (select id from j)), 'no_driver', 'five minutes, then we say so');
update public.jobs set updated_at = now() - interval '31 minutes' where id = (select id from j);
select public.dispatch_tick();
select is((select state::text from public.jobs where id = (select id from j)), 'expired', 'and end it if they don''t choose');
create temporary table k as select id from public.t_open(p_request => 'c5500000-0000-4000-8000-000000000002');
grant select on k to authenticated;
update public.jobs set created_at = now() - interval '11 minutes' where id = (select id from k);
select public.dispatch_tick();
select is((select state::text from public.jobs where id = (select id from k)), 'expired', 'a request whose card was never held ends too');

-- ── Arriving, then the ride home ───────────────────────────
create temporary table m as select id from public.t_open(p_request => 'c5500000-0000-4000-8000-000000000003', p_return => 'on_demand');
grant select on m to authenticated;
select public.t_online(4, 33.640, -117.87);
select public.confirm_job_hold((select id from m));
select public.dispatch_tick();
create temporary table mo as select public.t_offer((select id from m)) as id;
grant select on mo to authenticated;
select public.t_as(4);
select ok((public.accept_offer((select id from mo)) ->> 'ok')::boolean, 'a new pickup');
select throws_ok($$ select public.arrive_at_job((select id from m)) $$, 'P0001', 'You don''t look close enough yet', 'a mile away isn''t here');
select public.heartbeat(33.6201, -117.8701);
select is(public.arrive_at_job((select id from m)), 'arrived', 'outside the door is');
select is(public.arrive_at_job((select id from m)), 'arrived', 'twice is once');
select throws_ok($$ select public.drop_job((select id from m)) $$, 'P0001', 'Call support to hand this one off', 'too late to hand it back');
select public.t_server();
create temporary table mord as select order_id as id from public.jobs where id = (select id from m);
update public.bags set custody = 'picked_up' where order_id = (select id from mord);
update public.bags set custody = 'at_washhq' where order_id = (select id from mord);
update public.bags set custody = 'counted' where order_id = (select id from mord);
update public.bags set custody = 'washing' where order_id = (select id from mord);
update public.bags set custody = 'ready' where order_id = (select id from mord);
select is((select state::text from public.jobs where id = (select id from m)), 'ready', 'clean');
savepoint night;
update public.jobs set return_mode = 'on_demand', return_search_at = null where id = (select id from m);
update public.on_demand_areas set opens = ((now() at time zone 'America/Los_Angeles')::time + interval '2 hours')::time, closes = ((now() at time zone 'America/Los_Angeles')::time + interval '3 hours')::time where zip = '92660';
select public.t_server();
select public.dispatch_tick();
select is((select return_search_at from public.jobs where id = (select id from m)), null, 'a trip home waits when we''re closed');
update public.on_demand_areas set opens = '00:00', closes = '24:00' where zip = '92660';
select public.dispatch_tick();
select isnt((select return_search_at from public.jobs where id = (select id from m)), null, 'and starts when we open');
rollback to savepoint night;
select public.t_online(5, (select lat from public.depots where id = 'washhq'), (select lng from public.depots where id = 'washhq'));
select public.dispatch_tick();
select is((select leg || ' ' || right(driver_id::text, 1) from public.job_offers where job_id = (select id from m) and state = 'open'), 'return 5', 'the driver at WashHQ is offered the ride home');
create temporary table ro as select public.t_offer((select id from m)) as id;
grant select on ro to authenticated;
select public.t_as(5);
select ok((public.accept_offer((select id from ro)) ->> 'ok')::boolean, 'and takes it');
select public.t_server();
select is((select assigned_driver_id from public.stops where order_id = (select id from mord) and kind = 'laundry_return'), public.t_user(5), 'so the return is theirs');
select is(public.dispatch_tick(), 0, 'and nobody else is asked');

-- ── A driver already on a route ────────────────────────────
-- Driver 7 has a scheduled stop today, down the street.
select public.t_scheduled('b5700000-0000-4000-8000-000000000001');
update public.stops set assigned_driver_id = public.t_user(7), service_date = (now() at time zone 'America/Los_Angeles')::date, seq = 1, lat = 33.640, lng = -117.870 where order_id = 'b5700000-0000-4000-8000-000000000001' and kind = 'laundry_pickup';
update public.stops set assigned_driver_id = public.t_user(7), service_date = (now() at time zone 'America/Los_Angeles')::date, seq = 2, lat = 33.641, lng = -117.870 where order_id = 'b5700000-0000-4000-8000-000000000001' and kind = 'laundry_return';
delete from public.driver_locations;
select public.t_online(7, 33.600, -117.87);  -- 1.4 miles back, but driving past
select public.t_online(6, 33.606, -117.87);  -- closer, but free, so it's a whole trip
create temporary table r as select id from public.t_open(p_request => 'c5500000-0000-4000-8000-000000000004');
update public.jobs set state = 'delivered' where id = (select id from m);
select public.confirm_job_hold((select id from r));
select public.dispatch_tick();
select is(public.t_offer_to((select id from r)), 7, 'the driver passing the street beats the closer one');
select ok((select on_route from public.job_offers where job_id = (select id from r) and state = 'open'), 'and is told it''s added to their route');
create temporary table rx as select public.t_offer((select id from r)) as id;
grant select on rx to authenticated;
select public.t_as(7);
select ok((public.accept_offer((select id from rx)) ->> 'ok')::boolean, 'a driver with stops today can take it');
select public.t_server();
select is((select s.seq from public.stops s join public.jobs j on j.order_id = s.order_id where j.id = (select id from r) and s.kind = 'laundry_pickup'), 3, 'and it joins the end of their line');
select ok(private.drive_miles(33.62, -117.87, 33.62, -117.87) < 0.001, 'no distance is no distance');
select is(private.trip_pay(10, 3, false), 800, '$2.50 + $3.50 + $1.20 is under the $8 minimum');
select is(private.trip_pay(40, 10, false), 2050, '$2.50 + $14 + $4');
select is(private.trip_pay(40, 10, true), 2350, 'and $3 more at night');

select results_eq($$ select jobname::text collate "default", schedule::text collate "default" from cron.job where jobname in ('dispatch-tick', 'trim-cron-log') order by 1 $$, $$ values ('dispatch-tick', '5 seconds'), ('trim-cron-log', '20 9 * * *') $$, 'the search runs every 5 seconds, and its log is trimmed');

select * from finish();
rollback;
