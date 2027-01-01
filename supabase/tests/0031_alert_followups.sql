-- Real dispatch, lease refusal, and the flap window. Each assertion fails
-- if its fix is taken back: configured:false still resolves, a lost nonce
-- still marks, an expired mark still records a send, or an acked flap reopens.

begin;
select plan(12);

delete from private.backend_errors;
delete from net.http_request_queue;
delete from net._http_response;
delete from private.alert_sends;
delete from private.alert_claims;
update private.alert_dispatch
  set function_url = 'http://127.0.0.1:1/functions/v1/send-backend-alert',
      request_id = null,
      requested_at = null
  where id = 1;
delete from vault.secrets where name = 'alert_signing_secret';
select vault.create_secret('p42-29-secret', 'alert_signing_secret', '0031');

insert into private.backend_errors(source, message) values ('flush_push_outbox', 'needs a page');
select public.note_backend_alert_failure('destination down', 'alert-dispatch');
select is(public.dispatch_backend_error_alerts() >= 1, true, 'P42-22 the open error is dispatched');
select is((select count(*)::int from net.http_request_queue), 1, 'P42-22 one request is queued');
insert into net._http_response(id, status_code, content, timed_out)
select request_id, 200, '{"ok":true,"configured":false}', false
from private.alert_dispatch where id = 1;
select public.dispatch_backend_error_alerts();
select is(
  (select acknowledged_at is null
    from private.backend_errors
    where source = 'alert-sender' and context->>'fingerprint' = 'alert-dispatch'
    order by id desc limit 1),
  true,
  'P42-22 a dispatched 200 with configured false leaves the failure open'
);

select is(public.renew_alert_send_lease('fp-renew', '11111111-1111-4111-8111-111111111111'), false, 'P42-21 renew refuses a nonce that does not own the lease');
create temp table n(nonce text);
insert into n values (public.claim_alert_send('fp-renew'));
select is(public.renew_alert_send_lease('fp-renew', '22222222-2222-4222-8222-222222222222'), false, 'P42-21 renew refuses a different nonce');
update private.alert_claims set claimed_at = now() - interval '3 minutes' where fingerprint = 'fp-renew';
select is(
  public.mark_alert_claim('fp-renew', 'sent', (select nonce from n)),
  false,
  'P42-21 an expired lease cannot be marked sent'
);
select is(
  (select count(*)::int from private.alert_sends where fingerprint = 'fp-renew'),
  0,
  'P42-21 the refused mark writes no alert_sends row'
);

delete from private.backend_errors;
insert into private.backend_errors(source, message, context, at, resolved_at, acknowledged_at)
select 'alert-sender', 'old ' || g, jsonb_build_object('fingerprint', 'old-' || g),
       now() - interval '30 minutes', now() - interval '30 minutes', now() - interval '30 minutes'
from generate_series(1, 3) g;
select public.dispatch_backend_error_alerts();
update private.backend_errors
  set acknowledged_at = now() - interval '1 second'
  where context->>'fingerprint' = 'alert-sender-flapping';
select public.dispatch_backend_error_alerts();
select is(
  (select count(*)::int from private.backend_errors
    where context->>'fingerprint' = 'alert-sender-flapping' and acknowledged_at is null),
  0,
  'P42-26 an acknowledged flap does not reopen for the same hour'
);
insert into private.backend_errors(source, message, context, resolved_at, acknowledged_at)
select 'alert-sender', 'new ' || g, jsonb_build_object('fingerprint', 'new-' || g), now(), now()
from generate_series(1, 3) g;
select public.dispatch_backend_error_alerts();
select is(
  (select count(*)::int from private.backend_errors
    where context->>'fingerprint' = 'alert-sender-flapping' and acknowledged_at is null),
  1,
  'P42-26 three failures newer than the acknowledged flap open one incident'
);

select is(private.redact_text('call 7145551234') = 'call [phone]', true, 'P42-27 a NANP number is redacted');
select is(private.redact_text('epoch 1700000000') = 'epoch 1700000000', true, 'P42-27 a 10-digit epoch second stays');
select is(private.redact_text('call +44 7911 123456') = 'call [phone]', true, 'P42-28 a long international group is redacted');

select * from finish();
rollback;
