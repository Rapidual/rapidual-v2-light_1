-- pgTAP for migration 0145. Local database only.

begin;
select no_plan();
create function public.notes() returns bigint language sql security definer as $$ select count(*) from private.backend_errors where source = 'alert-sender' and context ->> 'fingerprint' = 'alerts-off' $$;
create function public.open_errors() returns bigint language sql security definer as $$ select count(*) from private.backend_errors where acknowledged_at is null $$;
delete from private.backend_errors; delete from net.http_request_queue;
update private.alert_dispatch set function_url = '', request_id = null where id = 1;
delete from vault.secrets where name = 'alert_signing_secret';

-- ── Not set up ──
select is(public.dispatch_backend_error_alerts(), 0, 'nothing to send to, so nothing is sent');
do $$ begin for i in 1..50 loop perform public.dispatch_backend_error_alerts(); end loop; end $$;
select is(public.notes(), 1::bigint, 'fifty more runs leave the one note');
select is((select message from private.backend_errors), 'Alerts are off. To turn them on, set: private.alert_dispatch.function_url, alert_signing_secret in Vault', 'and it says what''s missing');
select is(public.open_errors(), 0::bigint, 'already marked as seen');
select lives_ok($$ select public.raise_if_unacknowledged_backend_errors() $$, 'so the error check is green');
update private.backend_errors set at = now() - interval '25 hours';
select public.dispatch_backend_error_alerts(); select public.dispatch_backend_error_alerts();
select is(public.notes(), 2::bigint, 'the next day, one more');

-- ── Halfway ──
delete from private.backend_errors;
update private.alert_dispatch set function_url = 'http://127.0.0.1:1/functions/v1/send-backend-alert' where id = 1;
select public.dispatch_backend_error_alerts(); select public.dispatch_backend_error_alerts();
select is((select string_agg(message, ' / ') from private.backend_errors), 'Alerts are off. To turn them on, set: alert_signing_secret in Vault', 'with only the address, it asks for the key');

-- ── A real error waits, and goes out the first run after the key is there ──
select public.record_backend_error('flush_push_outbox', 'push failed', null, '{}'::jsonb);
select public.dispatch_backend_error_alerts();
select is((select count(*) from net.http_request_queue), 0::bigint, 'still nowhere to send it');
select throws_ok($$ select public.raise_if_unacknowledged_backend_errors() $$, null, null, 'and the error check is red for a real one');
select vault.create_secret('made-up-for-this-test', 'alert_signing_secret', '0145');
select is(public.dispatch_backend_error_alerts(), 1, 'the key goes in, and it sends with nothing else changed');
select is((select count(*) from net.http_request_queue where url like '%send-backend-alert'), 1::bigint, 'one request');

-- ── A send that fails is still loud ──
insert into net._http_response (id, status_code, content, timed_out) select request_id, 500, '', false from private.alert_dispatch where id = 1;
select public.dispatch_backend_error_alerts();
select is((select count(*) from private.backend_errors where source = 'alert-sender' and acknowledged_at is null and message like 'alert destination returned 500%'), 1::bigint, 'a broken address is an open error');

-- ── Who can leave a note ──
select ok(has_function_privilege('service_role', 'public.note_alerts_off(text)', 'execute') and not has_function_privilege('authenticated', 'public.note_alerts_off(text)', 'execute') and not has_function_privilege('anon', 'public.note_alerts_off(text)', 'execute'), 'only the server');

-- ── Undo, and again, with the old rows lying around ──
\ir 0145_rollback_body.sqlinc
delete from private.backend_errors; update private.alert_dispatch set function_url = '', request_id = null where id = 1;
select public.dispatch_backend_error_alerts();
select is((select message from private.backend_errors where acknowledged_at is null), 'alert_dispatch is not configured', 'the rollback puts the old error back');
select public.record_backend_error('stripe-webhook', 'a real one', null, '{}'::jsonb);
\ir 0145_apply_body.sqlinc
\ir 0145_apply_body.sqlinc
select is((select string_agg(message, ',') from private.backend_errors where acknowledged_at is null), 'a real one', 'applying it clears that one and leaves a real one');
select * from finish();
rollback;
