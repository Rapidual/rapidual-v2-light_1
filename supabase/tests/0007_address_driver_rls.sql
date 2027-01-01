-- B-24. A driver reads only the address on an order assigned to them
-- while that stop is still active. Completed work and other orders stay hidden.

begin;
select plan(6);
-- 0045 closes real dates. This file books near today, so it starts with none.
delete from public.app_settings where key = 'closed_dates';

create function pg_temp.pilot_slot(p_dow int)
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
  select ((day + time '08:00') at time zone 'America/Los_Angeles') from upcoming
$$;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'authenticated', 'authenticated', 'b24-a@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Customer A"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'ddddddd1-dddd-4ddd-8ddd-ddddddddddd1', 'authenticated', 'authenticated', 'b24-d@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Driver D"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'eeeeeee1-eeee-4eee-8eee-eeeeeeeeeee1', 'authenticated', 'authenticated', 'b24-e@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Driver E"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true
where id in ('ddddddd1-dddd-4ddd-8ddd-ddddddddddd1', 'eeeeeee1-eeee-4eee-8eee-eeeeeeeeeee1');

insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a24a0001-0001-4001-8001-000000000001', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Home', '1 Active St', 'Irvine', 'CA', '92618', 33.6846, -117.8265),
  ('a24a0002-0002-4002-8002-000000000002', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Office', '2 Past St', 'Irvine', 'CA', '92612', 33.6846, -117.8265),
  ('a24a0003-0003-4003-8003-000000000003', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Other', '3 Other Driver St', 'Newport Beach', 'CA', '92660', 33.6189, -117.9289);

insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for) values
  ('b24a0001-0001-4001-8001-000000000001', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'a24a0001-0001-4001-8001-000000000001', 'scheduled', 1, (select pg_temp.pilot_slot(2))),
  ('b24a0002-0002-4002-8002-000000000002', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'a24a0002-0002-4002-8002-000000000002', 'delivered', 1, (select pg_temp.pilot_slot(2))),
  ('b24a0003-0003-4003-8003-000000000003', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'a24a0003-0003-4003-8003-000000000003', 'scheduled', 1, (select pg_temp.pilot_slot(5)));

update public.stops set
  assigned_driver_id = 'ddddddd1-dddd-4ddd-8ddd-ddddddddddd1',
  status = 'pending',
  service_date = '2026-08-01'
where order_id = 'b24a0001-0001-4001-8001-000000000001' and kind = 'laundry_pickup';

update public.stops set
  assigned_driver_id = 'ddddddd1-dddd-4ddd-8ddd-ddddddddddd1',
  status = 'completed',
  service_date = '2026-07-01',
  seq = 1
where order_id = 'b24a0002-0002-4002-8002-000000000002' and kind = 'laundry_pickup';

update public.stops set
  assigned_driver_id = 'eeeeeee1-eeee-4eee-8eee-eeeeeeeeeee1',
  status = 'enroute',
  service_date = '2026-08-02'
where order_id = 'b24a0003-0003-4003-8003-000000000003' and kind = 'laundry_pickup';

select set_config('request.jwt.claims', '{"sub":"ddddddd1-dddd-4ddd-8ddd-ddddddddddd1","role":"authenticated"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', 'ddddddd1-dddd-4ddd-8ddd-ddddddddddd1', true) as sub \gset
select set_config('request.jwt.claim.role', 'authenticated', true) as role \gset
set local role authenticated;

select ok(
  exists (select 1 from public.addresses where id = 'a24a0001-0001-4001-8001-000000000001'),
  'driver reads the address on their active assigned order'
);

select is_empty(
  $$ select id from public.addresses where id = 'a24a0002-0002-4002-8002-000000000002' $$,
  'driver cannot read the address on a completed order'
);

select is_empty(
  $$ select id from public.addresses where id = 'a24a0003-0003-4003-8003-000000000003' $$,
  'driver cannot read an address assigned to another driver'
);

reset role;
alter table public.stops disable trigger stops_enforce;
update public.stops set status = 'completed', completed_at = now()
where order_id = 'b24a0001-0001-4001-8001-000000000001'
  and assigned_driver_id = 'ddddddd1-dddd-4ddd-8ddd-ddddddddddd1';
alter table public.stops enable trigger stops_enforce;
set local role authenticated;

select is_empty(
  $$ select id from public.addresses where id = 'a24a0001-0001-4001-8001-000000000001' $$,
  'driver loses the address after the assigned stop is completed'
);

reset role;
select set_config('request.jwt.claims', '{"sub":"aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1","role":"authenticated"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', true) as sub \gset
select set_config('request.jwt.claim.role', 'authenticated', true) as role \gset
set local role authenticated;

select is(
  (select count(*)::int from public.addresses where user_id = auth.uid()),
  3,
  'the customer still reads every address they saved'
);

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true) as jwt \gset
select set_config('request.jwt.claim.sub', '', true) as sub \gset
select set_config('request.jwt.claim.role', 'anon', true) as role \gset
set local role anon;

select is_empty(
  $$ select id from public.addresses where id = 'a24a0001-0001-4001-8001-000000000001' $$,
  'anon cannot read a customer address'
);

select * from finish();
rollback;
