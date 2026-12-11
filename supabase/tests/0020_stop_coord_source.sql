-- pgTAP for migration 0020. Runs on the local database only (`supabase test db --local`).
-- Fixtures below are SYNTHETIC TEST DATA. The fallback point is the 0005 literal
-- (33.73, -117.87), not a real address.

begin;
select plan(46);

-- Next bookable Tuesday in America/Los_Angeles, then later Tuesdays.
-- 08:00 is the start of the first pickup window. 11:00 is the start of the next.
-- The return stop is that Los Angeles date plus one day.
create function pg_temp.next_tuesday(p_weeks int, p_tod time)
returns timestamptz
language sql
stable
as $$
  with la as (
    select (now() at time zone 'America/Los_Angeles') as local_now
  ),
  first_day as (
    select local_now,
           local_now::date + ((2 - extract(dow from local_now)::int + 7) % 7) as day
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
  select ((day + (p_weeks * 7) + p_tod) at time zone 'America/Los_Angeles')
  from upcoming
$$;

create function pg_temp.tuesday_date(p_weeks int)
returns date
language sql
stable
as $$
  select (pg_temp.next_tuesday(p_weeks, time '08:00') at time zone 'America/Los_Angeles')::date
$$;

select has_column('public', 'stops', 'coord_source', 'stops.coord_source exists');
select has_column('public', 'stops', 'address_id', 'stops.address_id exists');
select has_column('public', 'stops', 'zip', 'stops.zip exists');
select has_column('public', 'retail_orders', 'address_id', 'retail_orders.address_id exists');
select hasnt_column(
  'public', 'retailer_locations', 'coord_source',
  'retailer_locations is not filled with the fallback, so it has no coord_source'
);
select hasnt_column(
  'public', 'addresses', 'coord_source',
  'addresses are not filled with the fallback, so they have no coord_source'
);

select ok(
  pg_get_constraintdef(oid) ilike '%on delete set null%',
  'stops.address_id uses on delete set null'
)
from pg_constraint
where conname = 'stops_address_id_fkey';

select ok(
  pg_get_constraintdef(oid) ilike '%on delete set null%',
  'retail_orders.address_id uses on delete set null'
)
from pg_constraint
where conname = 'retail_orders_address_id_fkey';

select ok(
  not exists (
    select 1
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'stops'
      and c.contype = 'f'
      and pg_get_constraintdef(c.oid) ilike '%service_area_zips%'
  ),
  'stops.zip has no foreign key to service_area_zips'
);

select ok(
  not exists (
    select 1 from public.retailer_locations
    where lat = 33.73::double precision
      and lng = (-117.87)::double precision
  ),
  'seeded store coordinates are not the fallback point'
);

-- SYNTHETIC TEST DATA
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  '44444444-4444-4444-8444-444444444444',
  'authenticated', 'authenticated', 'synthetic-coord@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}',
  '{"full_name":"SYNTHETIC TEST DATA"}',
  now(), now(), '', '', '', '', false, false
);

-- ZIPs are five-digit pilot values and pins sit inside the Orange County box,
-- so these inserts still work if migration 0007 is applied first. They do not
-- set verified_source, geocoded_lat, geocoded_lng, or mapbox_id.
insert into public.addresses (
  id, user_id, label, line1, city, state, zip, lat, lng, created_at
) values
  (
    'f1111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444444',
    'SYNTHETIC TEST DATA',
    'SYNTHETIC TEST DATA older',
    'Irvine', 'CA', '92602',
    33.7512, -117.8541,
    now() - interval '2 days'
  ),
  (
    'f2222222-2222-4222-8222-222222222222',
    '44444444-4444-4444-8444-444444444444',
    'SYNTHETIC TEST DATA',
    'SYNTHETIC TEST DATA newer',
    'Irvine', 'CA', '92618',
    33.6846, -117.8265,
    now() - interval '1 day'
  ),
  (
    'f5555555-5555-4555-8555-555555555555',
    '44444444-4444-4444-8444-444444444444',
    'SYNTHETIC TEST DATA',
    'SYNTHETIC TEST DATA confirmed pin',
    'Irvine', 'CA', '92603',
    33.73, -117.87,
    now() - interval '3 hours'
  );

insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) values
  (
    'd1111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444444',
    'f2222222-2222-4222-8222-222222222222',
    'scheduled', 1, pg_temp.next_tuesday(0, time '08:00')
  ),
  (
    'd2222222-2222-4222-8222-222222222222',
    '44444444-4444-4444-8444-444444444444',
    null,
    'scheduled', 1, pg_temp.next_tuesday(1, time '08:00')
  ),
  (
    'd4444444-4444-4444-8444-444444444444',
    '44444444-4444-4444-8444-444444444444',
    'f5555555-5555-4555-8555-555555555555',
    'scheduled', 1, pg_temp.next_tuesday(1, time '11:00')
  );

