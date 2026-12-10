-- pgTAP for migration 0010. Local database only (`supabase test db --local`).

begin;
select plan(46);

select ok(
  (select c.relrowsecurity
   from pg_class c
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'push_dispatches'),
  'push_dispatches enables row level security'
);

select is(
  (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'push_dispatches'),
  0,
  'push_dispatches has no client policies'
);

select ok(
  not has_table_privilege('authenticated', 'public.push_dispatches', 'select'),
  'authenticated cannot read push_dispatches'
);
select ok(
  not has_table_privilege('anon', 'public.push_dispatches', 'insert'),
  'anon cannot insert push_dispatches'
);
select ok(
  has_table_privilege('service_role', 'public.push_dispatches', 'select'),
  'service role can read push_dispatches'
);
select ok(
  has_table_privilege('service_role', 'public.push_dispatches', 'update'),
  'service role can update push_dispatches'
);

select ok(
  not has_schema_privilege('authenticated', 'private', 'usage'),
  'authenticated cannot use the private schema'
);
select ok(
  not has_table_privilege('authenticated', 'private.push_dispatch', 'select'),
  'authenticated cannot read the push URL or secret'
);

select ok(
  not has_function_privilege('authenticated', 'public.dispatch_push(uuid,text,text,jsonb,text,text)', 'execute'),
  'authenticated cannot call dispatch_push'
);
select ok(
  not has_function_privilege('anon', 'public.dispatch_push(uuid,text,text,jsonb,text,text)', 'execute'),
  'anon cannot call dispatch_push'
);
select ok(
  not has_function_privilege('authenticated', 'public.enqueue_laundry_status_push()', 'execute'),
  'authenticated cannot call the laundry trigger function'
);

select has_column('public', 'notifications', 'dedupe_key', 'inbox rows can record the dedupe key');
select ok(
  exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'push_dispatches_user_idx'
  ),
  'push_dispatches.user_id is indexed'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'c3111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'push-member@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Alex Member"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'c3222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'push-driver-1@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Driver One"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'c3333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'push-driver-2@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Driver Two"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true
where id in ('c3222222-2222-4222-8222-222222222222', 'c3333333-3333-4333-8333-333333333333');

insert into public.orders (id, user_id, stage, bag_count, estimated_bag_count, scheduled_for)
values (
  'd3111111-1111-4111-8111-111111111111',
  'c3111111-1111-4111-8111-111111111111',
  'scheduled',
  1,
  1,
  '2026-07-01T18:00:00Z'
);

select is(
  (select count(*)::int from public.push_dispatches where dedupe_key like 'laundry:d3111111-1111-4111-8111-111111111111:%'),
  0,
  'scheduling an order does not send a status push'
);

update public.bags set custody = 'picked_up' where order_id = 'd3111111-1111-4111-8111-111111111111';

select is(
  (select stage::text from public.orders where id = 'd3111111-1111-4111-8111-111111111111'),
  'picked_up',
  'the last scanned bag moves the order to picked up'
);
select is(
  (select event || '|' || (facts->>'bagCount') || '|' || url
   from public.push_dispatches
   where dedupe_key = 'laundry:d3111111-1111-4111-8111-111111111111:picked_up'),
  'laundry.picked_up|1|/orders/d3111111-1111-4111-8111-111111111111',
  'picked up records the real bag count and the order link'
);

update public.bags set custody = 'at_washhq' where order_id = 'd3111111-1111-4111-8111-111111111111';
update public.bags set custody = 'counted' where order_id = 'd3111111-1111-4111-8111-111111111111';
update public.bags set custody = 'washing' where order_id = 'd3111111-1111-4111-8111-111111111111';
update public.bags set custody = 'ready' where order_id = 'd3111111-1111-4111-8111-111111111111';

select is(
  (select event || '|' || url
   from public.push_dispatches
   where dedupe_key = 'laundry:d3111111-1111-4111-8111-111111111111:at_washhq'),
  'laundry.at_washhq|/orders/d3111111-1111-4111-8111-111111111111',
  'arriving at WashHQ is its own stage push'
);
select is(
  (select count(*)::int from public.push_dispatches where dedupe_key like 'laundry:d3111111-1111-4111-8111-111111111111:%'),
  2,
  'counting and washing do not send another status push'
);

update public.bags set custody = 'out_for_delivery' where order_id = 'd3111111-1111-4111-8111-111111111111';

select is(
  (select event || '|' || (facts->>'bagCount') || '|' || coalesce(facts->>'driverName', '') || '|' || url
   from public.push_dispatches
   where dedupe_key = 'laundry:d3111111-1111-4111-8111-111111111111:out_for_return'),
  'laundry.out_for_return|1||/orders/d3111111-1111-4111-8111-111111111111',
  'out for return keeps the bag count and omits a missing driver'
);

update public.bags set custody = 'delivered' where order_id = 'd3111111-1111-4111-8111-111111111111';

