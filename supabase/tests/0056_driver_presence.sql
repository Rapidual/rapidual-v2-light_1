-- pgTAP for migration 0056. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

select public.t_as(4);
set local role authenticated;
select is(public.heartbeat(33.62, -117.87), false, 'offline drivers have no position');
select lives_ok($$ select public.go_online() $$, 'online');
select is(public.heartbeat(33.62, -117.87, 90, 5), true, 'now they do');
select is(public.heartbeat(33.63, -117.88), true, 'and it moves');
select results_eq($$ select lat, lng from public.driver_locations $$, $$ values (33.63::float8, -117.88::float8) $$, 'one row, the latest');
select throws_ok($$ insert into public.driver_locations (driver_id, spot, lat, lng) values (auth.uid(), 'POINT(0 0)', 0, 0) $$, '42501', null, 'only heartbeat writes it');
select throws_ok($$ select public.heartbeat(133, 0) $$, '23514', null, 'and it has to be on Earth');
reset role;
select public.t_as(5);
set local role authenticated;
select is((select count(*)::int from public.driver_locations), 0, 'another driver can''t see it');
select throws_ok($$ select public.dispatch_tick() $$, '42501', null, 'or run dispatch');
reset role;
select public.t_as(1);
set local role authenticated;
select is((select count(*)::int from public.driver_locations), 0, 'nor can a customer');
select throws_ok($$ select public.go_online() $$, '42501', 'Only a driver can go online', 'who can''t go online');
reset role;
select public.t_as(3);
set local role authenticated;
select is((select count(*)::int from public.driver_locations), 1, 'an admin can');
reset role;

-- Past midnight.
select public.t_as(4);
update public.driver_shifts set started_at = now() - interval '26 hours' where driver_id = public.t_user(4);
create temporary table before as select started_at from public.driver_shifts where driver_id = public.t_user(4) and ended_at is null;
grant select on before to authenticated;
set local role authenticated;
select is(public.go_online(), (select started_at from before), 'a driver still working at midnight keeps the same shift');
reset role;
update public.driver_locations set seen_at = now() - interval '20 minutes' where driver_id = public.t_user(4);
set local role authenticated;
select isnt(public.go_online(), (select started_at from before), 'one who left the app open overnight gets a new one');
reset role;
select is((select count(*)::int from public.driver_shifts where driver_id = public.t_user(4) and ended_at is not null and ended_at < now() and ended_at - started_at <= interval '24 hours'), 1, 'and the old one ended with its day');
select is((select count(*)::int from public.driver_locations where driver_id = public.t_user(4)), 0, 'ending a shift deletes the position');

select public.t_as(4);
set local role authenticated;
select public.heartbeat(33.62, -117.87);
select public.go_offline();
select is((select count(*)::int from public.driver_locations), 0, 'going offline deletes it');
select is(public.heartbeat(33.62, -117.87), false, 'and a late signal doesn''t bring it back');
reset role;

select * from finish();
rollback;
