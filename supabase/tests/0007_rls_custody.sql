-- RLS, payment locks, and bag custody.
-- Local database only (`supabase test db --local`).
--
-- One assertion is todo on purpose. A driver assigned to a retail order can
-- currently read every address that customer owns, because
-- "assigned driver reads addresses" matches on retail_orders.user_id.
-- The driver should see the address on the assigned stop only.

begin;
select plan(44);
-- 0045 closes real dates. This file books near today, so it starts with none.
delete from public.app_settings where key = 'closed_dates';

-- A real table: SET ROLE authenticated cannot read pg_temp, and the pilot
-- gate (0007) only accepts a future Friday for ZIP 92660.
create table public.rls_slots (
  friday timestamptz
);
insert into public.rls_slots values ((
  (date_trunc('week', (now() at time zone 'America/Los_Angeles') + interval '7 days')::date + 4)::timestamp
  + time '09:00'
) at time zone 'America/Los_Angeles');

-- A real table, not a temp table: SET ROLE authenticated cannot read pg_temp.
create table public.rls_ids (
  a uuid, b uuid, d uuid, e uuid, w uuid,
  a_order uuid, b_order uuid, a_home uuid, a_office uuid, b_addr uuid,
  a_paid uuid, a_retail uuid
);
insert into public.rls_ids values (
  'c0a00000-0000-4000-8000-000000000001',
  'c0b00000-0000-4000-8000-000000000002',
  'c0d00000-0000-4000-8000-000000000003',
  'c0e00000-0000-4000-8000-000000000004',
  'c0f00000-0000-4000-8000-000000000005',
  'c0a10000-0000-4000-8000-000000000011',
  'c0b10000-0000-4000-8000-000000000012',
  'c0a30000-0000-4000-8000-000000000021',
  'c0a30000-0000-4000-8000-000000000022',
  'c0b30000-0000-4000-8000-000000000023',
  'c0a20000-0000-4000-8000-000000000013',
  'c0a40000-0000-4000-8000-000000000031'
);
alter table public.rls_ids disable row level security;
grant select on public.rls_ids to anon, authenticated;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
)
select
  '00000000-0000-0000-0000-000000000000',
  person.id,
  'authenticated',
  'authenticated',
  person.email,
  'test-not-a-login',
  now(),
  '{"provider":"email","providers":["email"]}',
  json_build_object('full_name', person.name)::jsonb,
  now(),
  now(),
  '', '', '', '',
  false,
  false
from (
  select a as id, 'rls-a@rapidual.test' as email, 'Member A' as name from public.rls_ids
  union all select b, 'rls-b@rapidual.test', 'Member B' from public.rls_ids
  union all select d, 'rls-d@rapidual.test', 'Driver D' from public.rls_ids
  union all select e, 'rls-e@rapidual.test', 'Driver E' from public.rls_ids
  union all select w, 'rls-w@rapidual.test', 'WashHQ W' from public.rls_ids
) person;

-- No JWT yet, so the role-lock trigger allows these staff flags.
update public.profiles set is_driver = true where id in ((select d from public.rls_ids), (select e from public.rls_ids));
update public.profiles set is_washhq = true where id = (select w from public.rls_ids);

insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ((select a_home from public.rls_ids), (select a from public.rls_ids), 'Home', '1 Home St', 'Newport Beach', 'CA', '92660', 33.75, -117.87),
  ((select a_office from public.rls_ids), (select a from public.rls_ids), 'Office', '2 Office St', 'Irvine', 'CA', '92618', 33.65, -117.74),
  ((select b_addr from public.rls_ids), (select b from public.rls_ids), 'Home', '3 Other St', 'Newport Beach', 'CA', '92660', 33.74, -117.82);

insert into public.orders (id, user_id, address_id, bag_count, scheduled_for) values
  ((select a_order from public.rls_ids), (select a from public.rls_ids), (select a_home from public.rls_ids), 1, (select friday from public.rls_slots)),
  ((select b_order from public.rls_ids), (select b from public.rls_ids), (select b_addr from public.rls_ids), 1, (select friday from public.rls_slots));

update public.stops
  set assigned_driver_id = (select d from public.rls_ids)
  where order_id = (select a_order from public.rls_ids) and kind = 'laundry_pickup';