select is(
  (select stage::text from public.orders where id = 'd3111111-1111-4111-8111-111111111111'),
  'delivered',
  'delivered custody closes the order'
);
select is(
  (select event || '|' || (facts->>'bagCount') || '|' || url
   from public.push_dispatches
   where dedupe_key = 'laundry:d3111111-1111-4111-8111-111111111111:delivered'),
  'laundry.delivered|1|/orders/d3111111-1111-4111-8111-111111111111',
  'delivered records the real bag count and the order link'
);

select public.dispatch_push(
  'c3111111-1111-4111-8111-111111111111',
  'laundry:d3111111-1111-4111-8111-111111111111:delivered',
  'laundry.delivered',
  '{"bagCount": 1}'::jsonb,
  'home',
  '/orders/d3111111-1111-4111-8111-111111111111'
);
update public.bags set custody = 'delivered' where order_id = 'd3111111-1111-4111-8111-111111111111';

select is(
  (select count(*)::int from public.push_dispatches where dedupe_key like 'laundry:d3111111-1111-4111-8111-111111111111:%'),
  4,
  'each laundry stage push is recorded once'
);

-- Driver assignment is the assigned_driver_id change on a stop.
update public.stops set
  assigned_driver_id = 'c3222222-2222-4222-8222-222222222222',
  customer_name = 'Alex Member',
  service_date = '2026-07-01',
  seq = 1
where order_id = 'd3111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

select is(
  (select event || '|' || (facts->>'kind') || '|' || coalesce(facts->>'customerName', '') || '|' || (facts->>'serviceDate') || '|' || url
   from public.push_dispatches
   where dedupe_key = 'assign:' || (
     select id::text from public.stops
     where order_id = 'd3111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup'
   ) || ':c3222222-2222-4222-8222-222222222222'),
  'driver.stop_assigned|laundry_pickup||2026-07-01|/stop/' || (
     select id::text from public.stops
     where order_id = 'd3111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup'
   ),
  'assignment records the stop and the date, not the customer name'
);

update public.stops set notes = 'gate code'
where order_id = 'd3111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

select is(
  (select count(*)::int from public.push_dispatches where dedupe_key like 'assign:%:c3222222-2222-4222-8222-222222222222'),
  1,
  'saving a stop without changing the driver does not send again'
);

update public.stops set
  assigned_driver_id = 'c3333333-3333-4333-8333-333333333333',
  seq = 1
where order_id = 'd3111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

select is(
  (select count(*)::int from public.push_dispatches
   where dedupe_key like 'assign:' || (
     select id::text from public.stops
     where order_id = 'd3111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup'
   ) || ':%'),
  2,
  'a different driver gets their own assignment push'
);

update public.stops set
  assigned_driver_id = 'c3222222-2222-4222-8222-222222222222',
  seq = 1
where order_id = 'd3111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

select is(
  (select count(*)::int from public.push_dispatches
   where dedupe_key like 'assign:' || (
     select id::text from public.stops
     where order_id = 'd3111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup'
   ) || ':%'),
  2,
  'giving the stop back to the first driver does not duplicate their push'
);

insert into public.retail_orders (id, user_id, status, subtotal_cents)
values ('d3222222-2222-4222-8222-222222222222', 'c3111111-1111-4111-8111-111111111111', 'paid', 1800);

select is(
  (select count(*)::int from public.push_dispatches where dedupe_key like 'retail:d3222222-2222-4222-8222-222222222222:%'),
  0,
  'a paid retail order does not push until the status changes'
);

insert into public.stops (
  service_date, seq, kind, status, assigned_driver_id, retail_order_id, retailer_id,
  customer_name, address_line, lat, lng
) values (
  '2026-07-02', 1, 'retail_store_pickup', 'pending', 'c3222222-2222-4222-8222-222222222222',
  'd3222222-2222-4222-8222-222222222222', 'cvs',
  'CVS', '1201 N Tustin Ave', 33.755, -117.835
);

select is(
  (select (facts->>'kind') || '|' || coalesce(facts->>'customerName', '') || '|' || (facts->>'serviceDate') || '|' || url
   from public.push_dispatches
   where user_id = 'c3222222-2222-4222-8222-222222222222'
     and dedupe_key like 'assign:%:c3222222-2222-4222-8222-222222222222'
     and facts->>'kind' = 'retail_store_pickup'),
  'retail_store_pickup||2026-07-02|/stop/' || (
    select id::text from public.stops
    where retail_order_id = 'd3222222-2222-4222-8222-222222222222' and kind = 'retail_store_pickup'
  ),
  'inserting an assigned store pickup notifies the driver without a customer name'
);

update public.stops set status = 'completed'
where retail_order_id = 'd3222222-2222-4222-8222-222222222222' and kind = 'retail_store_pickup';

select is(
  (select status from public.retail_orders where id = 'd3222222-2222-4222-8222-222222222222'),
  'out_for_delivery',
  'completing the store pickup marks the order out for delivery'
);
select is(
  (select event || '|' || url
   from public.push_dispatches
   where dedupe_key = 'retail:d3222222-2222-4222-8222-222222222222:out_for_delivery'),
  'retail.out_for_delivery|/orders/d3222222-2222-4222-8222-222222222222',
  'retail out for delivery keeps the order link'
);

