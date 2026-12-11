-- P42 alert sender. Tagged cases are the ones QA marked red.

begin;
select plan(23);

select is(
  public.alert_fingerprint('stripe-webhook', 'mismatch', '')
    is distinct from public.alert_fingerprint('stripe-webhook', 'mismatch', '2'),
  true,
  'a reopened stripe mismatch changes the alert fingerprint'
);
select is(
  public.alert_fingerprint('stripe-webhook', 'mismatch', '1', 'evt_a')
    is distinct from public.alert_fingerprint('stripe-webhook', 'mismatch', '1', 'evt_b'),
  true,
  'P42-15 a different stripe event changes the alert fingerprint'
);

-- P42-3. The migration seeds the dispatch row. A blank URL fails loudly.
select is(
  (select count(*)::int from private.alert_dispatch where id = 1),
  1,
  'P42-3 the alert dispatch row is seeded'
);
select lives_ok(
  $$ select public.dispatch_backend_error_alerts() $$,
  'P42-3 a missing function_url returns so the error row commits'
);
select is(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender'
      and acknowledged_at is null
      and context->>'fingerprint' = 'alert-dispatch'),
  1,
  'P42-3 a missing function_url is one open alert-sender row'
);

-- P42-4. One open row per incident, with a count, and the next tick backs off.
select lives_ok(
  $$ select public.note_backend_alert_failure('destination down', 'fp-down') $$,
  'P42-4 the first failed send for an incident is recorded'
);
select lives_ok(
  $$ select public.note_backend_alert_failure('destination down', 'fp-down') $$,
  'P42-4 a second tick inside the backoff does not raise'
);
select is(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender' and context->>'fingerprint' = 'fp-down' and acknowledged_at is null),
  1,
  'P42-4 one open row per incident'
);
select is(
  (select (context->>'count')::int from private.backend_errors
    where source = 'alert-sender' and context->>'fingerprint' = 'fp-down'),
  1,
  'P42-4 the backoff does not bump the count on the next tick'
);
select lives_ok(
  $$ select public.note_backend_alert_failure('destination down', 'fp-other') $$,
  'P42-4 a different incident is its own row'
);
select is(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender' and acknowledged_at is null and context->>'fingerprint' in ('fp-down', 'fp-other')),
  2,
  'P42-4 two incidents are two open rows'
);

-- P42-5. The claim insert is the atomic check.
select is(public.claim_alert_send('fp-race') is not null, true, 'P42-5 the first claim wins');
select is(public.claim_alert_send('fp-race') is null, true, 'P42-5 a second claim does not send');
select is(
  public.mark_alert_claim('fp-race', 'sent', (select claim_nonce::text from private.alert_claims where fingerprint = 'fp-race')),
  true,
  'mark_alert_claim records the send for the owning nonce'
);
select is(
  (select count(*)::int from private.alert_sends where fingerprint = 'fp-race'),
  1,
  'mark_alert_claim records one send'
);
select ok(
  not has_function_privilege('anon', 'public.claim_alert_send(text)', 'execute')
    and not has_function_privilege('authenticated', 'public.claim_alert_send(text)', 'execute'),
  'anon and authenticated cannot execute claim_alert_send'
);

-- P42-6. A second claim of the same nonce is rejected by the function call.
select is(public.claim_alert_nonce('p42-nonce', pg_catalog.now()), true, 'P42-6 the first use of a nonce is accepted');
select is(public.claim_alert_nonce('p42-nonce', pg_catalog.now()), false, 'P42-6 a replay of the same nonce is rejected');

update private.alert_dispatch
  set function_url = 'https://example.test/functions/v1/send-backend-alert'
  where id = 1;
delete from vault.secrets where name = 'alert_signing_secret';
select vault.create_secret('vault-alert-signing-secret', 'alert_signing_secret', 'alerts');

insert into private.backend_errors (source, message)
select 'flush_push_outbox', 'push failed ' || g
from generate_series(1, 22) g;

create or replace function public.http_post_capture(
  url text,
  body jsonb default '{}'::jsonb,
  params jsonb default '{}'::jsonb,
  headers jsonb default '{"Content-Type": "application/json"}'::jsonb,
  timeout_milliseconds integer default 5000
) returns bigint
language plpgsql
as $$
begin
  create temp table if not exists alert_posted (body jsonb);
  insert into alert_posted (body) values (body);
  return 1;
end;
$$;

do $$
declare
  def text;
begin
  def := replace(
    pg_get_functiondef('public.dispatch_backend_error_alerts()'::regprocedure),
    'net.http_post(',
    'public.http_post_capture('
  );
  execute def;
end $$;

select is(
  public.dispatch_backend_error_alerts(),
  22,
  'P42-7 twenty-two un-alerted errors are all queued'
);
select is(
  (select coalesce(sum(jsonb_array_length(body->'errors')), 0)::int from alert_posted),
  22,
  'P42-7 the queued pages contain each error once'
);

select public.record_alert_sent(public.alert_fingerprint('flush_push_outbox', 'push failed ' || g), 'sent')
from generate_series(1, 22) g;

select is(
  public.dispatch_backend_error_alerts(),
  0,
  'P42-7 errors already alerted inside the window are not sent again'
);

-- P42-13. A missing http_post is a failed send, not a quiet success.
do $$
declare
  def text;
begin
  def := replace(
    pg_get_functiondef('public.dispatch_backend_error_alerts()'::regprocedure),
    'public.http_post_capture(',
    'net.http_post_missing('
  );
  execute def;
end $$;

insert into private.backend_errors (source, message)
values ('flush_push_outbox', 'mutant post');

select lives_ok(
  $$ select public.dispatch_backend_error_alerts() $$,
  'P42-13 an extensions-style missing http_post returns so the log commits'
);
select ok(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender'
      and acknowledged_at is null
      and context->>'fingerprint' = public.alert_fingerprint('flush_push_outbox', 'mutant post')) >= 1,
  'P42-13 the http_post mutant is recorded as a failed send'
);

select * from finish();
rollback;
