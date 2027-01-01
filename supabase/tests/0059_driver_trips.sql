-- pgTAP for migration 0059. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
select pg_advisory_xact_lock(hashtextextended('dispatch_tick', 0));
delete from public.driver_locations;
update public.app_settings set value = value || '{"enabled": true, "driver_offers": "off"}' where key = 'on_demand';

select public.t_as(4);
select is(public.can_take_offers(), false, 'offers are off for everyone');
update public.app_settings set value = value || jsonb_build_object('driver_offers', 'test', 'offer_drivers', jsonb_build_array(public.t_user(4))) where key = 'on_demand';
select is(public.can_take_offers(), true, 'on for a driver named in the test');
select public.t_as(5);
select is(public.can_take_offers(), false, 'and nobody else');
select public.t_as(1);
select is(public.can_take_offers(), false, 'least of all a customer');

create function public.t_take(p_request uuid) returns uuid language plpgsql as $$
declare v uuid;
begin
  perform public.t_server();
  v := (public.t_open(p_request => p_request)).id;
  perform public.confirm_job_hold(v);
  perform public.t_as(4);
  perform public.go_online();
  perform public.heartbeat(33.6201, -117.8701);
  perform public.t_server();
  perform public.dispatch_tick();
  perform public.t_as(4);
  perform public.accept_offer((select id from public.job_offers where job_id = v and state = 'open'));
  return v;
end $$;

create temporary table j as select public.t_take('c5500000-0000-4000-8000-000000000001') as id;
grant select on j to authenticated;
set local role authenticated;
select results_eq($$ select leg, state::text, handoff, wait_seconds_left from public.my_trips() $$, $$ values ('pickup'::text, 'accepted'::text, 'leave_at_door'::text, null::int) $$, 'the driver sees the trip they took');
select is((select count(*)::int from public.jobs), 0, 'and still can''t read the jobs table');
select throws_ok($$ select public.no_bags_at_door((select id from j)) $$, 'P0001', 'Say you''re here first', 'no waiting fee before arriving');
select public.arrive_at_job((select id from j));
select ok((select wait_seconds_left between 295 and 300 from public.my_trips()), 'five minutes to wait');
select throws_ok($$ select public.no_bags_at_door((select id from j)) $$, 'P0001', 'Give them a little longer', 'all of it');
reset role;
select public.t_as(5);
set local role authenticated;
select is((select count(*)::int from public.my_trips()), 0, 'another driver sees nothing');
select throws_ok($$ select public.no_bags_at_door((select id from j)) $$, '42501', 'That job isn''t yours', 'and can''t end it');
reset role;
update public.jobs set arrived_at = now() - interval '5 minutes' where id = (select id from j);
select public.t_as(4);
set local role authenticated;
select is(public.no_bags_at_door((select id from j)), 1000, 'after five minutes, the $10 waiting fee');
reset role;
select is((select state::text || ' ' || cancel_fee_cents from public.jobs where id = (select id from j)), 'canceled 1000', 'the pickup ends');
select is((select count(*)::int from public.orders where user_id = public.t_user(1)), 0, 'with no order left on the route');

-- An arrival the phone couldn't back up.
create temporary table k as select public.t_take('c5500000-0000-4000-8000-000000000002') as id;
grant select on k to authenticated;
update public.driver_locations set lat = 33.7, spot = extensions.st_setsrid(extensions.st_makepoint(-117.87, 33.7), 4326)::extensions.geography where driver_id = public.t_user(4);
set local role authenticated;
select is(public.arrive_at_job((select id from k), 'GPS is off in the garage'), 'arrived', 'a reason gets them through');
reset role;
update public.jobs set arrived_at = now() - interval '5 minutes' where id = (select id from k);
set local role authenticated;
select throws_ok($$ select public.no_bags_at_door((select id from k)) $$, 'P0001', 'Call support to close this one', 'but doesn''t charge anyone');
reset role;

select * from finish();
rollback;
