-- pgTAP for migration 0045. Local database only.

begin;
select no_plan();
\ir 0152_rollback_body.sqlinc
-- 0049 builds on 0045, so it comes off first, as it would on a real rollback.
\ir 0049_rollback_body.sqlinc
create temporary table before_list as select * from public.closed_dates();
grant select on before_list to authenticated;

select results_eq($$ select * from before_list $$,
  $$ values ('2026-12-25'::date, 'Christmas Day'), ('2027-01-01'::date, 'New Year''s Day') $$, 'Christmas Day and New Year''s Day are closed');
select is(public.is_service_day('2026-12-25'), false, 'nobody drives on Christmas');
select is(public.is_service_day('2026-12-24'), true, 'the day before is normal');
select is(public.next_service_day('2026-12-24'), '2026-12-28'::date, 'Thursday''s laundry skips Christmas and the weekend');
select is(public.next_service_day('2026-12-31'), '2027-01-04'::date, 'and New Year''s Day');
select is(public.closed_date_name('2026-12-26'), null, 'a Saturday is closed, but not on this list');

-- ── A far-off week, so these tests don't expire ────────────
-- 2099-07-01 is a Wednesday.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', mail, 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Closed"}', now(), now(), '', '', '', '', false, false
from (values ('a4700000-0000-4000-8000-000000000001', 'closed@rapidual.test'), ('a4700000-0000-4000-8000-000000000002', 'closer@rapidual.test')) p(id, mail);
update public.profiles set is_admin = true where id = 'a4700000-0000-4000-8000-000000000002';
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a4700000-0000-4000-8000-0000000000aa', 'a4700000-0000-4000-8000-000000000001', 'Home', '1 Closed St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
insert into public.orders (id, user_id, stage, bag_count, scheduled_for) values
  ('a4700001-0000-4000-8000-000000000001', 'a4700000-0000-4000-8000-000000000001', 'scheduled', 1, '2099-06-30T17:00:00Z'),
  ('a4700002-0000-4000-8000-000000000002', 'a4700000-0000-4000-8000-000000000001', 'scheduled', 1, '2099-07-01T17:00:00Z');

create function pg_temp.as_user(p text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p, true), set_config('request.jwt.claim.role', case when p = '' then '' else 'authenticated' end, true),
    set_config('request.jwt.claims', case when p = '' then '' else json_build_object('sub', p, 'role', 'authenticated')::text end, true);
$$;

select pg_temp.as_user('a4700000-0000-4000-8000-000000000001');
set local role authenticated;
select throws_ok($$ select public.close_date('2099-07-01', 'My day') $$, '42501', 'Only an admin can close a date', 'a customer cannot close a date');
select throws_ok($$ select public.open_date('2026-12-25') $$, '42501', 'Only an admin can open a date', 'or open one');
select throws_ok($$ update public.app_settings set value = '[]' where key = 'closed_dates' $$, '42501', null, 'or edit the list');
select is((select count(*)::int from public.closed_dates()), 2, 'but the app can read it');
reset role;

select pg_temp.as_user('a4700000-0000-4000-8000-000000000002');
set local role authenticated;
select is(public.close_date('2099-07-01', '  Test Day '), 'Closed 2099-07-01. 1 stop(s) moved to 2099-07-02. 1 pickup(s) are still booked that day.',
  'an admin closes a date, and learns what was on it');
select is(public.close_date('2099-07-01', 'Founders Day'), 'Closed 2099-07-01. 0 stop(s) moved to 2099-07-02. 1 pickup(s) are still booked that day.', 'closing it again only renames it');
select throws_ok($$ select public.close_date('2020-01-01', 'Old') $$, '22023', 'Pick today or a later date', 'a past date is refused');
select throws_ok($$ select public.close_date('2099-07-03', ' ') $$, '22023', null, 'and so is one with no name');
reset role;
select pg_temp.as_user('');
select results_eq($$ select * from public.closed_dates() where closed_on > '2099-01-01' $$, $$ values ('2099-07-01'::date, 'Founders Day') $$, 'it is on the list once');
select is((select count(*)::int from public.closed_dates()), 3, 'and the others are still there');
select is((select service_date from public.stops where order_id = 'a4700001-0000-4000-8000-000000000001' and kind = 'laundry_return'), '2099-07-02'::date, 'Tuesday''s laundry comes back Thursday');
select is((select service_date from public.stops where order_id = 'a4700002-0000-4000-8000-000000000002' and kind = 'laundry_pickup'), '2099-07-01'::date, 'a pickup already booked is not moved behind the customer''s back');
insert into public.orders (id, user_id, stage, bag_count, scheduled_for) values
  ('a4700003-0000-4000-8000-000000000003', 'a4700000-0000-4000-8000-000000000001', 'scheduled', 1, '2099-06-30T17:00:00Z');
