-- B-209. A failed post keeps the dispatch row, a second flush waits its turn,
-- and the fifth failure is a dead letter the run reports.

begin;
select plan(71);

set local role anon;
select throws_ok(
  $$ select public.post_push_http('{}'::jsonb) $$,
  '42501',
  'permission denied for function post_push_http',
  'anon cannot call post_push_http'
);
reset role;
set local role authenticated;
select throws_ok(
  $$ select public.post_push_http('{}'::jsonb) $$,
  '42501',
  'permission denied for function post_push_http',
  'authenticated cannot call post_push_http'
);
reset role;

select ok(not has_function_privilege('anon', 'public.dispatch_push(uuid, text, text, jsonb, text, text)', 'execute') and not has_function_privilege('authenticated', 'public.dispatch_push(uuid, text, text, jsonb, text, text)', 'execute'), 'anon and authenticated cannot call dispatch_push');
select ok(not has_function_privilege('anon', 'public.push_dispatch_secret()', 'execute') and not has_function_privilege('authenticated', 'public.push_dispatch_secret()', 'execute'), 'anon and authenticated cannot read the vault push secret');
select ok(not has_function_privilege('anon', 'public.enqueue_customer_push(uuid, text, text, text, text, text)', 'execute') and not has_function_privilege('authenticated', 'public.enqueue_customer_push(uuid, text, text, text, text, text)', 'execute'), 'anon and authenticated cannot call enqueue_customer_push');
select ok(not has_function_privilege('anon', 'public.flush_push_outbox_work()', 'execute') and not has_function_privilege('authenticated', 'public.flush_push_outbox_work()', 'execute'), 'anon and authenticated cannot call flush_push_outbox_work');
select ok(not has_function_privilege('anon', 'public.flush_queued_pushes()', 'execute') and not has_function_privilege('authenticated', 'public.flush_queued_pushes()', 'execute'), 'anon and authenticated cannot call flush_queued_pushes');
select ok(not has_function_privilege('anon', 'public.raise_if_push_dead()', 'execute') and not has_function_privilege('authenticated', 'public.raise_if_push_dead()', 'execute'), 'anon and authenticated cannot call raise_if_push_dead');
select ok(not has_function_privilege('anon', 'public.enqueue_laundry_status_push()', 'execute') and not has_function_privilege('authenticated', 'public.enqueue_laundry_status_push()', 'execute'), 'anon and authenticated cannot call enqueue_laundry_status_push');
select ok(not has_function_privilege('anon', 'public.enqueue_retail_status_push()', 'execute') and not has_function_privilege('authenticated', 'public.enqueue_retail_status_push()', 'execute'), 'anon and authenticated cannot call enqueue_retail_status_push');
select ok(not has_function_privilege('anon', 'public.enqueue_stop_assignment_push()', 'execute') and not has_function_privilege('authenticated', 'public.enqueue_stop_assignment_push()', 'execute'), 'anon and authenticated cannot call enqueue_stop_assignment_push');
select ok(not has_function_privilege('anon', 'private.fail_push_attempt(text, integer, text, text, boolean)', 'execute') and not has_function_privilege('authenticated', 'private.fail_push_attempt(text, integer, text, text, boolean)', 'execute'), 'anon and authenticated cannot call fail_push_attempt');
select ok(not has_function_privilege('anon', 'public.acknowledge_push_dead_error()', 'execute') and not has_function_privilege('authenticated', 'public.acknowledge_push_dead_error()', 'execute'), 'anon and authenticated cannot call acknowledge_push_dead_error');
select ok(not has_function_privilege('anon', 'public.record_backend_error(text, text, text, jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.record_backend_error(text, text, text, jsonb)', 'execute'), 'anon and authenticated cannot call record_backend_error');
select ok(not has_function_privilege('anon', 'public.record_stripe_mismatch(text, text, text, text, text, text, integer, integer, integer, text, text, uuid)', 'execute') and not has_function_privilege('authenticated', 'public.record_stripe_mismatch(text, text, text, text, text, text, integer, integer, integer, text, text, uuid)', 'execute'), 'anon and authenticated cannot call record_stripe_mismatch');
select ok(not has_function_privilege('anon', 'public.claim_stripe_event(text, text)', 'execute') and not has_function_privilege('authenticated', 'public.claim_stripe_event(text, text)', 'execute'), 'anon and authenticated cannot call claim_stripe_event');
select ok(not has_function_privilege('anon', 'public.complete_stripe_event(text, uuid, text)', 'execute') and not has_function_privilege('authenticated', 'public.complete_stripe_event(text, uuid, text)', 'execute'), 'anon and authenticated cannot call complete_stripe_event');
select ok(not has_function_privilege('anon', 'public.requeue_stripe_event(text, text)', 'execute') and not has_function_privilege('authenticated', 'public.requeue_stripe_event(text, text)', 'execute'), 'anon and authenticated cannot call requeue_stripe_event');
select ok(not has_function_privilege('anon', 'public.raise_if_unacknowledged_backend_errors()', 'execute') and not has_function_privilege('authenticated', 'public.raise_if_unacknowledged_backend_errors()', 'execute'), 'anon and authenticated cannot call raise_if_unacknowledged_backend_errors');
select ok(not has_function_privilege('anon', 'private.redact_sensitive(text)', 'execute') and not has_function_privilege('authenticated', 'private.redact_sensitive(text)', 'execute'), 'anon and authenticated cannot call redact_sensitive');
select ok(not has_function_privilege('anon', 'public.transition_laundry_payment(uuid, text, text)', 'execute') and not has_function_privilege('authenticated', 'public.transition_laundry_payment(uuid, text, text)', 'execute'), 'anon and authenticated cannot call transition_laundry_payment');
select ok(not has_function_privilege('anon', 'public.settle_bag_charge(uuid, text, text, uuid)', 'execute') and not has_function_privilege('authenticated', 'public.settle_bag_charge(uuid, text, text, uuid)', 'execute'), 'anon and authenticated cannot call settle_bag_charge');
select ok(not has_function_privilege('anon', 'public.claim_due_laundry_retry(timestamp with time zone, text)', 'execute') and not has_function_privilege('authenticated', 'public.claim_due_laundry_retry(timestamp with time zone, text)', 'execute'), 'anon and authenticated cannot call claim_due_laundry_retry');
select ok(not has_function_privilege('anon', 'public.claim_due_laundry_retry(timestamp with time zone)', 'execute') and not has_function_privilege('authenticated', 'public.claim_due_laundry_retry(timestamp with time zone)', 'execute'), 'anon and authenticated cannot call the old claim_due_laundry_retry');
select ok(not has_function_privilege('anon', 'public.commit_laundry_retry_attempt(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.commit_laundry_retry_attempt(uuid)', 'execute'), 'anon and authenticated cannot call commit_laundry_retry_attempt');
select ok(not has_function_privilege('anon', 'public.release_laundry_retry_lease(uuid)', 'execute') and not has_function_privilege('authenticated', 'public.release_laundry_retry_lease(uuid)', 'execute'), 'anon and authenticated cannot call release_laundry_retry_lease');
select ok(not has_function_privilege('anon', 'public.claim_laundry_payment(uuid, integer, integer)', 'execute') and not has_function_privilege('authenticated', 'public.claim_laundry_payment(uuid, integer, integer)', 'execute'), 'anon and authenticated cannot call claim_laundry_payment');
select ok(not has_function_privilege('anon', 'public.due_laundry_charge_retries(timestamp with time zone)', 'execute') and not has_function_privilege('authenticated', 'public.due_laundry_charge_retries(timestamp with time zone)', 'execute'), 'anon and authenticated cannot call due_laundry_charge_retries');
select ok(not has_function_privilege('anon', 'public.payments_enforce_transition()', 'execute') and not has_function_privilege('authenticated', 'public.payments_enforce_transition()', 'execute'), 'anon and authenticated cannot call payments_enforce_transition');
select ok(not has_function_privilege('anon', 'public.protect_laundry_retry_lease()', 'execute') and not has_function_privilege('authenticated', 'public.protect_laundry_retry_lease()', 'execute'), 'anon and authenticated cannot call protect_laundry_retry_lease');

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

