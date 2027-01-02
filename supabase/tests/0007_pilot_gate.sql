-- pgTAP for the pilot ZIP gate. Local database only.

begin;
select plan(31);
\ir 0152_rollback_body.sqlinc
-- 0045 closes real dates. This file books near today, so it starts with none.
delete from public.app_settings where key = 'closed_dates';

create function pg_temp.pilot_slot(p_dow int, p_extra_weeks int default 0)
returns timestamptz
language sql
stable
as $$
  with la as (
    select (now() at time zone 'America/Los_Angeles') as local_now
  ),
  first_day as (
    select local_now,
           local_now::date + ((p_dow - extract(dow from local_now)::int + 7) % 7) as day
    from la
  ),
  upcoming as (
    select case
      when day > local_now::date
        or (day = local_now::date and local_now::time < time '08:00')
      then day
      else day + 7
    end as day
    from first_day
  )
  select ((day + (p_extra_weeks * 7) + time '08:00') at time zone 'America/Los_Angeles')
  from upcoming
$$;

create function pg_temp.pilot_today_slot()
returns timestamptz
language sql
stable
as $$
  with la as (
    select (now() at time zone 'America/Los_Angeles') as local_now
  ),
  wins as (
    select (elem ->> 'start')::time as start_at,
           (elem ->> 'end')::time as end_at,
           coalesce((elem ->> 'sort')::int, 0) as sort
    from public.app_settings,
         jsonb_array_elements(value -> 'windows') elem
    where key = 'pickup_windows'
  ),
  upcoming_start as (
    select la.local_now::date + w.start_at as slot
    from la
    join wins w on (la.local_now::date + w.start_at) > la.local_now
    order by w.sort
    limit 1
  ),
  inside as (
    select la.local_now + interval '1 minute' as slot
    from la
    join wins w
      on la.local_now::time >= w.start_at
     and (la.local_now + interval '1 minute')::time < w.end_at
    order by w.sort
    limit 1
  )
  select (coalesce(
    (select slot from upcoming_start),
    (select slot from inside)
  ) at time zone 'America/Los_Angeles')
$$;

create function pg_temp.pilot_past_slot(p_dow int)
returns timestamptz
language sql
stable
as $$
  select ((
    ((now() at time zone 'America/Los_Angeles')::date - 14)
    + ((p_dow - extract(dow from ((now() at time zone 'America/Los_Angeles')::date - 14))::int + 7) % 7)
    + time '08:00'
  ) at time zone 'America/Los_Angeles')
$$;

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

select ok(
  not exists (select 1 from public.service_area_zips where active and route_id is null),
  'every active pilot ZIP is assigned to a route'
);

select is(
  (select count(*)::int from public.available_pickup_days(
    (select id from public.addresses where line1 = '1 Pilot 92618'), 6)),
  18,
  'six route days each have the three windows from app_settings'
);

select ok(
  (select bool_and(schedule_source = 'route' and extract(dow from service_date)::int = 2)
   from public.available_pickup_days(
    (select id from public.addresses where line1 = '1 Pilot 92618'), 6)),
  'Irvine uses the Irvine route service day'
);

select lives_ok(
  format(
    $$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
       select auth.uid(), id, %L, 1
       from public.addresses where line1 = '1 Pilot 92618' $$,
    pg_temp.pilot_slot(2, 0)
  ),
  'an in-area address can be booked on its route day'
);

select is(
  (select o.route_id from public.orders o
   join public.addresses a on a.id = o.address_id
   where a.line1 = '1 Pilot 92618'),
  'oc-irvine-north',
  'the order gets the ZIP route, which 0005 copies onto the stops'
);

select throws_ok(
  format(
    $$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
       select auth.uid(), id, %L, 1
       from public.addresses where line1 = '1 Pilot 92618' $$,
    pg_temp.pilot_slot(3, 1)
  ),
  '23514',
  'That pickup day is not on this route',
  'a laundry order on a non-service day is rejected'
);

