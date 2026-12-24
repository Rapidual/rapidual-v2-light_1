-- pgTAP for private order-{orderId} and bags-{orderId} channels (migration 0008).
-- Clients subscribe with postgres_changes. Joining still needs broadcast SELECT.

begin;
select plan(29);

do $$
declare
  part text := 'messages_' || to_char((now() at time zone 'utc'), 'YYYY_MM_DD');
begin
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

select is(
  public.order_channel_id('order-a1111111-1111-4111-8111-111111111111')::text,
  'a1111111-1111-4111-8111-111111111111',
  'an order topic parses'
);
select is(
  public.order_channel_id('bags-a1111111-1111-4111-8111-111111111111')::text,
  'a1111111-1111-4111-8111-111111111111',
  'a bags topic parses'
);
select is(public.order_channel_id('order-'), null, 'an empty order id is rejected');
select is(public.order_channel_id('order-%'), null, 'an order wildcard is rejected');
select is(public.order_channel_id('bags-%'), null, 'a bags wildcard is rejected');
select is(
  public.order_channel_id('order-a1111111-1111-4111-8111-111111111111:extra'),
  null,
  'an extra segment is rejected'
);
select is(public.order_channel_id('route:r1'), null, 'a route topic is not an order channel');

insert into public.routes (id, name, city, service_day) values
  ('r1', 'Route 1', 'Santa Ana', 1),
  ('r2', 'Route 2', 'Irvine', 2);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'oc1@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"C1"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'oc2@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"C2"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'oc3@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"C3"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'oc4@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"C4"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'od1@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"D1"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '66666666-6666-4666-8666-666666666666', 'authenticated', 'authenticated', 'od2@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"D2"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '77777777-7777-4777-8777-777777777777', 'authenticated', 'authenticated', 'oadmin@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Admin"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '88888888-8888-4888-8888-888888888888', 'authenticated', 'authenticated', 'ohq@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"WashHQ"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', '99999999-9999-4999-8999-999999999999', 'authenticated', 'authenticated', 'ostranger@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Stranger"}', now(), now(), '', '', '', '', false, false);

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

select pg_temp.jwt('11111111-1111-4111-8111-111111111111', 'order-a1111111-1111-4111-8111-111111111111');
select is(public.can_read_order_channel('order-a1111111-1111-4111-8111-111111111111'), true, 'C1 can receive their order channel');
select is(public.can_read_order_channel('bags-a1111111-1111-4111-8111-111111111111'), true, 'C1 can receive their bags channel');
select is(public.can_read_order_channel('order-a2222222-2222-4222-8222-222222222222'), false, 'C1 cannot receive C2''s order channel');
select pg_temp.jwt('55555555-5555-4555-8555-555555555555', 'order-a1111111-1111-4111-8111-111111111111');
select is(public.can_read_order_channel('order-a1111111-1111-4111-8111-111111111111'), true, 'the assigned driver can receive');
select pg_temp.jwt('66666666-6666-4666-8666-666666666666', 'order-a1111111-1111-4111-8111-111111111111');
select is(public.can_read_order_channel('order-a1111111-1111-4111-8111-111111111111'), false, 'an unassigned driver cannot receive');
select pg_temp.jwt('77777777-7777-4777-8777-777777777777', 'bags-a2222222-2222-4222-8222-222222222222');
select is(public.can_read_order_channel('bags-a2222222-2222-4222-8222-222222222222'), true, 'an admin can receive any order channel');
select pg_temp.jwt('88888888-8888-4888-8888-888888888888', 'order-a2222222-2222-4222-8222-222222222222');
select is(public.can_read_order_channel('order-a2222222-2222-4222-8222-222222222222'), true, 'WashHQ can receive any order channel');
select pg_temp.jwt('99999999-9999-4999-8999-999999999999', 'order-a1111111-1111-4111-8111-111111111111');
select is(public.can_read_order_channel('order-a1111111-1111-4111-8111-111111111111'), false, 'a stranger cannot receive');
select pg_temp.jwt('33333333-3333-4333-8333-333333333333', 'order-a3333333-3333-4333-8333-333333333333');
select is(public.can_read_order_channel('order-a3333333-3333-4333-8333-333333333333'), true, 'the customer can receive a delivered order channel');
select pg_temp.jwt('44444444-4444-4444-8444-444444444444', 'order-a1111111-1111-4111-8111-111111111111');
select is(public.can_read_order_channel('order-a1111111-1111-4111-8111-111111111111'), false, 'an address without the order cannot receive');

