-- pgTAP for private route:{routeId} broadcast policies (migration 0008).
-- Local database only. Realtime evaluates these policies with realtime.topic()
-- set to the channel the client is joining.

begin;
select plan(36);

do $$
declare
  part text := 'messages_' || to_char((now() at time zone 'utc'), 'YYYY_MM_DD');
begin
  if to_regclass('realtime.messages') is null then
    raise exception 'realtime.messages is missing';
  end if;
  if to_regclass('realtime.' || part) is null then
    begin
      execute format(
        'create table realtime.%I partition of realtime.messages for values from (%L) to (%L)',
        part,
        to_char((now() at time zone 'utc'), 'YYYY-MM-DD'),
        to_char(((now() at time zone 'utc') + interval '1 day'), 'YYYY-MM-DD')
      );
    exception when insufficient_privilege then
      if pg_has_role(current_user, 'supabase_realtime_admin', 'MEMBER') then
        execute 'set local role supabase_realtime_admin';
      end if;
      execute format(
        'create table realtime.%I partition of realtime.messages for values from (%L) to (%L)',
        part,
        to_char((now() at time zone 'utc'), 'YYYY-MM-DD'),
        to_char(((now() at time zone 'utc') + interval '1 day'), 'YYYY-MM-DD')
      );
    end;
  end if;
end $$;

select policies_are(
  'realtime',
  'messages',
  array[
    'assigned driver sends route location',
    'order members receive order channels',
    'route members receive location'
  ],
  'realtime.messages policies are the route and order channels'
);
select policy_cmd_is(
  'realtime', 'messages', 'route members receive location', 'SELECT',
  'customers and staff receive with SELECT'
);
select policy_cmd_is(
  'realtime', 'messages', 'assigned driver sends route location', 'INSERT',
  'the assigned driver publishes with INSERT'
);

select is(public.route_channel_id('route:r1'), 'r1', 'a route topic parses');
select is(public.route_channel_id('route:oc-santaana-central'), 'oc-santaana-central', 'a hyphenated route id parses');
select is(public.route_channel_id('route:'), null, 'an empty route id is rejected');
select is(public.route_channel_id('route:a:b'), null, 'an extra segment is rejected');
select is(public.route_channel_id('route:%'), null, 'a wildcard topic is rejected');

insert into public.routes (id, name, city, service_day) values
  ('r1', 'Route 1', 'Santa Ana', 1),
  ('r2', 'Route 2', 'Irvine', 2);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'c1@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"C1"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'c2@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"C2"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'c3@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"C3"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'c4@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"C4"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'd1@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"D1"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '66666666-6666-4666-8666-666666666666', 'authenticated', 'authenticated', 'd2@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"D2"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '77777777-7777-4777-8777-777777777777', 'authenticated', 'authenticated', 'admin@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Admin"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '88888888-8888-4888-8888-888888888888', 'authenticated', 'authenticated', 'hq@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"WashHQ"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '99999999-9999-4999-8999-999999999999', 'authenticated', 'authenticated', 'stranger@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Stranger"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true where id in (
  '55555555-5555-4555-8555-555555555555',
  '66666666-6666-4666-8666-666666666666'
);
update public.profiles set is_admin = true where id = '77777777-7777-4777-8777-777777777777';
update public.profiles set is_washhq = true where id = '88888888-8888-4888-8888-888888888888';

