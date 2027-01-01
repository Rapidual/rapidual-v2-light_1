-- Private order- and bags- broadcasts from migration 0008.
-- Triggers publish through realtime.send. Payloads stay limited to the fields
-- the apps render. A failure inside realtime.send must not roll back the write.
-- The documented rollback drops the triggers, functions, and policies.

begin;
select plan(32);

insert into public.routes (id, name, city, service_day) values
  ('qa-r1', 'QA Route', 'Santa Ana', 1);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'c1111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'qa-owner@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Owner"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'c2222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'qa-other@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Other"}', now(), now(), '', '', '', '', false, false);

insert into public.orders (id, user_id, stage, bag_count, scheduled_for, route_id) values
  ('b1111111-1111-4111-8111-111111111111', 'c1111111-1111-4111-8111-111111111111', 'scheduled', 1, now() + interval '1 day', 'qa-r1');

select has_trigger('public', 'orders', 'orders_broadcast_change', 'orders_broadcast_change exists');
select has_trigger('public', 'bags', 'bags_broadcast_change', 'bags_broadcast_change exists');
select trigger_is(
  'public', 'orders', 'orders_broadcast_change', 'public', 'broadcast_order_change',
  'orders_broadcast_change calls broadcast_order_change'
);
select trigger_is(
  'public', 'bags', 'bags_broadcast_change', 'public', 'broadcast_bag_change',
  'bags_broadcast_change calls broadcast_bag_change'
);
select is(
  (
    select tgtype::int from pg_trigger
    where tgname = 'orders_broadcast_change'
      and tgrelid = 'public.orders'::regclass
      and not tgisinternal
  ),
  17,
  'orders_broadcast_change fires after update for each row'
);
select is(
  (
    select tgtype::int from pg_trigger
    where tgname = 'bags_broadcast_change'
      and tgrelid = 'public.bags'::regclass
      and not tgisinternal
  ),
  29,
  'bags_broadcast_change fires after insert, update, and delete for each row'
);

delete from realtime.messages;
update public.orders
  set updated_at = now() + interval '1 minute'
  where id = 'b1111111-1111-4111-8111-111111111111';

select is(
  (select payload - 'id' from realtime.messages where topic = 'order-b1111111-1111-4111-8111-111111111111' and event = 'UPDATE'),
  (
    select jsonb_build_object('stage', stage, 'updated_at', updated_at, 'bag_count', bag_count)
    from public.orders
    where id = 'b1111111-1111-4111-8111-111111111111'
  ),
  'an order update broadcasts only stage, updated_at, and bag_count'
);
select is(
  (
    select extension || ':' || private::text
    from realtime.messages
    where topic = 'order-b1111111-1111-4111-8111-111111111111' and event = 'UPDATE'
  ),
  'broadcast:true',
  'the order broadcast is a private broadcast'
);

delete from realtime.messages;
insert into public.bags (order_id, tag_id, seq)
values ('b1111111-1111-4111-8111-111111111111', 'RPL-QA-INS', 2);

select is(
  (select payload - 'id' from realtime.messages where topic = 'bags-b1111111-1111-4111-8111-111111111111' and event = 'change'),
  jsonb_build_object('order_id', 'b1111111-1111-4111-8111-111111111111'::uuid),
  'a bag insert broadcasts only order_id'
);

delete from realtime.messages;
update public.bags
  set custody_at = now() + interval '2 minutes'
  where order_id = 'b1111111-1111-4111-8111-111111111111' and seq = 2;

select is(
  (select payload - 'id' from realtime.messages where topic = 'bags-b1111111-1111-4111-8111-111111111111' and event = 'change'),
  jsonb_build_object('order_id', 'b1111111-1111-4111-8111-111111111111'::uuid),
  'a bag update broadcasts only order_id'
);

delete from realtime.messages;
delete from public.bags where order_id = 'b1111111-1111-4111-8111-111111111111' and seq = 2;

select is(
  (select payload - 'id' from realtime.messages where topic = 'bags-b1111111-1111-4111-8111-111111111111' and event = 'change'),
  jsonb_build_object('order_id', 'b1111111-1111-4111-8111-111111111111'::uuid),
  'a bag delete broadcasts only order_id'
);
select is(
  (
    select extension || ':' || private::text
    from realtime.messages
    where topic = 'bags-b1111111-1111-4111-8111-111111111111' and event = 'change'
  ),
  'broadcast:true',
  'the bag broadcast is a private broadcast'
);

delete from realtime.messages;
insert into realtime.messages (topic, extension, event, payload, private) values
  ('order-b1111111-1111-4111-8111-111111111111', 'broadcast', 'UPDATE', '{"stage":"scheduled","bag_count":1}', true),
  ('bags-b1111111-1111-4111-8111-111111111111', 'broadcast', 'change', '{"order_id":"b1111111-1111-4111-8111-111111111111"}', true);