insert into realtime.messages (topic, extension, event, private) values
  ('order-a1111111-1111-4111-8111-111111111111', 'broadcast', 'postgres_changes', true),
  ('order-a1111111-1111-4111-8111-111111111111', 'presence', 'presence', true),
  ('bags-a1111111-1111-4111-8111-111111111111', 'broadcast', 'postgres_changes', true);

select pg_temp.jwt('11111111-1111-4111-8111-111111111111', 'order-a1111111-1111-4111-8111-111111111111');
set local role authenticated;
select ok(
  (select count(*) from realtime.messages where extension = 'broadcast') >= 1
    and (select count(*) from realtime.messages where extension = 'presence') = 0,
  'C1 receives the order topic and not presence'
);
reset role;

select pg_temp.jwt('11111111-1111-4111-8111-111111111111', 'bags-a1111111-1111-4111-8111-111111111111');
set local role authenticated;
select ok(
  (select count(*) from realtime.messages where extension = 'broadcast') >= 1,
  'C1 receives the bags topic'
);
reset role;

select pg_temp.jwt('99999999-9999-4999-8999-999999999999', 'order-a1111111-1111-4111-8111-111111111111');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 0, 'a stranger receives nothing');
reset role;

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
select set_config('realtime.topic', 'order-a1111111-1111-4111-8111-111111111111', true);
set local role anon;
select is((select count(*)::int from realtime.messages), 0, 'anon receives nothing');
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('order-a1111111-1111-4111-8111-111111111111', 'broadcast', 'x', true) $$,
  '42501',
  'new row violates row-level security policy for table "messages"',
  'anon cannot publish on an order channel'
);
reset role;

select pg_temp.jwt('11111111-1111-4111-8111-111111111111', 'order-a1111111-1111-4111-8111-111111111111');
set local role authenticated;
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('order-a1111111-1111-4111-8111-111111111111', 'broadcast', 'x', true) $$,
  '42501',
  'new row violates row-level security policy for table "messages"',
  'the customer cannot publish on the order channel'
);
reset role;

select pg_temp.jwt('55555555-5555-4555-8555-555555555555', 'bags-a1111111-1111-4111-8111-111111111111');
set local role authenticated;
select throws_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('bags-a1111111-1111-4111-8111-111111111111', 'broadcast', 'x', true) $$,
  '42501',
  'new row violates row-level security policy for table "messages"',
  'the assigned driver cannot publish on the bags channel'
);
reset role;

set local role service_role;
select lives_ok(
  $$ insert into realtime.messages (topic, extension, event, private)
     values ('order-a1111111-1111-4111-8111-111111111111', 'broadcast', 'server', true) $$,
  'service role can publish'
);
reset role;

update public.orders
  set updated_at = '2026-06-01T19:00:00Z'
  where id = 'a1111111-1111-4111-8111-111111111111';

select is(
  (
    select payload->>'stage'
    from realtime.messages
    where topic = 'order-a1111111-1111-4111-8111-111111111111' and event = 'UPDATE'
    order by inserted_at desc
    limit 1
  ),
  (select stage::text from public.orders where id = 'a1111111-1111-4111-8111-111111111111'),
  'an order update publishes the stored stage'
);
select ok(
  (
    select payload ? 'bag_count'
      and not (payload ? 'user_id')
      and not (payload ? 'preferences')
      and not (payload ? 'stripe_payment_intent_id')
    from realtime.messages
    where topic = 'order-a1111111-1111-4111-8111-111111111111' and event = 'UPDATE'
    order by inserted_at desc
    limit 1
  ),
  'the order broadcast omits customer and payment fields'
);

select pg_temp.jwt('11111111-1111-4111-8111-111111111111', 'order-a1111111-1111-4111-8111-111111111111');
set local role authenticated;
select ok(
  (select count(*) from realtime.messages where event = 'UPDATE' and payload->>'stage' is not null) >= 1,
  'the order owner receives the order-status broadcast'
);
reset role;

select pg_temp.jwt('22222222-2222-4222-8222-222222222222', 'order-a1111111-1111-4111-8111-111111111111');
set local role authenticated;
select is(
  (select count(*)::int from realtime.messages),
  0,
  'another customer does not receive the order-status broadcast'
);
reset role;

select * from finish();
rollback;
