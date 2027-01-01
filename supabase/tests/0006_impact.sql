-- pgTAP for migration 0006. Runs on the local database only (`supabase test db --local`).
-- The WashHQ coordinates used below are fixture points, not a real depot address.

begin;
select plan(21);

select ok(
  (select is_placeholder from public.depots where id = 'washhq'),
  'WashHQ starts on a temporary location, not a confirmed one'
);

-- Fixed members. Direct SQL, so payment locks that apply to JWTs do not fire.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'impact-a@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Member A"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'impact-b@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Member B"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'impact-d@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Driver D"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'impact-c@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Member C"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true where id = '33333333-3333-4333-8333-333333333333';

-- Scheduling provisions bags and stops. These ids keep bag tag prefixes distinct.
-- Counted orders are delivered. The extra A order is never counted. B's second
-- order is picked up on a laundry-only day and is not counted.
insert into public.orders (id, user_id, stage, bag_count, scheduled_for, counted_at) values
  ('a1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'delivered', 5, '2026-06-01T15:00:00Z', '2026-06-01T18:00:00Z'),
  ('a2222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'scheduled', 9, '2026-06-03T15:00:00Z', null),
  ('b1111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'delivered', 4, '2026-06-01T15:00:00Z', '2026-06-01T18:00:00Z'),
  ('b2222222-2222-4222-8222-222222222222', '22222222-2222-4222-8222-222222222222', 'picked_up', 3, '2026-06-02T15:00:00Z', null),
  ('d1111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 'delivered', 2, '2026-06-03T15:00:00Z', '2026-06-03T18:00:00Z');

insert into public.retail_orders (id, user_id, status, subtotal_cents) values
  ('c1111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'paid', 1299),
  ('e1111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 'paid', 500);

-- Put the provisioned laundry stops on driver D. A's return is an exception, so
-- it is not a completed stop. B's return stays unassigned and does not count.
update public.stops set
  assigned_driver_id = '33333333-3333-4333-8333-333333333333',
  service_date = '2026-06-01', seq = 1, status = 'completed',
  address_line = '1 Fixture St', lat = 33.75, lng = -117.87
where order_id = 'a1111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

update public.stops set
  assigned_driver_id = '33333333-3333-4333-8333-333333333333',
  service_date = '2026-06-01', seq = 5, status = 'exception', exception = 'no_show',
  address_line = '1 Fixture St', lat = 33.75, lng = -117.87
where order_id = 'a1111111-1111-4111-8111-111111111111' and kind = 'laundry_return';

update public.stops set
  assigned_driver_id = '33333333-3333-4333-8333-333333333333',
  service_date = '2026-06-01', seq = 2, status = 'completed',
  address_line = '2 Fixture St', lat = 33.76, lng = -117.86
where order_id = 'b1111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

update public.stops set
  assigned_driver_id = '33333333-3333-4333-8333-333333333333',
  service_date = '2026-06-02', seq = 1, status = 'completed',
  address_line = '2 Fixture St', lat = 33.76, lng = -117.86
where order_id = 'b2222222-2222-4222-8222-222222222222' and kind = 'laundry_pickup';

insert into public.stops (
  service_date, seq, kind, status, assigned_driver_id, retail_order_id, retailer_id,
  customer_name, address_line, lat, lng, completed_at
) values (
  '2026-06-01', 3, 'retail_store_pickup', 'completed', '33333333-3333-4333-8333-333333333333',
  'c1111111-1111-4111-8111-111111111111', 'target',
  'Target', '2201 E 17th St', 33.72, -117.84, '2026-06-01T16:20:00Z'
);

update public.stops set
  assigned_driver_id = '33333333-3333-4333-8333-333333333333',
  service_date = '2026-06-01', seq = 4, status = 'completed',
  address_line = '2 Fixture St', lat = 33.76, lng = -117.86,
  completed_at = '2026-06-01T17:00:00Z'
where retail_order_id = 'c1111111-1111-4111-8111-111111111111' and kind = 'retail_dropoff';

-- C has no retail_order_items, so provisioning creates only a retail_dropoff.
-- Completing that drop-off beside C's laundry pickup must not add a store stop,
-- and the day stays dual for miles.
update public.stops set
  assigned_driver_id = '33333333-3333-4333-8333-333333333333',
  service_date = '2026-06-03', seq = 1, status = 'completed',
  address_line = '3 Fixture St', lat = 33.74, lng = -117.85
where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

update public.stops set
  assigned_driver_id = '33333333-3333-4333-8333-333333333333',
  service_date = '2026-06-03', seq = 2, status = 'completed',
  address_line = '3 Fixture St', lat = 33.74, lng = -117.85,
  completed_at = '2026-06-03T17:00:00Z'
where retail_order_id = 'e1111111-1111-4111-8111-111111111111' and kind = 'retail_dropoff';

-- Fixture depot point so mileage math can run. Not a WashHQ address.
update public.depots set lat = 33.70, lng = -117.80, address_line = 'fixture only', is_placeholder = false where id = 'washhq';

insert into public.route_day_distances (
  driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total
) values (
  '33333333-3333-4333-8333-333333333333', '2026-06-01', 20000, 14000, 12000, 4, 5
);

select is((public.impact_for_user('11111111-1111-4111-8111-111111111111')->>'bags_washed')::int, 5, 'A washed 5 bags; the uncounted order is excluded');
select is((public.impact_for_user('22222222-2222-4222-8222-222222222222')->>'bags_washed')::int, 4, 'B washed 4 bags');
select is((public.impact_for_user('11111111-1111-4111-8111-111111111111')->>'store_stops_shared')::int, 1, 'A shared 1 store pickup; the retail drop-off, the exception, and the laundry-only day are excluded');
select is((public.impact_for_user('44444444-4444-4444-8444-444444444444')->>'store_stops_shared')::int, 0, 'a retail_dropoff alone contributes 0 store stops');
select is((public.impact_for_user('44444444-4444-4444-8444-444444444444')->>'dual_days')::int, 1, 'a retail_dropoff on a laundry day still counts as dual');
select is((public.impact_for_user('11111111-1111-4111-8111-111111111111')->>'miles_saved')::numeric, 0.93, 'A share of 6000 m is 1/4, 0.93 mi');
select is((public.impact_for_user('22222222-2222-4222-8222-222222222222')->>'miles_saved')::numeric, 2.80, 'B share of 6000 m is 3/4, 2.80 mi');
select is((public.impact_network('2026-06-01', '2026-06-02')->>'miles_saved')::numeric, 3.73, 'network miles are the unsplit 6000 m');
select is(
  (public.impact_for_user('11111111-1111-4111-8111-111111111111')->>'miles_saved')::numeric
    + (public.impact_for_user('22222222-2222-4222-8222-222222222222')->>'miles_saved')::numeric,
  (public.impact_network('2026-06-01', '2026-06-02')->>'miles_saved')::numeric,
  'member shares sum to the network total'
);
select is((public.impact_for_user('11111111-1111-4111-8111-111111111111')->>'co2_kg')::numeric, 0.37, 'A CO2 is miles times 0.4 kg');
select is(
  (public.impact_for_user('11111111-1111-4111-8111-111111111111')->'factor'->>'source_url'),
  'https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle',
  'CO2 factor cites the EPA passenger-vehicle page'
);

update public.impact_factors set value = 800 where key = 'co2_g_per_vehicle_mile';
select is((public.impact_for_user('11111111-1111-4111-8111-111111111111')->>'co2_kg')::numeric, 0.74, 'editing the factor changes CO2');
update public.impact_factors set value = 400 where key = 'co2_g_per_vehicle_mile';

select is(
  (public.impact_for_order('a1111111-1111-4111-8111-111111111111')->>'store_stops_shared')::int,
  1,
  'the counted order reports the one store pickup on its dual day'
);
select is(
  (public.impact_for_order('a1111111-1111-4111-8111-111111111111')->>'miles_saved')::numeric,
  0.93,
  'the counted order gets the one-stop share'
);

delete from public.route_day_distances;
select is(
  jsonb_typeof(public.impact_for_user('11111111-1111-4111-8111-111111111111')->'miles_saved'),
  'null',
  'a missing distance row is not measured'
);
select is((public.impact_for_user('11111111-1111-4111-8111-111111111111')->>'dual_days_pending_distance')::int, 1, 'a missing distance row leaves 1 day pending');

insert into public.route_day_distances (
  driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total
) values (
  '33333333-3333-4333-8333-333333333333', '2026-06-01', 20000, 14000, 12000, 4, 5
);
update public.depots set lat = null, lng = null, address_line = null where id = 'washhq';
select is(
  jsonb_typeof(public.impact_for_user('11111111-1111-4111-8111-111111111111')->'miles_saved'),
  'null',
  'a null depot does not invent miles'
);
select is((public.impact_for_user('11111111-1111-4111-8111-111111111111')->>'dual_days_pending_distance')::int, 1, 'a null depot leaves the dual day pending');

do $$
begin
  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', '11111111-1111-4111-8111-111111111111', 'role', 'authenticated')::text,
    true
  );
end $$;
set local role authenticated;

select throws_ok(
  $$ select public.impact_for_user('22222222-2222-4222-8222-222222222222') $$,
  '42501',
  'Cannot read another member impact',
  'A cannot read B impact'
);
select throws_ok(
  $$ select public.impact_day_saved_m('33333333-3333-4333-8333-333333333333', '2026-06-01') $$,
  '42501',
  'permission denied for function impact_day_saved_m',
  'clients cannot call the internal mileage function'
);

select * from finish();
rollback;
