-- B-209. A failed post keeps the dispatch row, a second flush waits its turn,
-- and the fifth failure is a dead letter the run reports.

begin;
select plan(19);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'f17f17f1-7f17-4171-8171-171717171717',
  'authenticated', 'authenticated', 'outbox@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}',
  now(), now(), '', '', '', '', false, false
);

insert into public.orders (id, user_id, stage, bag_count, estimated_bag_count, scheduled_for)
values (
  'a17a17a1-7a17-4171-8171-171717171717',
  'f17f17f1-7f17-4171-8171-171717171717',
  'scheduled', 1, 1, '2026-07-01T18:00:00Z'
);

insert into private.push_dispatch (id, function_url, secret)
values (1, 'https://example.test/functions/v1/send-push', 'outbox-push-secret')
on conflict (id) do update
  set function_url = excluded.function_url, secret = excluded.secret;

do $$
declare
  def text;
begin
  def := replace(
    pg_get_functiondef('public.post_push_http(jsonb)'::regprocedure),
    'net.http_post',
    'net.http_post_missing'
  );
  execute def;
end $$;

update public.bags
  set custody = 'picked_up'
  where order_id = 'a17a17a1-7a17-4171-8171-171717171717';

select is(
  (select stage::text from public.orders where id = 'a17a17a1-7a17-4171-8171-171717171717'),
  'picked_up',
  'the order write commits when the push post fails'
);
select is(
  (select attempt_count from public.push_dispatches
    where dedupe_key = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up'),
  1,
  'the failed push is still in the outbox'
);
select is(
  (select count(*)::int from private.http_dispatch_errors
    where source = 'enqueue_laundry_status_push'),
  1,
  'the trigger source is recorded, not dropped with the row'
);
select is(
  (select position('outbox-push-secret' in coalesce(last_error, ''))
     from public.push_dispatches
    where dedupe_key = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up'),
  0,
  'the dispatch error does not contain the push secret'
);

select is(
  (public.enqueue_customer_push(
    'f17f17f1-7f17-4171-8171-171717171717',
    'laundry:a17a17a1-7a17-4171-8171-171717171717:payment_needed',
    'Payment needed',
    'Your laundry charge did not go through.',
    '/orders/a17a17a1-7a17-4171-8171-171717171717',
    'charge.failed'
  )->>'queued')::boolean,
  true,
  'a payment-needed push is queued with its dedupe key'
);
select is(
  (public.enqueue_customer_push(
    'f17f17f1-7f17-4171-8171-171717171717',
    'laundry:a17a17a1-7a17-4171-8171-171717171717:payment_needed',
    'Payment needed',
    'Your laundry charge did not go through.',
    '/orders/a17a17a1-7a17-4171-8171-171717171717',
    'charge.failed'
  )->>'deduped')::boolean,
  true,
  'the same dedupe key does not create a second push'
);

select is(
  (select count(*)::int from private.backend_errors
    where context->>'dedupe_key' = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up'),
  0,
  'a push retry does not write a backend error'
);

update public.push_dispatches
  set attempt_count = 4,
      next_attempt_at = now() - interval '1 minute'
  where dedupe_key = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up';

select is(public.flush_push_outbox_work(), 0, 'a failed retry is recorded and not counted as sent');
select ok(
  (select dead_at is not null and attempt_count = 5
     from public.push_dispatches
    where dedupe_key = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up'),
  'the fifth failure dead-letters the row'
);
select throws_ok(
  $$ select public.raise_if_push_dead() $$,
  'P0001',
  'push flush has 1 unacknowledged dead letter(s)',
  'a dead letter makes the run fail visibly'
);
select ok(
  (select dead_at is not null
     from public.push_dispatches
    where dedupe_key = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up'),
  'the dead letter is still there after the failure is reported'
);
select is(
  (select count(*)::int from private.backend_errors
    where source = 'flush_push_outbox'
      and context->>'dedupe_key' = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up'
      and acknowledged_at is not null),
  1,
  'the dead letter writes one already-acknowledged backend error'
);
update public.push_dispatches
  set dead_acknowledged_at = now()
  where dedupe_key = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up';
select lives_ok(
  $$ select public.raise_if_push_dead() $$,
  'acknowledging the dead-letter row is the only alert to clear'
);

select ok(
  position('for update skip locked' in lower(pg_get_functiondef('public.flush_push_outbox_work()'::regprocedure))) > 0
    and position('pg_try_advisory_lock' in pg_get_functiondef('public.flush_push_outbox_work()'::regprocedure)) > 0,
  'the flush takes the advisory lock and skips locked rows'
);
select is(
  (select schedule || ' ' || command from cron.job where jobname = 'flush-push-queue'),
  '* * * * * select public.flush_push_outbox_work()',
  'the push flush runs every minute and returns without committing inside the job'
);
select is(
  (select schedule || ' ' || command from cron.job where jobname = 'push-dead-letters'),
  '* * * * * select public.raise_if_push_dead()',
  'a second cron job raises when a dead letter is already stored'
);

select lives_ok($$ create extension if not exists dblink $$, 'dblink is available for the overlap test');
set local search_path = public, extensions;

select dblink_connect(
  'holder',
  'dbname=' || current_database() || ' user=supabase_admin password=postgres'
);
select locked from dblink('holder', 'select pg_try_advisory_lock(4815162342)') as t(locked boolean);

insert into public.push_dispatches (
  dedupe_key, user_id, event, next_attempt_at, attempt_count
) values (
  'laundry:a17a17a1-7a17-4171-8171-171717171717:overlap',
  'f17f17f1-7f17-4171-8171-171717171717',
  'laundry.delivered',
  now() - interval '1 minute',
  0
);

select is(
  public.flush_push_outbox_work(),
  -1,
  'a second flush does no work while the first holds the lock'
);
select is(
  (select attempt_count from public.push_dispatches
    where dedupe_key = 'laundry:a17a17a1-7a17-4171-8171-171717171717:overlap'),
  0,
  'the locked-out flush does not take the row'
);

select unlocked from dblink('holder', 'select pg_advisory_unlock(4815162342)') as t(unlocked boolean);
select dblink_disconnect('holder');

select * from finish();
rollback;