delete from vault.secrets where name = 'push_dispatch_secret';
select vault.create_secret('vault-only-secret-value', 'push_dispatch_secret', 'push dispatch');
select is(public.post_push_http('{"hello":"push"}'::jsonb) is not null, true, 'a signed push is queued from the vault secret');
select is(
  (select position('vault-only-secret-value' in coalesce(headers::text, '') || coalesce(convert_from(body, 'utf8'), ''))
     from net.http_request_queue
    order by id desc
    limit 1),
  0,
  'the queued request does not contain the vault secret'
);
select ok(
  (select (headers ? 'x-push-signature') and not (headers ? 'x-push-secret')
     from net.http_request_queue
    order by id desc
    limit 1),
  'the queued request carries a signature instead of the secret'
);
select is(
  position('x-push-secret' in pg_get_functiondef('public.post_push_http(jsonb)'::regprocedure)),
  0,
  'post_push_http does not put the secret in the request'
);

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
      and acknowledged_at is null),
  1,
  'the dead letter writes one unacknowledged backend error'
);
select throws_ok(
  $$ select public.raise_if_unacknowledged_backend_errors() $$,
  'P0001',
  'unacknowledged backend errors: 1',
  'the dead-letter row is the open backend error'
);
update public.push_dispatches
  set dead_acknowledged_at = now()
  where dedupe_key = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up';