insert into public.orders (id, user_id, stage, bag_count, scheduled_for, route_id) values
  ('a1111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'scheduled', 1, '2026-12-15T18:00:00Z', 'r1'),
  ('a2222222-2222-4222-8222-222222222222', '22222222-2222-4222-8222-222222222222', 'scheduled', 1, '2026-12-22T18:00:00Z', 'r2'),
  ('a3333333-3333-4333-8333-333333333333', '33333333-3333-4333-8333-333333333333', 'delivered', 1, '2026-12-29T18:00:00Z', 'r1');

insert into public.addresses (user_id, line1, city, state, zip, lat, lng, route_id) values
  ('44444444-4444-4444-8444-444444444444', '1 Fixture St', 'Irvine', 'CA', '92618', 33.6846, -117.8265, 'r1');

update public.stops
  set assigned_driver_id = '55555555-5555-4555-8555-555555555555'
  where order_id = 'a1111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';
update public.stops
  set assigned_driver_id = '66666666-6666-4666-8666-666666666666'
  where order_id = 'a2222222-2222-4222-8222-222222222222' and kind = 'laundry_pickup';

create function pg_temp.jwt(p_sub text, p_topic text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_sub, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated')::text,
    true
  );
  perform set_config('realtime.topic', p_topic, true);
end $$;

select pg_temp.jwt('55555555-5555-4555-8555-555555555555', 'route:r1');
select is(public.can_publish_route_location('route:r1'), true, 'D1 can publish on R1');
select is(public.can_publish_route_location('route:r2'), false, 'D1 cannot publish on R2');
select is(public.can_subscribe_route_location('route:r1'), true, 'D1 can subscribe to R1');
select pg_temp.jwt('11111111-1111-4111-8111-111111111111', 'route:r1');
select is(public.can_subscribe_route_location('route:r1'), true, 'C1 can subscribe to R1');
select is(public.can_publish_route_location('route:r1'), false, 'C1 cannot publish');
select is(public.can_subscribe_route_location('route:r2'), false, 'C1 cannot subscribe to R2');
select pg_temp.jwt('22222222-2222-4222-8222-222222222222', 'route:r1');
select is(public.can_subscribe_route_location('route:r1'), false, 'C2 cannot subscribe to R1');
select pg_temp.jwt('33333333-3333-4333-8333-333333333333', 'route:r1');
select is(public.can_subscribe_route_location('route:r1'), false, 'a delivered order cannot subscribe');
select pg_temp.jwt('44444444-4444-4444-8444-444444444444', 'route:r1');
select is(public.can_subscribe_route_location('route:r1'), false, 'an address without an order cannot subscribe');
select pg_temp.jwt('66666666-6666-4666-8666-666666666666', 'route:r1');
select is(public.can_publish_route_location('route:r1'), false, 'D2 cannot publish on R1');
select pg_temp.jwt('77777777-7777-4777-8777-777777777777', 'route:r1');
select is(public.can_subscribe_route_location('route:r1'), true, 'an admin can subscribe');
select is(public.can_publish_route_location('route:r1'), false, 'an admin cannot publish');
select is(public.can_subscribe_route_location('route:%'), false, 'an admin cannot subscribe to a wildcard topic');
select pg_temp.jwt('88888888-8888-4888-8888-888888888888', 'route:r2');
select is(public.can_subscribe_route_location('route:r2'), true, 'WashHQ can subscribe');
select pg_temp.jwt('99999999-9999-4999-8999-999999999999', 'route:r1');
select is(public.can_subscribe_route_location('route:r1'), false, 'a stranger cannot subscribe');

-- Realtime's read check selects rows whose topic matches realtime.topic().
insert into realtime.messages (topic, extension, event, private)
values
  ('route:r1', 'broadcast', 'driver_location', true),
  ('route:r1', 'presence', 'presence', true);

select pg_temp.jwt('11111111-1111-4111-8111-111111111111', 'route:r1');
set local role authenticated;
select is(
  (select count(*)::int from realtime.messages),
  1,
  'C1 receives the R1 broadcast and not presence'
);
reset role;

select pg_temp.jwt('99999999-9999-4999-8999-999999999999', 'route:r1');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 0, 'a stranger receives nothing on R1');
reset role;

select pg_temp.jwt('22222222-2222-4222-8222-222222222222', 'route:r1');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 0, 'C2 receives nothing on R1');
reset role;

select pg_temp.jwt('33333333-3333-4333-8333-333333333333', 'route:r1');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 0, 'a delivered order receives nothing');
reset role;

select pg_temp.jwt('77777777-7777-4777-8777-777777777777', 'route:r1');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 1, 'an admin receives the R1 broadcast');
reset role;

select pg_temp.jwt('77777777-7777-4777-8777-777777777777', 'route:%');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 0, 'route:% does not reveal the R1 broadcast');
reset role;

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
select set_config('realtime.topic', 'route:r1', true);
set local role anon;
select is((select count(*)::int from realtime.messages), 0, 'anon receives nothing');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('route:r1', 'broadcast', 'driver_location', true) $$,
  '42501',
  'new row violates row-level security policy for table "messages"',
  'anon cannot publish'
);
reset role;

select pg_temp.jwt('55555555-5555-4555-8555-555555555555', 'route:r1');
set local role authenticated;
select lives_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('route:r1', 'broadcast', 'driver_location', true) $$,
  'D1 can publish a broadcast on R1'
);
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('route:r1', 'presence', 'presence', true) $$,
  '42501',
  'new row violates row-level security policy for table "messages"',
  'presence is not allowed on the route channel'
);
reset role;

select pg_temp.jwt('11111111-1111-4111-8111-111111111111', 'route:r1');
set local role authenticated;
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('route:r1', 'broadcast', 'driver_location', true) $$,
  '42501',
  'new row violates row-level security policy for table "messages"',
  'a customer cannot publish'
);
reset role;

select pg_temp.jwt('66666666-6666-4666-8666-666666666666', 'route:r1');
set local role authenticated;
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('route:r1', 'broadcast', 'driver_location', true) $$,
  '42501',
  'new row violates row-level security policy for table "messages"',
  'D2 cannot publish on R1'
);
reset role;

select pg_temp.jwt('55555555-5555-4555-8555-555555555555', 'route:%');
set local role authenticated;
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('route:%', 'broadcast', 'driver_location', true) $$,
  '42501',
  'new row violates row-level security policy for table "messages"',
  'a wildcard topic cannot be published'
);
reset role;

select * from finish();
rollback;