create function pg_temp.qa_jwt(p_sub text, p_role text, p_topic text) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_sub, true);
  perform set_config('request.jwt.claim.role', p_role, true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_sub, 'role', p_role)::text,
    true
  );
  perform set_config('realtime.topic', p_topic, true);
end $$;

select pg_temp.qa_jwt('c1111111-1111-4111-8111-111111111111', 'authenticated', 'order-b1111111-1111-4111-8111-111111111111');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 1, 'the owner can read the order- broadcast');
reset role;

select pg_temp.qa_jwt('c1111111-1111-4111-8111-111111111111', 'authenticated', 'bags-b1111111-1111-4111-8111-111111111111');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 1, 'the owner can read the bags- broadcast');
reset role;

select pg_temp.qa_jwt('c2222222-2222-4222-8222-222222222222', 'authenticated', 'order-b1111111-1111-4111-8111-111111111111');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 0, 'another customer cannot read the order- broadcast');
reset role;

select pg_temp.qa_jwt('c2222222-2222-4222-8222-222222222222', 'authenticated', 'bags-b1111111-1111-4111-8111-111111111111');
set local role authenticated;
select is((select count(*)::int from realtime.messages), 0, 'another customer cannot read the bags- broadcast');
reset role;

select pg_temp.qa_jwt('', 'anon', 'order-b1111111-1111-4111-8111-111111111111');
set local role anon;
select is((select count(*)::int from realtime.messages), 0, 'anon cannot read the order- broadcast');
reset role;

select pg_temp.qa_jwt('', 'anon', 'bags-b1111111-1111-4111-8111-111111111111');
set local role anon;
select is((select count(*)::int from realtime.messages), 0, 'anon cannot read the bags- broadcast');
reset role;

-- Rollback from the migration header. This transaction rolls the drops back.
-- Forcing realtime.send to raise needs its owner (supabase_admin). That check
-- is scripts/broadcast-send-failure.sql, run by CI after the database starts.
set role supabase_realtime_admin;
drop policy if exists "assigned driver sends route location" on realtime.messages;
drop policy if exists "route members receive location" on realtime.messages;
drop policy if exists "order members receive order channels" on realtime.messages;
reset role;
drop trigger if exists orders_broadcast_change on public.orders;
drop trigger if exists bags_broadcast_change on public.bags;
drop function if exists public.broadcast_order_change();
drop function if exists public.broadcast_bag_change();
drop function if exists public.can_read_order_channel(text);
drop function if exists public.order_channel_id(text);
drop function if exists public.can_subscribe_route_location(text);
drop function if exists public.can_publish_route_location(text);
drop function if exists public.route_channel_id(text);
drop function if exists public.release_stripe_event(text, uuid);
drop function if exists public.complete_stripe_event(text, uuid);
drop function if exists public.claim_stripe_event(text, text);
drop table if exists public.stripe_events;

select hasnt_trigger('public', 'orders', 'orders_broadcast_change', 'rollback drops orders_broadcast_change');
select hasnt_trigger('public', 'bags', 'bags_broadcast_change', 'rollback drops bags_broadcast_change');
select hasnt_function('public', 'broadcast_order_change', 'rollback drops broadcast_order_change');
select hasnt_function('public', 'broadcast_bag_change', 'rollback drops broadcast_bag_change');
select hasnt_function('public', 'can_read_order_channel', array['text'], 'rollback drops can_read_order_channel');
select hasnt_function('public', 'order_channel_id', array['text'], 'rollback drops order_channel_id');
select hasnt_function('public', 'can_subscribe_route_location', array['text'], 'rollback drops can_subscribe_route_location');
select hasnt_function('public', 'can_publish_route_location', array['text'], 'rollback drops can_publish_route_location');
select hasnt_function('public', 'route_channel_id', array['text'], 'rollback drops route_channel_id');
select hasnt_function('public', 'release_stripe_event', array['text', 'uuid'], 'rollback drops release_stripe_event');
select hasnt_function('public', 'complete_stripe_event', array['text', 'uuid'], 'rollback drops complete_stripe_event');
select hasnt_function('public', 'claim_stripe_event', array['text', 'text'], 'rollback drops claim_stripe_event');
select hasnt_table('public', 'stripe_events', 'rollback drops stripe_events');
select is_empty(
  $$ select polname from pg_policy
     where polrelid = 'realtime.messages'::regclass
       and polname in (
         'assigned driver sends route location',
         'route members receive location',
         'order members receive order channels'
       ) $$,
  'rollback drops the migration 0008 realtime policies'
);

select * from finish();
rollback;
