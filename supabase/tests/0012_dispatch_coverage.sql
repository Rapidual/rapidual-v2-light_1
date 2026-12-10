-- B-210. Calls the installed post_push_http. The failure path renames
-- net.http_post and requires one http_dispatch_errors row per trigger.
-- A role that cannot rename the function skips those assertions. It does
-- not pass them by accepting a queued request or a dispatch row.

begin;
select plan(10);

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

-- Attempt the rename. Do not look at rolsuper. insufficient_privilege is
-- the only acceptable failure; any other error fails the file.
do $$
begin
  execute 'alter function net.http_post(text, jsonb, jsonb, jsonb, integer) rename to http_post_b210_real';
  perform set_config('b210.renamed', '1', true);
  perform set_config('b210.rename_sqlstate', '', true);
exception
  when insufficient_privilege then
    perform set_config('b210.renamed', '0', true);
    perform set_config('b210.rename_sqlstate', sqlstate, true);
end $$;

select set_config(
  'b210.queued',
  (select count(*)::text from net.http_request_queue),
  true
);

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
  'a retail status change commits when the push post fails'
);

select (
  case
    when current_setting('b210.renamed', true) = '1' then is(
      (select count(*)::int from private.http_dispatch_errors
        where source = 'enqueue_retail_status_push'),
      1,
      'the retail trigger records exactly one dispatch error'
    )
    else skip(1, 'net.http_post rename was not permitted')
  end
) as result;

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
  'a stop assignment commits when the push post fails'
);

select (
  case
    when current_setting('b210.renamed', true) = '1' then is(
      (select count(*)::int from private.http_dispatch_errors
        where source = 'enqueue_stop_assignment_push'),
      1,
      'the stop trigger records exactly one dispatch error'
    )
    else skip(1, 'net.http_post rename was not permitted')
  end
) as result;

select (
  case
    when current_setting('b210.renamed', true) = '1' then ok(
      (select count(*) from private.http_dispatch_errors
        where source in ('enqueue_retail_status_push', 'enqueue_stop_assignment_push')) = 2
      and (select coalesce(max(position('coverage-push-secret' in message)), 0)
             from private.http_dispatch_errors
            where source in ('enqueue_retail_status_push', 'enqueue_stop_assignment_push')) = 0,
      'the two dispatch errors exist and do not store the push secret'
    )
    else skip(1, 'net.http_post rename was not permitted')
  end
) as result;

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

select (
  case
    when current_setting('b210.renamed', true) = '1' then is(
      (select count(*)::int from net.http_request_queue),
      current_setting('b210.queued', true)::int,
      'no request was queued while the post was failing'
    )
    else skip(1, 'net.http_post rename was not permitted')
  end
) as result;

select ok(
  current_setting('b210.renamed', true) = '1'
    or current_setting('b210.rename_sqlstate', true) = '42501',
  'the rename is attempted, and only insufficient_privilege is ignored'
);

select * from finish();
rollback;
