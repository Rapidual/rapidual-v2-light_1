-- pgTAP for migration 0071. Local database only.

begin;
select plan(11);

select is(
  (select (value ->> 'enabled') from public.app_settings where key = 'routing_insertion'),
  'false',
  'insertion ranking stays off'
);
select is(public.routing_insertion_enabled(), false, 'the flag function agrees');
select has_table('public', 'route_plans', 'route_plans exists');
select has_table('public', 'route_plan_stops', 'route_plan_stops exists');
select is(
  (select relrowsecurity from pg_class where relname = 'route_plans'),
  true,
  'route_plans uses RLS'
);
select is(public.washhq_confirmed(), false, 'placeholder WashHQ still hides customer miles');
select is(
  (select is_placeholder from public.depots where id = 'washhq'),
  true,
  'WashHQ is still the Irvine placeholder'
);

insert into public.route_plans (
  driver_id, service_date, depot_lat, depot_lng, depot_placeholder, matrix_source,
  distance_m, duration_s, drive_s, service_s, wait_s, late_stops, on_time_stops, feasible
) values (
  'a5000000-0000-4000-8000-000000000001', '2026-12-28', 33.6846, -117.8510, true, 'fallback',
  1000, 600, 400, 200, 0, 0, 2, true
);
select is((select count(*)::int from public.route_plans), 1, 'a plan can be stored');

\ir 0071_rollback_body.sqlinc
select hasnt_table('public', 'route_plans', 'rolls back');
\ir 0071_apply_body.sqlinc
select has_table('public', 'route_plans', 'and applies again');
select is(public.routing_insertion_enabled(), false, 'insertion stays off after a second apply');

select * from finish();
rollback;