select is((select service_date from public.stops where order_id = 'a4700003-0000-4000-8000-000000000003' and kind = 'laundry_return'), '2099-07-02'::date, 'and a new booking gets the right return');

-- ── What the customer is offered ───────────────────────────
-- Close the next Friday, whenever this runs.
create temporary table fri as select d as friday from (select (now() at time zone 'America/Los_Angeles')::date + n as d from generate_series(1, 7) n) x where extract(dow from d) = 5;
grant select on fri to authenticated;
update public.app_settings set value = '[]' where key = 'closed_dates';
update public.routes set service_day = 5 where id = (select route_id from public.service_area_zips where zip = '92660');
select pg_temp.as_user('a4700000-0000-4000-8000-000000000001');
set local role authenticated;
select is((select min(service_date) from public.available_pickup_days('a4700000-0000-4000-8000-0000000000aa', 1)), (select friday from fri), 'an open Friday is offered');
select results_eq($$ select distinct return_date, return_closed from public.available_pickup_days('a4700000-0000-4000-8000-0000000000aa', 1) $$,
  $$ select friday + 3, null::text from fri $$, 'and comes back Monday, for the weekend');
reset role;
select pg_temp.as_user('');
select ok(public.close_date((select friday from fri), 'Test Friday') is not null and public.close_date((select friday + 7 from fri), 'Second Friday') is not null, 'closing works from the SQL editor');
select pg_temp.as_user('a4700000-0000-4000-8000-000000000001');
set local role authenticated;
select is((select min(service_date) from public.available_pickup_days('a4700000-0000-4000-8000-0000000000aa', 1)), (select friday + 14 from fri), 'closed Fridays are not');
select throws_ok($$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
  select auth.uid(), 'a4700000-0000-4000-8000-0000000000aa', (friday + time '09:00') at time zone 'America/Los_Angeles', 1 from fri $$,
  '23514', 'We are closed that day', 'and the server refuses it from any app');
reset role;
update public.routes set service_day = 4 where id = (select route_id from public.service_area_zips where zip = '92660');
select results_eq(
  $$ select distinct return_date, return_closed from public.available_pickup_days('a4700000-0000-4000-8000-0000000000aa', 14) where service_date = (select friday + 6 from fri) $$,
  $$ select friday + 10, 'Second Friday' from fri $$, 'Thursday''s laundry waits for Monday, and says which closed day it waits for'
);
select pg_temp.as_user('');

-- ── A bad edit doesn't stop booking ────────────────────────
update public.app_settings set value = '[{"date": "Christmas"}, {"date": "2099-07-01"}]' where key = 'closed_dates';
select results_eq($$ select * from public.closed_dates() $$, $$ values ('2099-07-01'::date, 'the day') $$, 'a date typed wrong is skipped');
update public.app_settings set value = '"oops"' where key = 'closed_dates';
select is(public.is_service_day('2027-01-05'), true, 'and a broken value closes nothing');
delete from public.app_settings where key = 'closed_dates';
select is(public.is_service_day('2027-01-05'), true, 'nor does a missing one');
select public.close_date('2099-07-01', 'Again');
select is(public.closed_date_name('2099-07-01'), 'Again', 'which close_date puts back');
select is(public.open_date('2099-07-01'), '2099-07-01 is open. Stops that moved off it stay where they are.', 'and open_date clears');
select is(public.is_service_day('2099-07-01'), true, 'so it is a normal day again');

-- ── Rollback and apply again ───────────────────────────────
\ir 0045_rollback_body.sqlinc
select ok(to_regprocedure('public.closed_dates()') is null and to_regprocedure('public.close_date(date, text)') is null
  and not exists (select 1 from public.app_settings where key = 'closed_dates'), 'the rollback removes what it added');
select is(public.is_service_day('2026-12-25'), true, 'and Christmas is a weekday again');
\ir 0045_apply_body.sqlinc
select is((select count(*)::int from public.closed_dates()), 2, 'and the migration applies again');

select * from finish();
rollback;
