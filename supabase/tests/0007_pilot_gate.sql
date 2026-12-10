-- pgTAP for the pilot ZIP gate. Local database only.

begin;
select plan(22);

select ok(
  (select pg_get_constraintdef(oid) from pg_constraint where conname = 'addresses_zip_format')
    like '%^[0-9]{5}$%',
  'addresses.zip checks ^[0-9]{5}$'
);

select is(
  (select count(*)::int from public.service_area_zips where active),
  21,
  '21 active pilot ZIPs are seeded'
);

select ok(
  (select array_agg(zip order by zip) from public.service_area_zips where active)
    = array['92602','92603','92604','92606','92612','92614','92617','92618','92620','92625','92626','92627','92646','92647','92648','92649','92657','92660','92661','92662','92663']::text[],
  'seeded ZIPs match the residential allowlist'
);

select ok(
  not exists (select 1 from public.service_area_zips where zip in ('92628', '92615', '92701', '90210')),
  'PO-box and non-pilot ZIPs are not seeded'
);

select ok(
  has_column_privilege('service_role', 'public.addresses', 'verified_source', 'SELECT'),
  'service_role can read addresses.verified_source'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'authenticated', 'authenticated', 'pilot-a@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Pilot A"}', now(), now(),
  '', '', '', '', false, false
);

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true) as sub \gset
select set_config('request.jwt.claim.role', 'authenticated', true) as role \gset
set local role authenticated;

do $$
declare z text;
begin
  foreach z in array array[
    '92602','92603','92604','92606','92612','92614','92617','92618','92620',
    '92625','92626','92627','92646','92647','92648','92649','92657',
    '92660','92661','92662','92663'
  ]::text[]
  loop
    insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source)
    values (auth.uid(), 'Home', '1 Pilot ' || z, 'Irvine', 'CA', z, 33.6846, -117.8265, 'mapbox_search');
  end loop;
end $$;

select is(
  (select count(*)::int from public.addresses where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  21,
  'each of the 21 pilot ZIPs can be saved'
);

select throws_ok(
  $$ insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source)
     values (auth.uid(), 'Home', '9 Out St', 'Santa Ana', 'CA', '92701', 33.75, -117.87, 'mapbox_search') $$,
  '23514',
  'Address ZIP is outside the pilot service area',
  'a non-pilot ZIP cannot be saved'
);

insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source)
values (auth.uid(), 'Home', 'ZIP plus 4', 'Newport Beach', 'CA', '92660-1234', 33.6189, -117.9289, 'mapbox_search');

insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source)
values (auth.uid(), 'Home', 'ZIP padded', 'Irvine', 'CA', ' 92618 ', 33.6846, -117.8265, 'mapbox_search');

select is(
  (select zip from public.addresses where line1 = 'ZIP plus 4'),
  '92660',
  'ZIP+4 is stored as five digits'
);

select is(
  (select zip from public.addresses where line1 = 'ZIP padded'),
  '92618',
  'surrounding space is stripped before storage'
);

select throws_ok(
  $$ update public.addresses set zip = '90210' where line1 = 'ZIP padded' $$,
  '23514',
  'Address ZIP is outside the pilot service area',
  'updating a saved address to a non-pilot ZIP is rejected'
);

select throws_ok(
  $$ insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source)
     values (auth.uid(), 'Home', 'Far away', 'Irvine', 'CA', '92618', 40.7128, -74.0060, 'mapbox_search') $$,
  '23514',
  'Pickup coordinates are outside the Orange County pilot',
  'a pilot ZIP with coordinates outside Orange County is rejected'
);

select throws_ok(
  $$ insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source)
     values (auth.uid(), 'Home', 'PO Box 15', 'Irvine', 'CA', '92618', 33.6846, -117.8265, 'mapbox_search') $$,
  '23514',
  'PO boxes cannot be a pickup address',
  'a PO box cannot be a pickup address'
);

select throws_ok(
  $$ insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng)
     values (auth.uid(), 'Home', 'Unverified', 'Irvine', 'CA', '92612', 33.6846, -117.8265) $$,
  '23514',
  'A pickup address must be verified with Mapbox',
  'authenticated inserts must record mapbox_search'
);

select is(
  (select count(*)::int from public.available_pickup_days(
    (select id from public.addresses where line1 = '1 Pilot 92618'), 6)),
  24,
  'an unmapped ZIP gets 6 default days and 4 windows each'
);

select ok(
  (select bool_and(schedule_source = 'default'
     and extract(dow from service_date)::int between 1 and 6)
   from public.available_pickup_days(
    (select id from public.addresses where line1 = '1 Pilot 92618'), 6)),
  'default pickup days are Monday through Saturday from the server table'
);

select ok(
  not exists (select 1 from public.pickup_schedule_defaults where weekday = 0),
  'Sunday is not in the default pickup schedule'
);

reset role;
update public.service_area_zips set route_id = 'oc-irvine-north' where zip = '92618';
set local role authenticated;

select ok(
  (select bool_and(schedule_source = 'route' and extract(dow from service_date)::int = 2)
   from public.available_pickup_days(
    (select id from public.addresses where line1 = '1 Pilot 92618'), 4)),
  'a ZIP linked to a route uses that route service day'
);

reset role;
update public.service_area_zips set route_id = null where zip = '92618';
set local role authenticated;

select lives_ok(
  $$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
     select auth.uid(), id, '2026-08-01T15:00:00Z', 1
     from public.addresses where line1 = '1 Pilot 92618' $$,
  'an in-area address can be booked'
);

select is(
  (select s.lat = a.lat and s.lng = a.lng
   from public.stops s
   join public.orders o on o.id = s.order_id
   join public.addresses a on a.id = o.address_id
   where a.line1 = '1 Pilot 92618' and s.kind = 'laundry_pickup'),
  true,
  'the laundry stop uses the saved address coordinates'
);

select throws_ok(
  $$ insert into public.orders (user_id, scheduled_for, bag_count)
     values (auth.uid(), '2026-08-02T15:00:00Z', 1) $$,
  '23514',
  'A pickup address in the pilot service area is required',
  'an order without an address cannot be booked'
);

reset role;
update public.service_area_zips set active = false where zip = '92618';
select set_config('request.jwt.claim.role', 'authenticated', true) as role \gset
set local role authenticated;

select throws_ok(
  $$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
     select auth.uid(), id, '2026-08-03T15:00:00Z', 1
     from public.addresses where line1 = '1 Pilot 92618' $$,
  '23514',
  'This address is not in the Rapidual service area',
  'deactivating a ZIP blocks new orders for that address'
);

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', '', true) as sub \gset
select set_config('request.jwt.claim.role', 'anon', true) as role \gset
set local role anon;

select throws_ok(
  $$ insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source)
     values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Home', 'Anon St', 'Irvine', 'CA', '92612', 33.6846, -117.8265, 'mapbox_search') $$,
  '42501',
  'new row violates row-level security policy for table "addresses"',
  'anon cannot insert addresses'
);

select * from finish();
rollback;
