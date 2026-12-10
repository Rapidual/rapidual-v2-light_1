-- One alert per fingerprint inside the window. A failed send is recorded
-- and the dispatcher returns so that row commits.

begin;
select plan(8);

select is(
  public.alert_last_sent(public.alert_fingerprint('flush_push_outbox', 'push failed')) is null,
  true,
  'a new fingerprint has not been sent'
);
select lives_ok(
  $$ select public.record_alert_sent(public.alert_fingerprint('flush_push_outbox', 'push failed'), 'email') $$,
  'a sent alert is recorded'
);
select ok(
  public.alert_last_sent(public.alert_fingerprint('flush_push_outbox', 'push failed')) is not null,
  'the same fingerprint is inside the window'
);
select is(
  (select count(*)::int from private.alert_sends),
  1,
  'one send is one row'
);

insert into private.alert_dispatch (id, function_url)
values (1, 'https://example.test/functions/v1/send-backend-alert');
delete from vault.secrets where name = 'push_dispatch_secret';
select vault.create_secret('vault-alert-secret', 'push_dispatch_secret', 'alerts');

do $$
declare
  def text;
begin
  def := replace(
    pg_get_functiondef('public.dispatch_backend_error_alerts()'::regprocedure),
    'net.http_post',
    'net.http_post_missing'
  );
  execute def;
end $$;

insert into private.backend_errors (source, message)
values ('flush_push_outbox', 'push failed');

select lives_ok(
  $$ select public.dispatch_backend_error_alerts() $$,
  'a failed alert dispatch returns so the log can commit'
);
select is(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender' and acknowledged_at is null),
  1,
  'the failed alert send is recorded once'
);
select lives_ok($$ select public.dispatch_backend_error_alerts() $$, 'a second failure does not raise');
select is(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender' and acknowledged_at is null),
  1,
  'the same alert failure is not recorded again while it is open'
);

select * from finish();
rollback;
