-- bags SELECT is the owner, the assigned driver, WashHQ, and an admin.
-- Another customer, an unassigned driver, a stranger, and anon read nothing.

begin;
select plan(8);

insert into public.routes (id, name, city, service_day) values
  ('qa-bags', 'QA Bags', 'Santa Ana', 1);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'd1111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'bags-owner@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Owner"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd2222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'bags-other@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Other"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd5555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'bags-driver@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Driver"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd6666666-6666-4666-8666-666666666666', 'authenticated', 'authenticated', 'bags-other-driver@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Other driver"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd7777777-7777-4777-8777-777777777777', 'authenticated', 'authenticated', 'bags-admin@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Admin"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd8888888-8888-4888-8888-888888888888', 'authenticated', 'authenticated', 'bags-hq@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"WashHQ"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd9999999-9999-4999-8999-999999999999', 'authenticated', 'authenticated', 'bags-stranger@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Stranger"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true where id in (
  'd5555555-5555-4555-8555-555555555555',
  'd6666666-6666-4666-8666-666666666666'
);
update public.profiles set is_admin = true where id = 'd7777777-7777-4777-8777-777777777777';
update public.profiles set is_washhq = true where id = 'd8888888-8888-4888-8888-888888888888';

insert into public.orders (id, user_id, stage, bag_count, scheduled_for, route_id) values
  ('e1111111-1111-4111-8111-111111111111', 'd1111111-1111-4111-8111-111111111111', 'scheduled', 1, now() + interval '1 day', 'qa-bags');

update public.stops
  set assigned_driver_id = 'd5555555-5555-4555-8555-555555555555'
  where order_id = 'e1111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

create function pg_temp.bags_jwt(p_sub text, p_role text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_sub, true);
  perform set_config('request.jwt.claim.role', p_role, true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_sub, 'role', p_role)::text,
    true
  );
end $$;

select pg_temp.bags_jwt('d1111111-1111-4111-8111-111111111111', 'authenticated');
set local role authenticated;
select is(
  (select count(*)::int from public.bags where order_id = 'e1111111-1111-4111-8111-111111111111'),
  1,
  'the owner can read their bags'
);
reset role;

select pg_temp.bags_jwt('d5555555-5555-4555-8555-555555555555', 'authenticated');
set local role authenticated;
select is(
  (select count(*)::int from public.bags where order_id = 'e1111111-1111-4111-8111-111111111111'),
  1,
  'the assigned driver can read the bags'
);
reset role;

select pg_temp.bags_jwt('d8888888-8888-4888-8888-888888888888', 'authenticated');
set local role authenticated;
select is(
  (select count(*)::int from public.bags where order_id = 'e1111111-1111-4111-8111-111111111111'),
  1,
  'WashHQ can read the bags'
);
reset role;

select pg_temp.bags_jwt('d7777777-7777-4777-8777-777777777777', 'authenticated');
set local role authenticated;
select is(
  (select count(*)::int from public.bags where order_id = 'e1111111-1111-4111-8111-111111111111'),
  1,
  'an admin can read the bags'
);
reset role;

select pg_temp.bags_jwt('d2222222-2222-4222-8222-222222222222', 'authenticated');
set local role authenticated;
select is(
  (select count(*)::int from public.bags where order_id = 'e1111111-1111-4111-8111-111111111111'),
  0,
  'another customer cannot read the bags'
);
reset role;

select pg_temp.bags_jwt('d6666666-6666-4666-8666-666666666666', 'authenticated');
set local role authenticated;
select is(
  (select count(*)::int from public.bags where order_id = 'e1111111-1111-4111-8111-111111111111'),
  0,
  'an unassigned driver cannot read the bags'
);
reset role;

select pg_temp.bags_jwt('d9999999-9999-4999-8999-999999999999', 'authenticated');
set local role authenticated;
select is(
  (select count(*)::int from public.bags where order_id = 'e1111111-1111-4111-8111-111111111111'),
  0,
  'a stranger cannot read the bags'
);
reset role;

-- auth.uid() casts the subject. An empty string is not a uuid, so anon uses a nil id.
select pg_temp.bags_jwt('00000000-0000-0000-0000-000000000000', 'anon');
set local role anon;
select is(
  (select count(*)::int from public.bags where order_id = 'e1111111-1111-4111-8111-111111111111'),
  0,
  'anon cannot read the bags'
);
reset role;

select * from finish();
rollback;
