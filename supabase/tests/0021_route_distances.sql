-- pgTAP for migration 0021. Local database only.
-- SYNTHETIC TEST DATA. Coordinates below are fixtures, not a WashHQ address.

begin;
select plan(42);

select is(
  public.stops_have_coord_source(),
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'stops' and column_name = 'coord_source'
  ),
  'coord_source presence matches information_schema'
);

select is(
  (select is_nullable from information_schema.columns
   where table_schema = 'public' and table_name = 'route_day_distances' and column_name = 'combined_m'),
  'YES',
  'combined_m is nullable so a failed day is not stored as 0'
);

select has_column('public', 'route_day_distances', 'depot_lat', 'depot_lat snapshot exists');
select has_column('public', 'route_day_distances', 'depot_lng', 'depot_lng snapshot exists');
select has_column('public', 'route_day_distances', 'stops_hash', 'stops_hash exists');
select has_column('public', 'route_day_distances', 'stops_excluded', 'stops_excluded exists');
select has_column('public', 'route_day_distances', 'status', 'status exists');
select has_column('public', 'route_day_distances', 'error', 'error exists');
select has_table('public', 'route_day_legs', 'route_day_legs exists');

select is(
  (select column_default from information_schema.columns
   where table_schema = 'public' and table_name = 'route_day_distances' and column_name = 'status'),
  '''ok''::text',
  'status defaults to ok'
);

select is(
  (select value from public.impact_factors where key = 'co2_g_per_vehicle_mile'),
  400::numeric,
  'CO2 factor stays the 0006 EPA 400 g/mile assumption'
);
select is(
  (select source_url from public.impact_factors where key = 'co2_g_per_vehicle_mile'),
  'https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle',
  'CO2 factor keeps the EPA source link'
);

select ok(
  (select relrowsecurity from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'route_day_legs'),
  'route_day_legs has row level security'
);
select ok(
  has_table_privilege('service_role', 'public.route_day_legs', 'INSERT'),
  'service_role can insert route legs'
);
select ok(
  has_table_privilege('service_role', 'public.route_day_distances', 'UPDATE'),
  'service_role can update distances'
);
select ok(
  not has_table_privilege('authenticated', 'public.route_day_legs', 'INSERT'),
  'authenticated cannot insert route legs'
);
select ok(
  not has_table_privilege('authenticated', 'public.route_day_distances', 'INSERT'),
  'authenticated cannot insert distances'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'route_day_legs' and policyname = 'admin reads route legs'
  ),
  'admin read policy exists on route legs'
);

select is(
  (select confdeltype::text from pg_constraint where conname = 'route_day_distances_driver_id_fkey'),
  'r',
  'B-25: route_day_distances.driver_id is ON DELETE RESTRICT'
);
select is(
  (select confdeltype::text from pg_constraint where conname = 'route_day_legs_driver_fk'),
  'r',
  'B-25: route_day_legs.driver_id is ON DELETE RESTRICT'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  '44444444-4444-4444-8444-444444444444',
  'authenticated', 'authenticated', 'distance-driver@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Distance Driver"}', now(), now(),
  '', '', '', '', false, false
);

-- SYNTHETIC TEST DATA depot snapshot (11.11, 22.22). Not WashHQ.
insert into public.route_day_distances (
  driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
  stops_with_coords, stops_total, stops_excluded, depot_lat, depot_lng, stops_hash
) values (
  '44444444-4444-4444-8444-444444444444', '2026-07-01', 1000, 800, 700,
  2, 3, 0, 11.11, 22.22, 'hash-ok'
);

select is(
  (select status from public.route_day_distances
   where driver_id = '44444444-4444-4444-8444-444444444444' and service_date = '2026-07-01'),
  'ok',
  'an insert without status is ok'
);

insert into public.route_day_distances (
  driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
  stops_with_coords, stops_total, status, error
) values (
  '44444444-4444-4444-8444-444444444444', '2026-07-02', null, null, null,
  0, 1, 'failed', 'NoRoute'
);

select is(
  (select error from public.route_day_distances
   where driver_id = '44444444-4444-4444-8444-444444444444' and service_date = '2026-07-02'),
  'NoRoute',
  'a failed day records the error and null meters'
);

select throws_ok(
  $$ insert into public.route_day_distances (
       driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
       stops_with_coords, stops_total, status, error
     ) values (
       '44444444-4444-4444-8444-444444444444', '2026-07-03', 0, 0, 0,
       0, 1, 'failed', 'NoRoute'
     ) $$,
  '23514',
  'new row for relation "route_day_distances" violates check constraint "route_day_distances_status_shape"',
  'a failed day cannot store zero meters'
);

select throws_ok(
  $$ insert into public.route_day_distances (
       driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
       stops_with_coords, stops_total, status
     ) values (
       '44444444-4444-4444-8444-444444444444', '2026-07-04', null, 1, 1,
       1, 1, 'ok'
     ) $$,
  '23514',
  'new row for relation "route_day_distances" violates check constraint "route_day_distances_status_shape"',
  'an ok day cannot omit a distance'
);

select throws_ok(
  $$ insert into public.route_day_distances (
       driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
       stops_with_coords, stops_total, status
     ) values (
       '44444444-4444-4444-8444-444444444444', '2026-07-05', 1, 1, 1,
       1, 1, 'pending'
     ) $$,
  '23514',
  'new row for relation "route_day_distances" violates check constraint "route_day_distances_status_check"',
  'status is ok or failed'
);

select throws_ok(
  $$ insert into public.route_day_distances (
       driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
       stops_with_coords, stops_total, depot_lat
     ) values (
       '44444444-4444-4444-8444-444444444444', '2026-07-06', 1, 1, 1,
       1, 1, 11.11
     ) $$,
  '23514',
  'new row for relation "route_day_distances" violates check constraint "route_day_distances_depot_pair"',
  'a depot snapshot sets both coordinates'
);

insert into public.route_day_legs (
  driver_id, service_date, route_kind, leg_index, from_stop_id, to_stop_id, meters, seconds, is_empty_leg
) values (
  '44444444-4444-4444-8444-444444444444', '2026-07-01', 'combined', 0, null, null, 1000, 60, true
);

select is(
  (select is_empty_leg from public.route_day_legs
   where driver_id = '44444444-4444-4444-8444-444444444444'
     and service_date = '2026-07-01' and route_kind = 'combined' and leg_index = 0),
  true,
  'a leg stores is_empty_leg'
);

select throws_ok(
  $$ insert into public.route_day_legs (
       driver_id, service_date, route_kind, leg_index, meters, seconds, is_empty_leg
     ) values (
       '44444444-4444-4444-8444-444444444444', '2026-07-01', 'walking', 1, 1, 1, false
     ) $$,
  '23514',
  'new row for relation "route_day_legs" violates check constraint "route_day_legs_kind_check"',
  'route_kind is combined, laundry, or retail'
);

select throws_ok(
  $$ insert into public.route_day_legs (
       driver_id, service_date, route_kind, leg_index, meters, seconds, is_empty_leg
     ) values (
       '44444444-4444-4444-8444-444444444444', '2026-07-01', 'combined', 2, -1, 1, false
     ) $$,
  '23514',
  'new row for relation "route_day_legs" violates check constraint "route_day_legs_meters_check"',
  'leg meters cannot be negative'
);

insert into public.route_day_distances (
  driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
  stops_with_coords, stops_total, stops_excluded, status, error
) values (
  '44444444-4444-4444-8444-444444444444', '2026-07-01', 2500, 800, 700,
  2, 3, 1, 'ok', null
) on conflict (driver_id, service_date) do update set
  combined_m = excluded.combined_m,
  computed_at = now();

select is(
  (select combined_m from public.route_day_distances
   where driver_id = '44444444-4444-4444-8444-444444444444' and service_date = '2026-07-01'),
  2500,
  'upsert on driver_id and service_date replaces the measurement'
);

select throws_ok(
  $$ delete from public.profiles where id = '44444444-4444-4444-8444-444444444444' $$,
  '23503',
  'update or delete on table "profiles" violates foreign key constraint "route_day_legs_driver_fk" on table "route_day_legs"',
  'B-25: deleting a driver is rejected while distance history exists'
);
select is(
  (select count(*)::int from public.route_day_distances
   where driver_id = '44444444-4444-4444-8444-444444444444'),
  2,
  'B-25: distance rows remain after the rejected driver delete'
);

delete from public.route_day_distances
where driver_id = '44444444-4444-4444-8444-444444444444' and service_date = '2026-07-01';

select is(
  (select count(*)::int from public.route_day_legs
   where driver_id = '44444444-4444-4444-8444-444444444444' and service_date = '2026-07-01'),
  0,
  'deleting a distance row removes its legs'
);

-- SYNTHETIC TEST DATA depot point so mileage can be read. Not a WashHQ address.
update public.depots set lat = 11.11, lng = 22.22, address_line = 'fixture only' where id = 'washhq';

select ok(
  public.impact_day_saved_m('44444444-4444-4444-8444-444444444444', '2026-07-02') is null,
  'B-78: a failed day is not a measured zero'
);

insert into public.route_day_distances (
  driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
  stops_with_coords, stops_total, stops_excluded, status
) values (
  '44444444-4444-4444-8444-444444444444', '2026-07-08', 5000, 1000, 1000,
  2, 2, 0, 'ok'
);

select is(
  public.impact_day_saved_m('44444444-4444-4444-8444-444444444444', '2026-07-08'),
  -3000,
  'B-79: negative savings stay negative'
);

insert into public.route_day_distances (
  driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
  stops_with_coords, stops_total, stops_excluded, status
) values (
  '44444444-4444-4444-8444-444444444444', '2026-07-09', 100, 80, 70,
  1, 2, 1, 'partial'
);

select ok(
  public.impact_day_saved_m('44444444-4444-4444-8444-444444444444', '2026-07-09') is null,
  'B-79: a partial day is excluded from measured totals'
);

update public.profiles
set is_driver = true, is_admin = true
where id = '44444444-4444-4444-8444-444444444444';

select is(
  (select count(*)::int from public.drivers where id = '44444444-4444-4444-8444-444444444444'),
  1,
  'B-80: a driver profile gets a drivers row'
);

update public.drivers
set deleted_at = now()
where id = '44444444-4444-4444-8444-444444444444';

select is(
  (
    select p.full_name
    from public.route_day_distances d
    join public.profiles p on p.id = d.driver_id
    where d.driver_id = '44444444-4444-4444-8444-444444444444'
      and d.service_date = '2026-07-02'
  ),
  'Distance Driver',
  'B-80: a soft-deleted driver still resolves on a distance row'
);

insert into public.orders (id, user_id, stage, bag_count, scheduled_for)
values (
  'd4444444-4444-4444-8444-444444444444',
  '44444444-4444-4444-8444-444444444444',
  'scheduled',
  1,
  '2026-07-10T15:00:00Z'
);

select throws_ok(
  $$ update public.stops
     set assigned_driver_id = '44444444-4444-4444-8444-444444444444'
     where order_id = 'd4444444-4444-4444-8444-444444444444'
       and kind = 'laundry_pickup' $$,
  'P0001',
  'That driver is no longer on the roster',
  'B-80: a soft-deleted driver cannot be assigned'
);

set local role authenticated;

select throws_ok(
  $$ insert into public.route_day_legs (
       driver_id, service_date, route_kind, leg_index, meters, seconds, is_empty_leg
     ) values (
       '44444444-4444-4444-8444-444444444444', '2026-07-02', 'combined', 0, 1, 1, false
     ) $$,
  '42501',
  'permission denied for table route_day_legs',
  'authenticated cannot write route legs'
);

select throws_ok(
  $$ select public.stops_have_coord_source() $$,
  '42501',
  'permission denied for function stops_have_coord_source',
  'clients cannot probe coord_source'
);

do $$
begin
  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '44444444-4444-4444-8444-444444444444', 'role', 'authenticated')::text,
    true
  );
end $$;

select is(
  (select count(*)::int from public.drivers where id = '44444444-4444-4444-8444-444444444444'),
  0,
  'B-80: roster RLS hides a soft-deleted driver'
);

select * from finish();
rollback;