-- 92602, 92603, and 92618 are Irvine North, service_day 2 (Tuesday).
-- 0009 ignores rush: the return is the next Los Angeles calendar day either way.
insert into public.orders (id, user_id, address_id, stage, bag_count, rush, scheduled_for) values
  (
    'd5555555-5555-4555-8555-555555555555',
    '44444444-4444-4444-8444-444444444444',
    'f2222222-2222-4222-8222-222222222222',
    'scheduled', 1, true, pg_temp.next_tuesday(2, time '08:00')
  ),
  (
    'd6666666-6666-4666-8666-666666666666',
    '44444444-4444-4444-8444-444444444444',
    'f2222222-2222-4222-8222-222222222222',
    'scheduled', 1, false, pg_temp.next_tuesday(2, time '11:00')
  );

select is(
  (
    select count(*)::int from public.stops
    where order_id = 'd1111111-1111-4111-8111-111111111111'
      and coord_source = 'geocoder'
      and address_id = 'f2222222-2222-4222-8222-222222222222'
      and zip = '92618'
      and lat = 33.6846::double precision
      and lng = (-117.8265)::double precision
      and customer_name = 'SYNTHETIC TEST DATA'
  ),
  2,
  'laundry stops snapshot the order address and mark geocoder'
);

select is(
  (
    select count(*)::int from public.stops
    where order_id = 'd2222222-2222-4222-8222-222222222222'
      and lat is null
      and lng is null
      and coord_source is null
      and address_id is null
      and zip is null
  ),
  2,
  'a laundry order with no address keeps null coordinates'
);

select is(
  (select service_date from public.stops
   where order_id = 'd5555555-5555-4555-8555-555555555555' and kind = 'laundry_pickup'),
  pg_temp.tuesday_date(2),
  'rush pickup uses the Tuesday Los Angeles service date'
);
select is(
  (select service_date from public.stops
   where order_id = 'd5555555-5555-4555-8555-555555555555' and kind = 'laundry_return'),
  pg_temp.tuesday_date(2) + 1,
  'a rush order still returns the day after pickup'
);
select is(
  (select service_date from public.stops
   where order_id = 'd6666666-6666-4666-8666-666666666666' and kind = 'laundry_return'),
  pg_temp.tuesday_date(2) + 1,
  'a non-rush order returns the day after pickup'
);

select is(public.stop_zip5('92618'), '92618', 'a five-digit zip is copied unchanged');
select is(public.stop_zip5('92701-1234'), '92701', 'ZIP+4 snapshots as five digits');
select is(public.stop_zip5('not-a-zip'), null, 'a non-zip snapshots as null and does not fail');
select is(public.stop_zip5(null), null, 'a null zip snapshots as null');

select is(
  (
    select count(*)::int from public.stops
    where order_id = 'd4444444-4444-4444-8444-444444444444'
      and coord_source = 'geocoder'
      and address_id = 'f5555555-5555-4555-8555-555555555555'
      and zip = '92603'
      and lat = 33.73::double precision
      and lng = (-117.87)::double precision
  ),
  2,
  'a confirmed pin at the old fallback literal is stored as geocoder, not invented'
);

-- Items have to exist before the order is marked paid, or store stops are skipped.
insert into public.retail_orders (id, user_id, status, subtotal_cents, address_id) values
  (
    'e1111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444444',
    'pending_payment', 1000,
    'f2222222-2222-4222-8222-222222222222'
  ),
  (
    'e2222222-2222-4222-8222-222222222222',
    '44444444-4444-4444-8444-444444444444',
    'pending_payment', 500,
    null
  );

insert into public.retail_order_items (
  retail_order_id, retailer_id, product_id, name, qty, unit_price_cents
) values
  (
    'e1111111-1111-4111-8111-111111111111',
    'target', 'tg1', 'SYNTHETIC TEST DATA', 1, 549
  ),
  (
    'e1111111-1111-4111-8111-111111111111',
    'synthetic_test_data', 'syn1', 'SYNTHETIC TEST DATA', 1, 100
  ),
  (
    'e2222222-2222-4222-8222-222222222222',
    'target', 'tg1', 'SYNTHETIC TEST DATA', 2, 549
  );

update public.retail_orders set status = 'paid'
where id in (
  'e1111111-1111-4111-8111-111111111111',
  'e2222222-2222-4222-8222-222222222222'
);