select lives_ok(
  $$ insert into public.addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source)
     values (auth.uid(), 'Home', '1 HB St', 'Huntington Beach', 'CA', '92649', 33.66, -117.99, 'mapbox_search') $$,
  'Huntington Beach can be saved'
);

select lives_ok(
  format(
    $$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
       select auth.uid(), id, %L, 1
       from public.addresses where line1 = '1 HB St' $$,
    pg_temp.pilot_slot(3, 0)
  ),
  'an HB laundry order on Wednesday is accepted'
);

reset role;
select lives_ok(
  $$ insert into public.retail_orders (user_id, status, subtotal_cents, created_at)
     values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'paid', 1000, '2026-08-05T15:00:00Z') $$,
  'a retail order on a non-service day is accepted'
);
set local role authenticated;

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

select throws_ok(
  format(
    $$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
       select auth.uid(), id, %L, 1
       from public.addresses where line1 = '1 Pilot 92618' $$,
    pg_temp.pilot_past_slot(2)
  ),
  '23514',
  'That pickup date is in the past',
  'a laundry pickup dated before today in Los Angeles is rejected'
);

select lives_ok(
  format(
    $$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
       select auth.uid(), id, %L, 1
       from public.addresses where line1 = '1 Pilot 92618' $$,
    pg_temp.pilot_slot(2, 1)
  ),
  'a future laundry day on the route is accepted'
);

reset role;
update public.routes
set service_day = extract(dow from (now() at time zone 'America/Los_Angeles'))::int
where id = 'oc-irvine-north';
-- 0043 closes weekends and evenings. This test is about booking today, so CI
-- has to pass on a Saturday night too: one all-day window, every day.
create temporary table saved_hours as select value from public.app_settings where key = 'pickup_windows';
update public.app_settings
set value = (value - 'days') || '{"windows":[{"start":"00:00","end":"24:00","label":"All day","sort":1}]}'
where key = 'pickup_windows';
set local role authenticated;

select lives_ok(
  format(
    $$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
       select auth.uid(), id, %L, 1
       from public.addresses where line1 = '1 Pilot 92618' $$,
    pg_temp.pilot_today_slot()
  ),
  'a laundry pickup today, in a window that has not passed, is accepted'
);

reset role;
update public.routes set service_day = 2 where id = 'oc-irvine-north';
update public.app_settings set value = (select value from saved_hours) where key = 'pickup_windows';
set local role authenticated;

reset role;
update public.service_area_zips set active = false where zip = '92618';
select set_config('request.jwt.claim.role', 'authenticated', true) as role \gset
set local role authenticated;

select lives_ok(
  $$ update public.stops set status = 'enroute'
     where order_id = (
       select o.id from public.orders o
       join public.addresses a on a.id = o.address_id
       where a.line1 = '1 Pilot 92618'
       limit 1
     ) and kind = 'laundry_pickup' $$,
  'deactivating a ZIP does not freeze an existing stop'
);

select throws_ok(
  $$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
     select auth.uid(), id, '2026-08-03T15:00:00Z', 1
     from public.addresses where line1 = '1 Pilot 92618' $$,
  '23514',
  'This address is not in the Rapidual service area',
  'deactivating a ZIP blocks new orders for that address'
);

reset role;
select id as pilot_address from public.addresses where line1 = '1 Pilot 92618' \gset
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'authenticated', 'authenticated', 'pilot-b@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Pilot B"}', now(), now(),
  '', '', '', '', false, false
);
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true) as sub \gset
select set_config('request.jwt.claim.role', 'authenticated', true) as role \gset
set local role authenticated;

select throws_ok(
  format(
    'insert into public.orders (user_id, address_id, scheduled_for, bag_count) values (%L, %L, %L, 1)',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    :'pilot_address',
    '2026-08-04T15:00:00Z'
  ),
  '42501',
  'You can only book your own address',
  'an order cannot use another member address'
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
  'permission denied for table addresses',
  'anon cannot insert addresses'
);

select * from finish();
rollback;
