-- B-210. The 0012 pgTAP file rewrites a copy of post_push_http and never
-- calls the installed function. It also skips the retail and stop triggers
-- and never checks that authenticated cannot read private.http_dispatch_errors.
--
-- This file calls the installed functions. When the test role is superuser
-- it renames the real net.http_post so the shipped body fails. Otherwise it
-- lets the shipped body queue a request. Either way the customer write commits
-- and the failure, when there is one, is visible.

begin;
select plan(8);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'c210c210-c210-4210-8210-210210210210',
  'authenticated', 'authenticated', 'dispatch-coverage@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Coverage"}',
  now(), now(), '', '', '', '', false, false
);

insert into private.push_dispatch (id, function_url, secret)
values (1, 'https://example.test/functions/v1/send-push', 'coverage-push-secret')
on conflict (id) do update
  set function_url = excluded.function_url,
      secret = excluded.secret;

-- Rename the real net.http_post when we are allowed to. The shipped
-- post_push_http keeps calling that name, so this is not a rewritten copy.
do $$
begin
  if (select rolsuper from pg_roles where rolname = current_user) then
    execute 'alter function net.http_post(text, jsonb, jsonb, jsonb, integer) rename to http_post_b210_real';
    perform set_config('b210.hidden', '1', true);
  else
    perform set_config('b210.hidden', '0', true);
  end if;
exception
  when others then
    perform set_config('b210.hidden', '0', true);
end $$;

insert into public.retail_orders (id, user_id, status, subtotal_cents)
values (
  'd210d210-d210-4210-8210-210210210210',
  'c210c210-c210-4210-8210-210210210210',
  'paid',
  1200
);

update public.retail_orders
  set status = 'out_for_delivery'
  where id = 'd210d210-d210-4210-8210-210210210210';

select is(
  (select status from public.retail_orders where id = 'd210d210-d210-4210-8210-210210210210'),
  'out_for_delivery',
  'a retail status change commits when the push post fails or is queued'
);
select ok(
  (
    current_setting('b210.hidden', true) = '1'
    and exists (
      select 1 from private.http_dispatch_errors
      where source = 'enqueue_retail_status_push'
    )
  )
  or exists (
    select 1 from net.http_request_queue
    where url = 'https://example.test/functions/v1/send-push'
  )
  or exists (
    select 1 from private.http_dispatch_errors
    where source in ('enqueue_retail_status_push', 'dispatch_push')
  ),
  'the shipped retail push either queued a request or recorded the failure'
);

insert into public.orders (id, user_id, stage, bag_count, estimated_bag_count, scheduled_for)
values (
  'e210e210-e210-4210-8210-210210210210',
  'c210c210-c210-4210-8210-210210210210',
  'scheduled', 1, 1, '2026-07-02T18:00:00Z'
);

update public.stops
  set assigned_driver_id = 'c210c210-c210-4210-8210-210210210210',
      service_date = '2026-07-02',
      seq = 1
  where order_id = 'e210e210-e210-4210-8210-210210210210'
    and kind = 'laundry_pickup';

select is(
  (select count(*)::int from public.stops
    where order_id = 'e210e210-e210-4210-8210-210210210210'
      and assigned_driver_id = 'c210c210-c210-4210-8210-210210210210'),
  1,
  'a stop assignment commits when the push post fails or is queued'
);
select ok(
  (
    current_setting('b210.hidden', true) = '1'
    and exists (
      select 1 from private.http_dispatch_errors
      where source = 'enqueue_stop_assignment_push'
    )
  )
  or exists (
    select 1 from public.push_dispatches
    where dedupe_key like 'assign:%'
      and user_id = 'c210c210-c210-4210-8210-210210210210'
  )
  or exists (
    select 1 from private.http_dispatch_errors
    where source in ('enqueue_stop_assignment_push', 'dispatch_push')
  ),
  'the shipped stop push either recorded the dispatch or the failure'
);

select is(
  (select coalesce(max(position('coverage-push-secret' in message)), 0)
     from private.http_dispatch_errors
    where source in (
      'enqueue_retail_status_push',
      'enqueue_stop_assignment_push',
      'dispatch_push'
    )),
  0,
  'dispatch errors do not store the push secret'
);

do $$
begin
  perform set_config('request.jwt.claim.sub', 'c210c210-c210-4210-8210-210210210210', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    '{"sub":"c210c210-c210-4210-8210-210210210210","role":"authenticated"}',
    true
  );
end $$;
set local role authenticated;

select throws_ok(
  $$ select count(*) from private.http_dispatch_errors $$,
  '42501',
  'permission denied for schema private',
  'authenticated cannot read http dispatch errors'
);

reset role;
set local role anon;

select throws_ok(
  $$ select count(*) from private.http_dispatch_errors $$,
  '42501',
  'permission denied for schema private',
  'anon cannot read http dispatch errors'
);

reset role;

select ok(
  position('http_post_missing' in pg_get_functiondef('public.post_push_http(jsonb)'::regprocedure)) = 0
    and position('net.http_post' in pg_get_functiondef('public.post_push_http(jsonb)'::regprocedure)) > 0,
  'the installed post_push_http still calls net.http_post'
);

select * from finish();
rollback;
