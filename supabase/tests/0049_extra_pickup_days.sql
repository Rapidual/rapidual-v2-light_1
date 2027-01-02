-- pgTAP for migration 0049. Local database only.

begin;
select no_plan();
\ir 0152_rollback_body.sqlinc

select is((select value from public.app_settings where key = 'extra_pickup_days'),
  '[{"route": "oc-newport-coast", "date": "2026-12-31"}]'::jsonb, 'Newport Beach gets December 31, 2026');
select is(public.next_service_day('2026-12-31'), '2027-01-04'::date, 'and that laundry comes back Monday, January 4');
select is(public.is_extra_pickup_day('oc-newport-coast', '2026-12-31'), true, 'it is an extra day there');
select is((select count(*)::int from public.routes where public.is_extra_pickup_day(id, '2026-12-31')), 1, 'and nowhere else');

-- The rest uses dates near today, so it doesn't expire.
delete from public.app_settings where key in ('closed_dates', 'extra_pickup_days');
create temporary table d as
  select x as extra, extract(dow from x)::int as dow from generate_series(
    (now() at time zone 'America/Los_Angeles')::date + 2, (now() at time zone 'America/Los_Angeles')::date + 8, interval '1 day') g(t),
    lateral (select g.t::date as x) y
  where extract(dow from x) between 1 and 4 order by 1 limit 1;
grant select on d to authenticated;
-- The route's own day is the one after, so the extra day is really extra.
update public.routes set service_day = (select dow + 1 from d) where id = 'oc-newport-coast';

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', name || '@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', name), now(), now(), '', '', '', '', false, false
from (values ('a4900000-0000-4000-8000-000000000001', 'extra-customer'), ('a4900000-0000-4000-8000-000000000002', 'extra-admin')) v(id, name);
update public.profiles set is_admin = true where id = 'a4900000-0000-4000-8000-000000000002';
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a4900000-0000-4000-8000-0000000000aa', 'a4900000-0000-4000-8000-000000000001', 'Home', '1 Extra St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);

create function public.test_as(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a4900000-0000-4000-8000-00000000000' || p_user, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', 'a4900000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated')::text, true);
end $$;
create function public.test_extra_order(p_id uuid) returns void language sql as $$
  insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for)
  select p_id, 'a4900000-0000-4000-8000-000000000001', 'a4900000-0000-4000-8000-0000000000aa', 'scheduled', 1,
    (extra + time '10:00') at time zone 'America/Los_Angeles' from pg_temp.d
$$;

select public.test_as(1);
set local role authenticated;
select is((select count(*)::int from public.available_pickup_days('a4900000-0000-4000-8000-0000000000aa', 6) a join d on a.service_date = d.extra), 0, 'before: the day is not offered');
select throws_ok($$ select public.test_extra_order('a4900001-0000-4000-8000-000000000000') $$, '23514', 'That pickup day is not on this route', 'and can''t be booked');
select throws_ok($$ select public.add_pickup_day('oc-newport-coast', (select extra from d)) $$, '42501', null, 'a customer can''t add one');
select throws_ok($$ select public.remove_pickup_day('oc-newport-coast', (select extra from d)) $$, '42501', null, 'or remove one');

reset role;
select public.test_as(2);
set local role authenticated;
select matches(public.add_pickup_day('oc-newport-coast', (select extra from d)), '^oc-newport-coast has a pickup on ', 'an admin adds one');
select lives_ok($$ select public.add_pickup_day('oc-newport-coast', (select extra from d)) $$, 'twice is fine');
select throws_ok($$ select public.add_pickup_day('oc-nowhere', (select extra from d)) $$, '22023', null, 'a route that does not exist is refused');
select throws_ok($$ select public.add_pickup_day('oc-newport-coast', '2099-01-03') $$, '22023', 'Rapidual does not drive on Saturday, January 3', 'so is a weekend');
select throws_ok($$ select public.add_pickup_day('oc-newport-coast', '2020-01-06') $$, '22023', 'Pick a later date', 'and the past');
select is((select jsonb_array_length(value) from public.app_settings where key = 'extra_pickup_days'), 1, 'one entry is stored');

reset role;
select public.test_as(1);
set local role authenticated;
select is((select count(*)::int from (select distinct service_date from public.available_pickup_days('a4900000-0000-4000-8000-0000000000aa', 6)) a join d on a.service_date = d.extra), 1, 'after: the day is offered');
select is((select min(return_date) from public.available_pickup_days('a4900000-0000-4000-8000-0000000000aa', 6) a join d on a.service_date = d.extra),
  (select public.next_service_day(extra) from d), 'with its return date');
select is((select count(distinct service_date)::int from public.available_pickup_days('a4900000-0000-4000-8000-0000000000aa', 6)), 6, 'along with the usual days');
select lives_ok($$ select public.test_extra_order('a4900001-0000-4000-8000-000000000000') $$, 'and can be booked');
select results_eq(
  $$ select kind::text collate "default", service_date from public.stops where order_id = 'a4900001-0000-4000-8000-000000000000' order by 1 $$,
  $$ select 'laundry_pickup'::text, extra from d union all select 'laundry_return', public.next_service_day(extra) from d $$,
  'with a pickup that day and a return on the next driving day'
);

-- Closing the date wins over the extra day.
reset role;
select public.test_as(2);
set local role authenticated;
select matches(public.remove_pickup_day('oc-newport-coast', (select extra from d)), '1 pickup\(s\) are still booked', 'removing it says who to call');
select public.add_pickup_day('oc-newport-coast', (select extra from d));
select public.close_date((select extra from d), 'Test Day');
reset role;
select public.test_as(1);
set local role authenticated;
select throws_ok($$ select public.test_extra_order('a4900002-0000-4000-8000-000000000000') $$, '23514', 'We are closed that day', 'a closed date takes no extra pickup');

reset role;
\ir 0049_rollback_body.sqlinc
select hasnt_function('public', 'is_extra_pickup_day', array['text', 'date'], 'rollback removes it');
\ir 0049_apply_body.sqlinc
select has_function('public', 'is_extra_pickup_day', array['text', 'date'], 'and it applies again');

select * from finish();
rollback;