select is(
  (select acknowledged_at is not null from private.backend_errors
    where source = 'flush_push_outbox'
      and context->>'dedupe_key' = 'laundry:a17a17a1-7a17-4171-8171-171717171717:picked_up'),
  true,
  'acknowledging the dead letter acknowledges its backend error'
);
select lives_ok(
  $$ select public.raise_if_unacknowledged_backend_errors() $$,
  'acknowledging the dead letter clears the backend error alert'
);
select lives_ok(
  $$ select public.raise_if_push_dead() $$,
  'acknowledging the dead letter clears the push alert'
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
  (select count(*)::int from cron.job where jobname = 'flush-push-queue'),
  1,
  'the every-minute flush replaces the hosted 15-minute job instead of adding a second one'
);
select is(
  (select schedule || ' ' || command from cron.job where jobname = 'push-dead-letters'),
  '* * * * * select public.raise_if_push_dead()',
  'a second cron job raises when a dead letter is already stored'
);

insert into public.push_dispatches (dedupe_key, user_id, event, next_attempt_at, attempt_count)
values (
  'laundry:five-fails',
  'f17f17f1-7f17-4171-8171-171717171717',
  'laundry.picked_up',
  now() - interval '1 minute',
  0
);
do $$
declare
  i int;
begin
  for i in 1..4 loop
    update public.push_dispatches
      set next_attempt_at = now() - interval '1 minute'
      where dedupe_key = 'laundry:five-fails'
        and dead_at is null;
    perform public.flush_push_outbox_work();
  end loop;
end $$;
select is(
  (select count(*)::int from private.backend_errors
    where context->>'dedupe_key' = 'laundry:five-fails'),
  0,
  'four push failures do not write a backend error'
);
update public.push_dispatches
  set next_attempt_at = now() - interval '1 minute'
  where dedupe_key = 'laundry:five-fails';
select public.flush_push_outbox_work();
select is(
  (select count(*)::int from private.backend_errors
    where source = 'flush_push_outbox'
      and context->>'dedupe_key' = 'laundry:five-fails'
      and acknowledged_at is null),
  1,
  'five push failures write one unacknowledged backend error'
);
select throws_ok(
  $$ select public.raise_if_unacknowledged_backend_errors() $$,
  'P0001',
  'unacknowledged backend errors: 1',
  'the fifth failure is the only open backend error'
);
update public.push_dispatches
  set dead_acknowledged_at = now()
  where dedupe_key = 'laundry:five-fails';
select ok(
  (select acknowledged_at is not null
     from private.backend_errors
    where context->>'dedupe_key' = 'laundry:five-fails'),
  'acknowledging that dead letter clears its backend error'
);
select lives_ok(
  $$ select public.raise_if_unacknowledged_backend_errors() $$,
  'the backend error alert is clear after the dead letter is acknowledged'
);
select lives_ok(
  $$ select public.raise_if_push_dead() $$,
  'the push alert is clear after the dead letter is acknowledged'
);