-- Customer A
select set_config('request.jwt.claim.sub', (select a::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select a from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

select is((select count(*)::int from public.orders), 1, 'customer A sees only their order');
select is((select count(*)::int from public.orders where id = (select b_order from public.rls_ids)), 0, 'customer A cannot see customer B orders');
select is((select count(*)::int from public.addresses), 2, 'customer A sees both of their addresses');
select is((select count(*)::int from public.addresses where id = (select b_addr from public.rls_ids)), 0, 'customer A cannot see customer B addresses');
select is((select count(*)::int from public.bags where order_id = (select a_order from public.rls_ids)), 1, 'customer A sees the bag on their order');
select is((select count(*)::int from public.bags where order_id = (select b_order from public.rls_ids)), 0, 'customer A cannot see customer B bags');
select is((select count(*)::int from public.profiles), 1, 'customer A sees only their profile');

-- Assigned driver D. Laundry assignment exposes the address on the order only.
reset role;
select set_config('request.jwt.claim.sub', (select d::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select d from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

select is((select count(*)::int from public.orders), 0, 'assigned driver cannot read the orders table (0046)');
select is((select count(*)::int from public.staff_orders(array[(select a_order from public.rls_ids)])), 1, 'assigned driver sees the laundry order through staff_orders');
select is((select count(*)::int from public.staff_orders(array[(select b_order from public.rls_ids)])), 0, 'assigned driver cannot see an unassigned order');
select is((select count(*)::int from public.addresses where id = (select a_home from public.rls_ids)), 1, 'assigned driver sees the address on the stop');
select is((select count(*)::int from public.addresses where id = (select a_office from public.rls_ids)), 0, 'assigned laundry driver cannot see the customer other address');
select is((select count(*)::int from public.addresses where id = (select b_addr from public.rls_ids)), 0, 'assigned driver cannot see another customer address');

-- Driver E has no assignment yet.
reset role;
select set_config('request.jwt.claim.sub', (select e::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select e from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

select is((select count(*)::int from public.orders), 0, 'unassigned driver sees no orders');
select is((select count(*)::int from public.addresses), 0, 'unassigned driver sees no addresses');
select is((select count(*)::int from public.bags), 0, 'unassigned driver sees no bags');

-- Anonymous
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select is((select count(*)::int from public.orders), 0, 'anon sees no orders');
select is((select count(*)::int from public.addresses), 0, 'anon sees no addresses');
select is((select count(*)::int from public.bags), 0, 'anon sees no bags');
select is((select count(*)::int from public.profiles), 0, 'anon sees no profiles');

-- Payment columns and stage are rewritten for the customer JWT.
reset role;
select set_config('request.jwt.claim.sub', (select a::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select a from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

update public.orders
  set paid = true, amount_cents = 1, payment_status = 'charged', stripe_payment_intent_id = 'pi_fake', stage = 'delivered'
  where id = (select a_order from public.rls_ids);
select throws_ok(
  $$update public.profiles set is_driver = true where id = 'c0a00000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'customer cannot grant is_driver'
);

select ok((select paid = false from public.orders where id = (select a_order from public.rls_ids)), 'customer cannot set paid');
select is((select payment_status from public.orders where id = (select a_order from public.rls_ids)), 'unpaid', 'customer cannot set payment_status');
select ok((select amount_cents is null from public.orders where id = (select a_order from public.rls_ids)), 'customer cannot set amount_cents');
select ok((select stripe_payment_intent_id is null from public.orders where id = (select a_order from public.rls_ids)), 'customer cannot set a payment intent id');
select is((select stage::text from public.orders where id = (select a_order from public.rls_ids)), 'scheduled', 'customer cannot skip the order stage');

select throws_ok(
  format(
    'insert into public.orders (user_id, address_id, bag_count, scheduled_for) values (%L, %L, 1, %L)',
    (select b from public.rls_ids),
    (select a_home from public.rls_ids),
    (select friday from public.rls_slots)
  ),
  '42501',
  'new row violates row-level security policy for table "orders"',
  'customer A cannot insert an order for customer B'
);

insert into public.orders (
  id, user_id, address_id, bag_count, scheduled_for, paid, amount_cents, payment_status, stripe_payment_intent_id
) values (
  (select a_paid from public.rls_ids), (select a from public.rls_ids), (select a_home from public.rls_ids), 1, (select friday from public.rls_slots),
  true, 1, 'charged', 'pi_fake'
);
select ok((select paid = false from public.orders where id = (select a_paid from public.rls_ids)), 'insert forces paid false');
select ok((select amount_cents is null from public.orders where id = (select a_paid from public.rls_ids)), 'insert forces amount_cents null');
select is((select payment_status from public.orders where id = (select a_paid from public.rls_ids)), 'unpaid', 'insert forces payment_status unpaid');

-- Pickup driver may take the first step only.
reset role;
select set_config('request.jwt.claim.sub', (select d::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select d from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

insert into public.stop_scans (stop_id, tag_id) select s.id, b.tag_id from public.stops s join public.bags b on b.order_id = s.order_id where s.order_id = (select a_order from public.rls_ids) and s.kind = 'laundry_pickup' and b.seq = 1;
select is(
  (select custody::text from public.bags where order_id = (select a_order from public.rls_ids) and seq = 1),
  'picked_up',
  'the pickup driver''s scan moves tagged to picked_up'
);

select throws_ok(
  format(
    'update public.bags set custody = %L where order_id = %L and seq = 1',
    'at_washhq',
    (select a_order from public.rls_ids)
  ),
  'P0001',
  'Only WashHQ can move a bag through the plant',
  'pickup driver cannot check a bag into the plant'
);
select is(
  (select custody::text from public.bags where order_id = (select a_order from public.rls_ids) and seq = 1),
  'picked_up',
  'rejected plant move leaves the bag picked_up'
);

reset role;
select set_config('request.jwt.claim.sub', (select a::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select a from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

update public.bags set custody = 'delivered' where order_id = (select a_order from public.rls_ids) and seq = 1;
select is(
  (select custody::text from public.bags where order_id = (select a_order from public.rls_ids) and seq = 1),
  'picked_up',
  'customer cannot update bag custody'
);

reset role;
select set_config('request.jwt.claim.sub', (select w::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select w from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

update public.bags set custody = 'at_washhq' where order_id = (select a_order from public.rls_ids) and seq = 1;
select is((select custody::text from public.bags where order_id = (select a_order from public.rls_ids) and seq = 1), 'at_washhq', 'WashHQ checks the bag in');

select throws_ok(
  format(
    'update public.bags set custody = %L where order_id = %L and seq = 1',
    'delivered',
    (select a_order from public.rls_ids)
  ),
  'P0001',
  'Cannot move a bag from at_washhq to delivered',
  'WashHQ cannot skip custody steps'
);
select is((select custody::text from public.bags where order_id = (select a_order from public.rls_ids) and seq = 1), 'at_washhq', 'skipped transition does not stick');

update public.bags set custody = 'counted' where order_id = (select a_order from public.rls_ids) and seq = 1;
select is((select custody::text from public.bags where order_id = (select a_order from public.rls_ids) and seq = 1), 'counted', 'WashHQ counts the bag');
update public.bags set custody = 'washing' where order_id = (select a_order from public.rls_ids) and seq = 1;
select is((select custody::text from public.bags where order_id = (select a_order from public.rls_ids) and seq = 1), 'washing', 'WashHQ starts the wash');
update public.bags set custody = 'ready' where order_id = (select a_order from public.rls_ids) and seq = 1;
select is((select custody::text from public.bags where order_id = (select a_order from public.rls_ids) and seq = 1), 'ready', 'WashHQ marks the bag ready');

reset role;
select set_config('request.jwt.claim.sub', (select d::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select d from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

select throws_ok(
  format(
    'update public.bags set custody = %L where order_id = %L and seq = 1',
    'out_for_delivery',
    (select a_order from public.rls_ids)
  ),
  'P0001',
  'Scan the bag at its stop.',
  'pickup driver cannot take the return step'
);

-- Clear the JWT before the staff write. auth.role() follows the JWT, not RESET ROLE.
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '{}', true);

update public.stops
  set assigned_driver_id = (select d from public.rls_ids)
  where order_id = (select a_order from public.rls_ids) and kind = 'laundry_return';

select set_config('request.jwt.claim.sub', (select d::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select d from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

insert into public.stop_scans (stop_id, tag_id) select s.id, b.tag_id from public.stops s join public.bags b on b.order_id = s.order_id where s.order_id = (select a_order from public.rls_ids) and s.kind = 'laundry_return' and b.seq = 1;
select is((select custody::text from public.bags where order_id = (select a_order from public.rls_ids) and seq = 1), 'out_for_delivery', 'assigned return driver takes the bag out');
select throws_ok(format('update public.bags set custody = %L where order_id = %L and seq = 1', 'delivered', (select a_order from public.rls_ids)), 'P0001', 'Scan the bag at its stop.', 'and finishing the stop is what delivers it');

-- A store drop-off shows its driver that address, and none of the customer's others.
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '{}', true);

insert into public.retail_orders (id, user_id, status, subtotal_cents)
values ((select a_retail from public.rls_ids), (select a from public.rls_ids), 'paid', 348);
update public.stops
  set assigned_driver_id = (select e from public.rls_ids)
  where retail_order_id = (select a_retail from public.rls_ids) and kind = 'retail_dropoff';

select set_config('request.jwt.claim.sub', (select e::text from public.rls_ids), true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', (select e from public.rls_ids), 'role', 'authenticated')::text, true);
set local role authenticated;

select is(
  (select count(*)::int from public.addresses where id = (select a_office from public.rls_ids)),
  0,
  'driver assigned to a retail drop-off cannot read the customer other addresses'
);

select * from finish();
rollback;
