-- pgTAP for migration 0044. Local database only.
-- SYNTHETIC TEST DATA. Coordinates below are fixtures, not a WashHQ address.

begin;
select plan(56);

-- ── WashHQ is a temporary location until the real one is set ──
select is(
  (select address_line || ' ' || is_placeholder from public.depots where id = 'washhq'),
  'Irvine, CA 92614 true',
  'WashHQ starts as a temporary location in Irvine'
);
select ok(
  (select lat between 33.60 and 33.75 and lng between -117.95 and -117.75 from public.depots where id = 'washhq'),
  'with coordinates that driver routes can use'
);
select is(public.washhq_confirmed(), false, 'and it does not count as confirmed');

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
  2, 3, 0, 'ok', null
) on conflict (driver_id, service_date) do update set
  combined_m = excluded.combined_m,
  computed_at = now();

select is(
  (select combined_m from public.route_day_distances
   where driver_id = '44444444-4444-4444-8444-444444444444' and service_date = '2026-07-01'),
  2500,
  'upsert on driver_id and service_date replaces the measurement'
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
update public.depots set lat = 11.11, lng = 22.22, address_line = 'fixture only', is_placeholder = false where id = 'washhq';

select ok(
  public.impact_day_saved_m('44444444-4444-4444-8444-444444444444', '2026-07-02') is null,
  'a failed day is not a measured zero'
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
  'negative savings stay negative'
);
update public.depots set is_placeholder = true where id = 'washhq';
select ok(
  public.impact_day_saved_m('44444444-4444-4444-8444-444444444444', '2026-07-08') is null,
  'a measured day shows no miles while WashHQ is a temporary location'
);
update public.depots set is_placeholder = false where id = 'washhq';

insert into public.route_day_distances (
  driver_id, service_date, combined_m, laundry_only_m, retail_only_m,
  stops_with_coords, stops_total, stops_excluded, status
) values (
  '44444444-4444-4444-8444-444444444444', '2026-07-09', 100, 80, 70,
  1, 2, 1, 'partial'
);

select ok(
  public.impact_day_saved_m('44444444-4444-4444-8444-444444444444', '2026-07-09') is null,
  'a partial day is excluded from measured totals'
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

-- ── Who can read ───────────────────────────────────────────
select is((select count(*)::int from public.route_day_distances), 0, 'a member reads no distance rows');
reset role;
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claims', '', true);
update public.profiles set is_admin = true where id = '44444444-4444-4444-8444-444444444444';
do $$
begin
  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-8444-444444444444","role":"authenticated"}', true);
end $$;
set local role authenticated;
select ok((select count(*)::int from public.route_day_distances) > 0, 'an admin reads them');
reset role;
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claims', '', true);

-- ── A measured day outlives the driver ─────────────────────
delete from auth.users where id = '44444444-4444-4444-8444-444444444444';
select is((select count(*)::int from public.profiles where id = '44444444-4444-4444-8444-444444444444'), 0, 'a driver account can be deleted');
select ok((select count(*)::int from public.route_day_distances where driver_id = '44444444-4444-4444-8444-444444444444') > 0, 'and the measured miles stay');

-- ── Nightly job ────────────────────────────────────────────
delete from public.route_distance_job_runs;
update public.depots set lat = 33.6846, lng = -117.8510, address_line = 'Irvine, CA 92614', is_placeholder = true where id = 'washhq';
select is(public.route_distances_cron_tick('2026-07-01 07:30:00+00'), 'skipped', 'not 23:00 in Los Angeles in summer');
select is(public.route_distances_cron_tick('2026-07-01 06:30:00+00'), 'waiting_for_address', 'a temporary location is not an address, so nothing runs');
select is((select count(*)::int from public.route_distance_job_runs), 0, 'and nothing is written to look like a failure');
update public.depots set lat = 11.11, lng = 22.22, address_line = 'fixture only', is_placeholder = false where id = 'washhq';
delete from vault.secrets where name in ('route_distances_url', 'route_distances_secret');
select is(public.route_distances_cron_tick('2026-12-24 07:30:00+00'), 'failed', 'an address without the secrets is a failure');
select is((select reason from public.route_distance_job_runs), 'vault_secret_missing', 'that says why');
select vault.create_secret('http://127.0.0.1:9/compute-route-distances', 'route_distances_url');
select vault.create_secret('test-only-not-a-secret', 'route_distances_secret');
select is(public.route_distances_cron_tick('2026-12-24 07:30:00+00'), 'posted', 'with both it posts at 23:30 in winter');
select is(
  (select headers ->> 'x-route-signature' from net.http_request_queue order by id desc limit 1),
  (select encode(extensions.hmac(body, convert_to('test-only-not-a-secret', 'UTF8'), 'sha256'), 'hex') from net.http_request_queue order by id desc limit 1),
  'the signature covers the exact bytes that are sent'
);
select ok(
  (select headers::text || convert_from(body, 'UTF8') not like '%not-a-secret%' from net.http_request_queue order by id desc limit 1),
  'and the queued request does not hold the secret'
);
select is(has_function_privilege('authenticated', 'public.route_distances_cron_tick(timestamptz)', 'execute'), false, 'a member cannot start the job');

-- ── Rollback ───────────────────────────────────────────────
delete from public.route_day_distances;
update public.depots set is_placeholder = true where id = 'washhq';
\ir 0044_rollback_body.sqlinc
select ok((select lat is null and lng is null from public.depots where id = 'washhq'), 'the rollback clears a temporary location');
select ok(
  to_regclass('public.route_day_legs') is null and to_regclass('public.route_distance_job_runs') is null
  and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'route_day_distances' and column_name = 'status'),
  'the rollback removes what it added'
);
select is(
  (select confdeltype::text from pg_constraint where conrelid = 'public.route_day_distances'::regclass and contype = 'f'), 'c',
  'and puts back the 0006 cascade'
);
\ir 0044_apply_body.sqlinc
select ok(to_regclass('public.route_day_legs') is not null, 'and the migration applies again');
select is(public.washhq_confirmed(), false, 'with WashHQ back on the temporary location');

select * from finish();
rollback;
