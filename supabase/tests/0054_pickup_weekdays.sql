-- pgTAP for migration 0054. Local database only.

begin;
select no_plan();
\ir 0152_rollback_body.sqlinc

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', name || '-54@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
from (values ('a5400000-0000-4000-8000-000000000001', 'customer'), ('a5400000-0000-4000-8000-000000000002', 'admin')) v(id, name);
update public.profiles set is_admin = true where id = 'a5400000-0000-4000-8000-000000000002';
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a5400000-0000-4000-8000-0000000000aa', 'a5400000-0000-4000-8000-000000000001', 'Home', '1 Weekday St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
delete from public.app_settings where key in ('closed_dates', 'extra_pickup_days');
update public.routes set service_day = 5 where id = 'oc-newport-coast';
create function public.test_as(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a5400000-0000-4000-8000-00000000000' || p_user, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', 'a5400000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated')::text, true);
end $$;
create function public.test_days() returns int[] language sql as $$
  select array_agg(day order by day) from (
    select distinct extract(dow from a.service_date)::int as day from public.available_pickup_days('a5400000-0000-4000-8000-0000000000aa', 6) a) x $$;
create function public.test_book(p_id uuid, p_dow int) returns void language sql as $$
  insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for)
  select p_id, 'a5400000-0000-4000-8000-000000000001', 'a5400000-0000-4000-8000-0000000000aa', 'scheduled', 1, (min(t::date) + time '10:00') at time zone 'America/Los_Angeles'
  from generate_series((now() at time zone 'America/Los_Angeles')::date + 1, (now() at time zone 'America/Los_Angeles')::date + 8, interval '1 day') t where extract(dow from t) = p_dow $$;

select public.test_as(1);
set local role authenticated;
select is(public.test_days(), array[5], 'before: Fridays only');
select throws_ok($$ select public.test_book('a5400001-0000-4000-8000-000000000000', 2) $$, '23514', 'That pickup day is not on this route', 'Tuesday can''t be booked');
select throws_ok($$ select public.set_pickup_weekdays('oc-newport-coast', '{2,5}') $$, '42501', null, 'a customer can''t change it');
select throws_ok($$ select * from public.pickup_weekdays() $$, '42501', null, 'or read the list');
reset role;
select public.test_as(2);
set local role authenticated;
select throws_ok($$ select public.set_pickup_weekdays('oc-newport-coast', '{}') $$, 'Keep at least one pickup day', 'a route keeps a day');
select throws_ok($$ select public.set_pickup_weekdays('oc-newport-coast', '{5,6}') $$, 'Rapidual does not drive on one of those days', 'no Saturdays');
select throws_ok($$ select public.set_pickup_weekdays('oc-nowhere', '{2}') $$, 'There is no route called oc-nowhere', 'a real route');
select is(public.set_pickup_weekdays('oc-newport-coast', '{5,2,2}'), 0, 'Tuesday and Friday');
select is((select weekdays from public.pickup_weekdays() where route_id = 'oc-newport-coast'), array[2, 5], 'the admin sees both');
select ok((select '92660' = any (zips) from public.pickup_weekdays() where route_id = 'oc-newport-coast'), 'for every ZIP on the route');
select is((select weekdays from public.pickup_weekdays() where route_id = 'oc-irvine-north'), array[2], 'and no other route changed');
reset role;
select is((select service_day::int from public.routes where id = 'oc-newport-coast'), 5, 'the first day stays Friday');
select public.test_as(1);
set local role authenticated;
select is(public.test_days(), array[2, 5], 'customers are offered both');
select lives_ok($$ select public.test_book('a5400001-0000-4000-8000-000000000000', 2) $$, 'and can book a Tuesday');
select throws_ok($$ select public.test_book('a5400002-0000-4000-8000-000000000000', 3) $$, '23514', null, 'but not a Wednesday');
reset role;
select public.test_as(2);
set local role authenticated;
select is((select (booked ->> '2')::int from public.pickup_weekdays() where route_id = 'oc-newport-coast'), 1, 'the list says who is booked');
select is(public.set_pickup_weekdays('oc-newport-coast', '{3,4}'), 1, 'dropping Tuesday says one pickup is still booked');
reset role;
select is((select count(*)::int from public.orders where id = 'a5400001-0000-4000-8000-000000000000'), 1, 'and keeps it');
select is((select service_day::int from public.routes where id = 'oc-newport-coast'), 3, 'a new first day when the old one is gone');
select is((select value from public.app_settings where key = 'pickup_weekdays'), '[{"route": "oc-newport-coast", "weekday": 4}]'::jsonb, 'stored once');

\ir 0054_rollback_body.sqlinc
select public.test_as(1);
select is(public.test_days(), array[3], 'rollback leaves one weekday');
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claim.sub', '', true);
\ir 0054_apply_body.sqlinc
select has_function('public', 'set_pickup_weekdays', array['text', 'integer[]'], 'and it applies again');
select * from finish();
rollback;
