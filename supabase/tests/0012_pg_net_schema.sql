-- pgTAP for migration 0012. Local database only.
--
-- 0009 and 0010 never reached http_post. run_laundry_charge_retries was
-- called with no private.laundry_retry row, and post_push_http was called
-- with no private.push_dispatch row, so both returned before the schema
-- lookup. On hosted, that lookup is schema extensions, where http_post
-- does not exist. Local pg_net keeps the extension object in schema net,
-- so a lookup that did run would have passed here and still failed hosted.
-- The queue assertion below is what those tests missed. The secret has to
-- travel in x-retry-secret so stripe-retry-laundry can authenticate. It
-- must not appear in the body or in any other header.

begin;
select plan(15);

select ok(
  position('net.http_post' in pg_get_functiondef('public.run_laundry_charge_retries()'::regprocedure)) > 0
    and position('extnamespace' in pg_get_functiondef('public.run_laundry_charge_retries()'::regprocedure)) = 0,
  'laundry retry calls net.http_post and does not read extnamespace'
);
select ok(
  position('net.http_post' in pg_get_functiondef('public.post_push_http(jsonb)'::regprocedure)) > 0
    and position('extnamespace' in pg_get_functiondef('public.post_push_http(jsonb)'::regprocedure)) = 0,
  'push post calls net.http_post and does not read extnamespace'
);
select ok(
  position('exception' in lower(pg_get_functiondef('public.run_laundry_charge_retries()'::regprocedure))) = 0,
  'laundry retry cron does not catch a missing http_post'
);
select ok(
  position('exception' in lower(pg_get_functiondef('public.flush_queued_pushes()'::regprocedure))) = 0,
  'push flush cron does not catch a missing http_post'
);

insert into private.laundry_retry (id, function_url, secret)
values (1, 'https://example.test/functions/v1/stripe-retry-laundry', 'pgnet-retry-secret-7f3a');

select is(
  public.run_laundry_charge_retries(),
  1,
  'a configured retry cron queues one batch'
);
select is(
  (select count(*)::int from net.http_request_queue
    where url = 'https://example.test/functions/v1/stripe-retry-laundry'),
  1,
  'cron retry queues exactly one net.http_request_queue row for that url'
);
select is(
  (select headers->>'x-retry-secret' from net.http_request_queue
    where url = 'https://example.test/functions/v1/stripe-retry-laundry'),
  'pgnet-retry-secret-7f3a',
  'the retry secret is only the x-retry-secret header'
);
select is(
  (select position('pgnet-retry-secret-7f3a' in (headers - 'x-retry-secret')::text)
     from net.http_request_queue
    where url = 'https://example.test/functions/v1/stripe-retry-laundry'),
  0,
  'the retry secret is not copied into any other header'
);
select ok(
  (select
      position('pgnet-retry-secret-7f3a' in queued) = 0
      and position('runDue' in queued) > 0
    from (
      select coalesce(
        case
          when pg_typeof(body)::text = 'jsonb' then body::text
          else convert_from(body, 'utf8')
        end,
        ''
      ) as queued
      from net.http_request_queue
      where url = 'https://example.test/functions/v1/stripe-retry-laundry'
    ) q),
  'the retry body names the batch and does not contain the secret'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'a1211111-1111-4111-8111-111111111111',
  'authenticated', 'authenticated', 'pgnet@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Pg Net"}',
  now(), now(), '', '', '', '', false, false
);

insert into public.orders (id, user_id, stage, bag_count, estimated_bag_count, scheduled_for)
values (
  'a1222222-2222-4222-8222-222222222222',
  'a1211111-1111-4111-8111-111111111111',
  'scheduled',
  1,
  1,
  '2026-07-01T18:00:00Z'
);

insert into private.push_dispatch (id, function_url, secret)
values (1, 'https://example.test/functions/v1/send-push', 'pgnet-push-secret-7f3a');

delete from vault.secrets where name = 'push_dispatch_secret';
select vault.create_secret('pgnet-push-secret-7f3a', 'push_dispatch_secret', 'push dispatch');

-- The pgTAP role is not a member of supabase_admin, so it cannot rename
-- net.http_post. Reinstall the captured function bodies with that call
-- pointed at a missing function. The source checks above already proved
-- the installed bodies call net.http_post and do not catch the error.
do $$
declare
  push_def text;
  retry_def text;
begin
  push_def := replace(
    pg_get_functiondef('public.post_push_http(jsonb)'::regprocedure),
    'net.http_post',
    'net.http_post_missing'
  );
  retry_def := replace(
    pg_get_functiondef('public.run_laundry_charge_retries()'::regprocedure),
    'net.http_post',
    'net.http_post_missing'
  );
  execute push_def;
  execute retry_def;
end $$;

update public.bags
  set custody = 'picked_up'
  where order_id = 'a1222222-2222-4222-8222-222222222222';

select is(
  (select stage::text from public.orders where id = 'a1222222-2222-4222-8222-222222222222'),
  'picked_up',
  'an order update still commits when http_post is missing'
);
select is(
  (select count(*)::int from private.http_dispatch_errors
    where source = 'enqueue_laundry_status_push' and sqlstate = '42883'),
  1,
  'the failed order push is logged with the missing-function sqlstate'
);
select is(
  (select position('pgnet-push-secret-7f3a' in message) from private.http_dispatch_errors
    where source = 'enqueue_laundry_status_push'),
  0,
  'the error log does not store the push secret'
);

select throws_ok(
  $$ select public.run_laundry_charge_retries() $$,
  '42883',
  $$function net.http_post_missing(url => text, body => jsonb, headers => jsonb, timeout_milliseconds => integer) does not exist$$,
  'laundry retry cron fails when http_post is missing'
);

insert into public.push_dispatches (dedupe_key, user_id, event, not_before)
values (
  'laundry:a1222222-2222-4222-8222-222222222222:quiet',
  'a1211111-1111-4111-8111-111111111111',
  'laundry.delivered',
  now() - interval '1 minute'
);

select lives_ok(
  $$ select public.flush_queued_pushes() $$,
  'a missing http_post stays on the due row instead of aborting the flush'
);
select ok(
  (select attempt_count >= 1 and last_error is not null and dead_at is null
     from public.push_dispatches
    where dedupe_key = 'laundry:a1222222-2222-4222-8222-222222222222:quiet'),
  'the due push is still queued after the first failed post'
);

select * from finish();
rollback;