update public.stops set status = 'completed'
where retail_order_id = 'd3222222-2222-4222-8222-222222222222' and kind = 'retail_dropoff';

select is(
  (select status from public.retail_orders where id = 'd3222222-2222-4222-8222-222222222222'),
  'delivered',
  'completing the drop-off marks the order delivered'
);
select is(
  (select event || '|' || url
   from public.push_dispatches
   where dedupe_key = 'retail:d3222222-2222-4222-8222-222222222222:delivered'),
  'retail.delivered|/orders/d3222222-2222-4222-8222-222222222222',
  'retail delivered keeps the order link'
);

update public.retail_orders set status = 'out_for_delivery'
where id = 'd3222222-2222-4222-8222-222222222222';

select is(
  (select count(*)::int from public.push_dispatches where dedupe_key like 'retail:d3222222-2222-4222-8222-222222222222:%'),
  2,
  'repeating a retail status does not send that push again'
);

select is(public.flush_queued_pushes(), 0, 'an empty quiet-hours queue flushes nothing');

-- B-42: the same phone token follows whoever is signed in.
select set_config('request.jwt.claims', '{"sub":"c3111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', 'c3111111-1111-4111-8111-111111111111', true);
set local role authenticated;
select lives_ok(
  $$select public.register_push_token('ExponentPushToken[same-phone]', 'ios', 'consumer')$$,
  'member A registers this phone'
);
reset role;

select is(
  (select user_id::text from public.push_tokens where token = 'ExponentPushToken[same-phone]'),
  'c3111111-1111-4111-8111-111111111111',
  'the token starts on member A'
);

select set_config('request.jwt.claims', '{"sub":"c3222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', 'c3222222-2222-4222-8222-222222222222', true);
set local role authenticated;
select lives_ok(
  $$select public.register_push_token('ExponentPushToken[same-phone]', 'ios', 'driver')$$,
  'member B registers the same phone'
);
reset role;

select is(
  (select count(*)::int from public.push_tokens where token = 'ExponentPushToken[same-phone]'),
  1,
  'the phone has one token row'
);
select is(
  (select user_id::text || '|' || app from public.push_tokens where token = 'ExponentPushToken[same-phone]'),
  'c3222222-2222-4222-8222-222222222222|driver',
  'the token moved to member B'
);

select set_config('request.jwt.claims', '{"sub":"c3111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', 'c3111111-1111-4111-8111-111111111111', true);
set local role authenticated;
select throws_ok(
  $$insert into public.push_tokens (user_id, token, platform, app) values ('c3111111-1111-4111-8111-111111111111', 'ExponentPushToken[direct]', 'ios', 'consumer')$$,
  '42501',
  'permission denied for table push_tokens',
  'members cannot insert push tokens directly'
);
select lives_ok(
  $$select public.unregister_push_token('ExponentPushToken[same-phone]')$$,
  'member A cannot see member B through unregister'
);
reset role;
select is(
  (select count(*)::int from public.push_tokens where token = 'ExponentPushToken[same-phone]'),
  1,
  'member A did not remove member B''s token'
);

select set_config('request.jwt.claims', '{"sub":"c3222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', 'c3222222-2222-4222-8222-222222222222', true);
set local role authenticated;
select lives_ok(
  $$select public.unregister_push_token('ExponentPushToken[same-phone]')$$,
  'member B unregisters on sign-out'
);
reset role;
select is(
  (select count(*)::int from public.push_tokens where token = 'ExponentPushToken[same-phone]'),
  0,
  'sign-out removes this phone token'
);

-- B-45: a push failure must not roll back the status change.
-- Clear the member JWT so provisioning is not treated as that member.
select set_config('request.jwt.claims', '', true);
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', '', true);

create or replace function public.dispatch_push(
  p_user uuid,
  p_dedupe text,
  p_event text,
  p_facts jsonb,
  p_icon text,
  p_url text
) returns void
language plpgsql
as $$
begin
  raise exception 'forced dedupe failure';
end;
$$;

insert into public.orders (id, user_id, stage, bag_count, estimated_bag_count, scheduled_for)
values (
  'd3333333-3333-4333-8333-333333333333',
  'c3111111-1111-4111-8111-111111111111',
  'scheduled',
  1,
  1,
  '2026-07-04T18:00:00Z'
);
update public.bags set custody = 'picked_up' where order_id = 'd3333333-3333-4333-8333-333333333333';

select is(
  (select stage::text from public.orders where id = 'd3333333-3333-4333-8333-333333333333'),
  'picked_up',
  'a failed push enqueue does not roll back pickup'
);
select is(
  (select count(*)::int from public.push_dispatches where dedupe_key like 'laundry:d3333333-3333-4333-8333-333333333333:%'),
  0,
  'the failed push did not leave a dispatch row'
);

select * from finish();
rollback;