create temp table push_posts (n int);
insert into push_posts values (0);
delete from net._http_response where id in (77001, 88101, 88102, 88103, 88104, 88105, 88106);
create or replace function public.post_push_http(p_body jsonb)
returns bigint
language plpgsql
as $$
begin
  update push_posts set n = n + 1;
  if p_body->>'dedupeKey' like '%:null-target' then
    return null;
  end if;
  return 77001;
end;
$$;

insert into public.push_dispatches (dedupe_key, user_id, event, not_before, attempt_count)
values (
  'laundry:quiet:released',
  'f17f17f1-7f17-4171-8171-171717171717',
  'laundry.picked_up',
  now() - interval '1 hour',
  0
);
select public.flush_push_outbox_work();
select public.flush_push_outbox_work();
select ok(
  (select n = 1 from push_posts)
    and (select attempt_count = 1 and next_attempt_at > now() and request_id = 77001
         from public.push_dispatches where dedupe_key = 'laundry:quiet:released'),
  'a released quiet-hours row is counted and is not posted again the next minute'
);

insert into public.push_dispatches (dedupe_key, user_id, event, next_attempt_at, attempt_count)
values (
  'laundry:null-target',
  'f17f17f1-7f17-4171-8171-171717171717',
  'laundry.picked_up',
  now() - interval '1 minute',
  0
);
select public.flush_push_outbox_work();
select ok(
  (select attempt_count = 1 and next_attempt_at > now() and request_id is null and dead_at is null
     from public.push_dispatches where dedupe_key = 'laundry:null-target'),
  'a push with no target is a failed attempt, not a dropped retry'
);

insert into net._http_response (id, status_code, timed_out) values
  (88101, 500, false),
  (88102, 400, false),
  (88103, 408, false),
  (88104, 429, false),
  (88105, null, true),
  (88106, 200, false);
insert into public.push_dispatches (dedupe_key, user_id, event, request_id, attempt_count, not_before) values
  ('laundry:http-500', 'f17f17f1-7f17-4171-8171-171717171717', 'laundry.picked_up', 88101, 0, null),
  ('laundry:http-400', 'f17f17f1-7f17-4171-8171-171717171717', 'laundry.picked_up', 88102, 0, null),
  ('laundry:http-408', 'f17f17f1-7f17-4171-8171-171717171717', 'laundry.picked_up', 88103, 0, null),
  ('laundry:http-429', 'f17f17f1-7f17-4171-8171-171717171717', 'laundry.picked_up', 88104, 0, null),
  ('laundry:http-timeout', 'f17f17f1-7f17-4171-8171-171717171717', 'laundry.picked_up', 88105, 0, null),
  ('laundry:http-200', 'f17f17f1-7f17-4171-8171-171717171717', 'laundry.picked_up', 88106, 0, now() - interval '1 hour');
select public.flush_push_outbox_work();
select ok(
  (select attempt_count = 1 and next_attempt_at > now() and dead_at is null and request_id is null
     from public.push_dispatches where dedupe_key = 'laundry:http-500'),
  'a send-push 500 is retried with backoff'
);
select ok(
  (select dead_at is not null
     and (select count(*)::int from private.backend_errors
            where source = 'flush_push_outbox'
              and context->>'dedupe_key' = 'laundry:http-400'
              and acknowledged_at is null) = 1
     from public.push_dispatches where dedupe_key = 'laundry:http-400'),
  'a send-push 400 is dead-lettered once and not retried'
);
select ok(
  (select attempt_count = 1 and next_attempt_at > now() and dead_at is null
     from public.push_dispatches where dedupe_key = 'laundry:http-408'),
  'a send-push 408 is retried'
);
select ok(
  (select attempt_count = 1 and next_attempt_at > now() and dead_at is null
     from public.push_dispatches where dedupe_key = 'laundry:http-429'),
  'a send-push 429 is retried'
);
select ok(
  (select attempt_count = 1 and next_attempt_at > now() and dead_at is null
     from public.push_dispatches where dedupe_key = 'laundry:http-timeout'),
  'a send-push timeout is retried with backoff'
);
select ok(
  (select attempt_count = 1 and next_attempt_at > now() and dead_at is null and request_id is null
     from public.push_dispatches where dedupe_key = 'laundry:http-200'),
  'an accepted quiet-hours response is counted and backed off'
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