select is(
  (select address_id from public.stops
   where retail_order_id = 'e1111111-1111-4111-8111-111111111111' and kind = 'retail_dropoff'),
  'f2222222-2222-4222-8222-222222222222'::uuid,
  'retail drop-off prefers retail_orders.address_id over the oldest address'
);

select is(
  (select zip from public.stops
   where retail_order_id = 'e1111111-1111-4111-8111-111111111111' and kind = 'retail_dropoff'),
  '92618',
  'preferred drop-off snapshots the five-digit zip'
);

select is(
  (select coord_source from public.stops
   where retail_order_id = 'e1111111-1111-4111-8111-111111111111' and kind = 'retail_dropoff'),
  'geocoder',
  'preferred drop-off coordinates are marked geocoder'
);

select is(
  (select lat from public.stops
   where retail_order_id = 'e1111111-1111-4111-8111-111111111111' and kind = 'retail_dropoff'),
  33.6846::double precision,
  'preferred drop-off uses the chosen address, not the fallback point'
);

select is(
  (select s.lat from public.stops s
   where s.retail_order_id = 'e1111111-1111-4111-8111-111111111111'
     and s.kind = 'retail_store_pickup' and s.retailer_id = 'target'),
  (select lat from public.retailer_locations where retailer_id = 'target'),
  'store pickup copies retailer_locations latitude'
);

select is(
  (select coord_source from public.stops
   where retail_order_id = 'e1111111-1111-4111-8111-111111111111'
     and kind = 'retail_store_pickup' and retailer_id = 'target'),
  'retailer_location',
  'store pickup coordinates are marked retailer_location'
);

select ok(
  (
    select address_id is null and zip is null
    from public.stops
    where retail_order_id = 'e1111111-1111-4111-8111-111111111111'
      and kind = 'retail_store_pickup' and retailer_id = 'target'
  ),
  'store pickup does not snapshot the customer address'
);

select ok(
  (
    select lat is null and lng is null and coord_source is null
    from public.stops
    where retail_order_id = 'e1111111-1111-4111-8111-111111111111'
      and kind = 'retail_store_pickup' and retailer_id = 'synthetic_test_data'
  ),
  'an unknown store stays null instead of the fallback point'
);

select is(
  (select address_id from public.stops
   where retail_order_id = 'e2222222-2222-4222-8222-222222222222' and kind = 'retail_dropoff'),
  'f1111111-1111-4111-8111-111111111111'::uuid,
  'a null retail address_id still uses the oldest address'
);

select is(
  (select zip from public.stops
   where retail_order_id = 'e2222222-2222-4222-8222-222222222222' and kind = 'retail_dropoff'),
  '92602',
  'oldest-address drop-off snapshots that address zip'
);

select ok(
  not exists (
    select 1 from public.stops
    where (
      order_id in (
        'd1111111-1111-4111-8111-111111111111',
        'd2222222-2222-4222-8222-222222222222',
        'd5555555-5555-4555-8555-555555555555',
        'd6666666-6666-4666-8666-666666666666'
      )
      or retail_order_id in (
        'e1111111-1111-4111-8111-111111111111',
        'e2222222-2222-4222-8222-222222222222'
      )
    )
    and lat = 33.73::double precision
    and lng = (-117.87)::double precision
  ),
  'stops with no real pin are not written at the fallback point'
);

-- Simulate rows 0005 already wrote, then run the same backfill the migration uses.
update public.stops
set lat = 33.73, lng = -117.87, coord_source = null, address_line = 'SYNTHETIC TEST DATA legacy'
where order_id = 'd2222222-2222-4222-8222-222222222222' and kind = 'laundry_pickup';

update public.stops
set coord_source = null, address_id = null, zip = null
where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_return';

update public.stops
set lat = 33.71, lng = -117.81, coord_source = 'admin', address_line = 'SYNTHETIC TEST DATA admin'
where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

update public.stops
set coord_source = null
where retail_order_id = 'e1111111-1111-4111-8111-111111111111'
  and kind = 'retail_store_pickup' and retailer_id = 'target';

update public.stops
set address_id = null, zip = null
where retail_order_id = 'e2222222-2222-4222-8222-222222222222' and kind = 'retail_dropoff';

create temp table synth_touch as
select id, updated_at from public.stops
where order_id in (
  'd1111111-1111-4111-8111-111111111111',
  'd2222222-2222-4222-8222-222222222222'
)
or retail_order_id in (
  'e1111111-1111-4111-8111-111111111111',
  'e2222222-2222-4222-8222-222222222222'
);

select public.backfill_stop_coord_source();

select is(
  (select coord_source from public.stops
   where order_id = 'd2222222-2222-4222-8222-222222222222' and kind = 'laundry_pickup'),
  'legacy_default',
  'a stop sitting on the exact fallback point is tagged legacy_default'
);

select ok(
  (
    select lat = 33.73::double precision and lng = (-117.87)::double precision
    from public.stops
    where order_id = 'd2222222-2222-4222-8222-222222222222' and kind = 'laundry_pickup'
  ),
  'backfill keeps the fallback coordinates so the row stays findable'
);

select is(
  (select coord_source from public.stops
   where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup'),
  'admin',
  'backfill does not overwrite an admin coordinate source'
);

select is(
  (select lat from public.stops
   where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup'),
  33.71::double precision,
  'backfill does not rewrite an admin latitude'
);

select is(
  (select coord_source from public.stops
   where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_return'),
  'geocoder',
  'other non-null laundry coordinates are tagged geocoder'
);

select is(
  (select address_id from public.stops
   where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_return'),
  'f2222222-2222-4222-8222-222222222222'::uuid,
  'backfill restores the laundry address snapshot'
);

select is(
  (select zip from public.stops
   where order_id = 'd1111111-1111-4111-8111-111111111111' and kind = 'laundry_return'),
  '92618',
  'backfill restores the laundry zip snapshot'
);

select is(
  (select coord_source from public.stops
   where retail_order_id = 'e1111111-1111-4111-8111-111111111111'
     and kind = 'retail_store_pickup' and retailer_id = 'target'),
  'retailer_location',
  'other non-null store coordinates are tagged retailer_location'
);

select is(
  (select address_id from public.stops
   where retail_order_id = 'e2222222-2222-4222-8222-222222222222' and kind = 'retail_dropoff'),
  'f1111111-1111-4111-8111-111111111111'::uuid,
  'backfill restores the oldest-address drop-off snapshot'
);

select ok(
  (
    select lat is null and lng is null and coord_source is null
    from public.stops
    where retail_order_id = 'e1111111-1111-4111-8111-111111111111'
      and kind = 'retail_store_pickup' and retailer_id = 'synthetic_test_data'
  ),
  'backfill does not invent coordinates for a null store stop'
);

select ok(
  not exists (
    select 1
    from public.stops s
    join synth_touch t on t.id = s.id
    where s.updated_at is distinct from t.updated_at
  ),
  'backfill does not bump stops.updated_at'
);

select public.backfill_stop_coord_source();

select ok(
  (
    select coord_source = 'legacy_default'
      and lat = 33.73::double precision
      and lng = (-117.87)::double precision
    from public.stops
    where order_id = 'd2222222-2222-4222-8222-222222222222' and kind = 'laundry_pickup'
  ),
  'running the backfill again leaves the tagged fallback point in place'
);

select throws_ok(
  $$ update public.stops set coord_source = 'guess'
     where order_id = 'd2222222-2222-4222-8222-222222222222' and kind = 'laundry_return' $$,
  '23514',
  'new row for relation "stops" violates check constraint "stops_coord_source_check"',
  'coord_source rejects values outside the allowed list'
);

select throws_ok(
  $$ update public.stops set zip = '9270'
     where order_id = 'd2222222-2222-4222-8222-222222222222' and kind = 'laundry_return' $$,
  '23514',
  'new row for relation "stops" violates check constraint "stops_zip_five_digits"',
  'stops.zip rejects a value that is not five digits'
);

insert into public.addresses (
  id, user_id, label, line1, city, state, zip, lat, lng
) values (
  'f3333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
  'SYNTHETIC TEST DATA',
  'SYNTHETIC TEST DATA delete me',
  'Costa Mesa', 'CA', '92626',
  33.7872, -117.8355
);

update public.retail_orders
set address_id = 'f3333333-3333-4333-8333-333333333333'
where id = 'e2222222-2222-4222-8222-222222222222';

update public.stops
set address_id = 'f3333333-3333-4333-8333-333333333333'
where retail_order_id = 'e2222222-2222-4222-8222-222222222222' and kind = 'retail_dropoff';

delete from public.addresses where id = 'f3333333-3333-4333-8333-333333333333';

select ok(
  (
    select ro.address_id is null and s.address_id is null
    from public.retail_orders ro
    join public.stops s on s.retail_order_id = ro.id and s.kind = 'retail_dropoff'
    where ro.id = 'e2222222-2222-4222-8222-222222222222'
  ),
  'deleting an address nulls retail_orders.address_id and stops.address_id'
);

select * from finish();
rollback;
