-- Port of the #42 re-gate suite. Vault writes go through vault.create_secret.
-- The stuck-claim case advances the two-minute send lease, then expects a
-- failure row and a resend. Anon EXECUTE is checked with has_function_privilege
-- so a grant mutant fails even when the function body still raises.

begin;
select * from no_plan();

create temp table t_secret as select 'pr42r-qa-secret-' || md5(random()::text) as s;
grant all on t_secret to public;

delete from private.backend_errors;
delete from net.http_request_queue;
delete from net._http_response;
delete from private.alert_sends;
delete from private.alert_claims;
delete from private.alert_nonces;
delete from private.alert_heartbeats;

-- ===== D0/C: fresh-deploy state (P42-3) =====
select is((select count(*)::int from private.alert_dispatch), 1, 'D0 the migration seeds the alert_dispatch row');
select is((select function_url from private.alert_dispatch where id = 1), '', 'D0b the seeded row is blank (operator must set function_url)');
select is(public.dispatch_backend_error_alerts(), 0, 'C1 blank function_url -> 0, no request');
select is(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender' and acknowledged_at is null and context->>'fingerprint' = 'alert-dispatch'),
  1,
  'C2 blank function_url is recorded as ONE open alert-sender row (loud, not silent)'
);
select public.dispatch_backend_error_alerts();
select public.dispatch_backend_error_alerts();
select is((select count(*)::int from private.backend_errors where source = 'alert-sender'), 1, 'C2b three ticks, still one row (backoff)');
select throws_ok($$select public.raise_if_unacknowledged_backend_errors()$$, null, null, 'C2c check-backend-errors raises while the dispatcher is unconfigured');

delete from private.backend_errors;
delete from vault.secrets where name = 'alert_signing_secret';
select vault.create_secret(s, 'alert_signing_secret', 'pr42 qa') from t_secret;
update private.alert_dispatch set function_url = 'http://127.0.0.1:1/functions/v1/send-backend-alert', request_id = null where id = 1;

-- ===== H hosted-style pg_net (P42-13) =====
select is(to_regproc('extensions.http_post') is null, true, 'H1 fixture is hosted-style: extensions.http_post does not exist');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'net' and p.proname = 'http_post'), 1, 'H2 net.http_post exists');
select is(
  (select prosrc ~ 'net\.http_post' and prosrc !~ 'extnamespace' and prosrc !~ 'extensions\.http_post'
    from pg_proc where oid = 'public.dispatch_backend_error_alerts()'::regprocedure),
  true,
  'H3 dispatcher calls net.http_post by name'
);
select public.record_backend_error('flush_push_outbox', 'push failed once', null, '{}'::jsonb);
select is(public.dispatch_backend_error_alerts(), 1, 'H4 dispatch queues one error on hosted-style pg_net');
select is((select count(*)::int from net.http_request_queue where url like '%send-backend-alert'), 1, 'H5 one queued request to the configured URL');
select is(
  (select headers ? 'x-alert-signature' and headers ? 'x-alert-timestamp' and headers ? 'x-alert-nonce'
    from net.http_request_queue order by id desc limit 1),
  true,
  'H6 request carries signature + timestamp + nonce (P42-6)'
);
select is(
  (select position((select s from t_secret) in headers::text || convert_from(body, 'utf8'))
    from net.http_request_queue order by id desc limit 1),
  0,
  'H7 the HMAC key never appears in the queued headers/body'
);
select is(
  (select encode(extensions.hmac(
      convert_to((headers->>'x-alert-timestamp') || '.' || (headers->>'x-alert-nonce') || '.' || convert_from(body, 'utf8'), 'utf8'),
      convert_to((select s from t_secret), 'utf8'),
      'sha256'), 'hex') = headers->>'x-alert-signature'
    from net.http_request_queue order by id desc limit 1),
  true,
  'H8 signature = HMAC-SHA256(ts.nonce.body) with the vault alert secret (not the push secret)'
);

-- ===== G grants (all 11 functions) =====
select is((select bool_and(prosecdef) from pg_proc where oid in (
  'public.alert_last_sent(text)'::regprocedure,
  'public.record_alert_sent(text,text)'::regprocedure,
  'public.note_backend_alert_failure(text,text)'::regprocedure,
  'public.dispatch_backend_error_alerts()'::regprocedure,
  'public.alert_signing_secret()'::regprocedure,
  'public.claim_alert_send(text)'::regprocedure,
  'public.mark_alert_claim(text,text,text)'::regprocedure,
  'public.renew_alert_send_lease(text,text)'::regprocedure,
  'public.claim_alert_nonce(text,timestamptz)'::regprocedure,
  'public.record_alert_heartbeat(text,text)'::regprocedure
)), true, 'G1 stateful functions are SECURITY DEFINER');
select is((select bool_and(coalesce(proconfig @> array['search_path=""'], false)) from pg_proc
  where proname in (
    'alert_fingerprint', 'alert_last_sent', 'record_alert_sent', 'note_backend_alert_failure',
    'dispatch_backend_error_alerts', 'redact_alert_text', 'alert_signing_secret',
    'claim_alert_send', 'mark_alert_claim', 'claim_alert_nonce', 'record_alert_heartbeat',
    'renew_alert_send_lease'
  ) and pronamespace = 'public'::regnamespace), true, 'G2 alert functions pin search_path to empty');

do $d$
declare
  r text;
  i int;
  fns text[] := array[
    'alert_fingerprint(text,text)', 'alert_last_sent(text)', 'record_alert_sent(text,text)',
    'note_backend_alert_failure(text,text)', 'dispatch_backend_error_alerts()', 'redact_alert_text(text)',
    'alert_signing_secret()', 'claim_alert_send(text)', 'mark_alert_claim(text,text,text)',
    'claim_alert_nonce(text,timestamptz)', 'record_alert_heartbeat(text,text)',
    'renew_alert_send_lease(text,text)'
  ];
  args text[] := array[
    'select public.alert_fingerprint(''a'',''b'')',
    'select public.alert_last_sent(''x'')',
    'select public.record_alert_sent(''x'',''s'')',
    'select public.note_backend_alert_failure(''x'',''y'')',
    'select public.dispatch_backend_error_alerts()',
    'select public.redact_alert_text(''x'')',
    'select public.alert_signing_secret()',
    'select public.claim_alert_send(''x'')',
    'select public.mark_alert_claim(''x'',''sent'',''00000000-0000-4000-8000-000000000001'')',
    'select public.claim_alert_nonce(''n'',now())',
    'select public.record_alert_heartbeat(''none'',''x'')',
    'select public.renew_alert_send_lease(''x'',''00000000-0000-4000-8000-000000000001'')'
  ];
begin
  create temp table if not exists t_grants(fn text, role text, sqlstate text);
  grant all on t_grants to public;
  for i in 1..12 loop
    foreach r in array array['anon', 'authenticated'] loop
      begin
        execute 'set local role ' || r;
        perform set_config('request.jwt.claim.role', r, true);
        execute args[i];
        insert into t_grants values (fns[i], r, 'OK');
      exception when others then
        insert into t_grants values (fns[i], r, sqlstate);
      end;
      reset role;
    end loop;
  end loop;
end $d$;

select is((select count(*)::int from t_grants where sqlstate = '42501'), 24, 'G3 anon and authenticated get 42501 on all twelve functions (24 calls)');
select is(has_function_privilege('anon', 'public.claim_alert_send(text)', 'execute'), false, 'G4 anon has no EXECUTE grant on claim_alert_send');
select is(has_function_privilege('authenticated', 'public.claim_alert_send(text)', 'execute'), false, 'G4b authenticated has no EXECUTE grant on claim_alert_send');
select is((select count(*)::int from information_schema.role_table_grants
  where table_schema = 'private'
    and table_name in ('alert_sends', 'alert_dispatch', 'alert_claims', 'alert_nonces', 'alert_heartbeats')
    and grantee in ('anon', 'authenticated', 'public')), 0, 'G5 no table grants on the five alert tables for anon/authenticated/public');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'private'
    and c.relname in ('alert_sends', 'alert_dispatch', 'alert_claims', 'alert_nonces', 'alert_heartbeats')
    and c.relrowsecurity), 5, 'G6 RLS enabled on all five alert tables');

-- ===== R redaction on the wire =====
select is(
  private.redact_text('7145551234 +17145551234 seti_1Habc_secret_QQQ sk_live_abc rk_live_def pk_live_ghi whsec_zzz task_test_runner epoch 1700000000000 +44 20 7946 0958')
    ~ '7145551234' and private.redact_text('7145551234 +17145551234 seti_1Habc_secret_QQQ sk_live_abc rk_live_def pk_live_ghi whsec_zzz task_test_runner epoch 1700000000000 +44 20 7946 0958')
    !~ '\+17145551234|seti_1Habc_secret|sk_live_abc|rk_live_def|pk_live_ghi|whsec_zzz|\+44 20 7946 0958'
    and private.redact_text('task_test_runner epoch 1700000000000') = 'task_test_runner epoch 1700000000000',
  true,
  'R0 phones need a plus or separators, keys need a word boundary, and epochs are not cards'
);

delete from private.backend_errors;
delete from net.http_request_queue;
update private.alert_dispatch set request_id = null where id = 1;
select public.record_backend_error(
  'stripe-charge-bag',
  'charge failed sk_test_51Habcdefghijklmnop for card 4242 4242 4242 4242 secret pi_3Qabc_secret_Zzzz1234 whsec_abcdef123456 Bearer eyJhbGciOiJIUzI1NiJ9.abc.def user@example.com +1 714 555 0100',
  null,
  '{"client_secret":"pi_3Q_secret_ctx","note":"x"}'::jsonb
);
select public.dispatch_backend_error_alerts();
create temp table t_body as select convert_from(body, 'utf8') b from net.http_request_queue order by id desc limit 1;
grant all on t_body to public;
select is((select b !~ 'sk_test_51H' from t_body), true, 'R1 Stripe secret key redacted in the alert body');
select is((select b !~ '4242 ?4242' from t_body), true, 'R2 spaced card number redacted');
select is((select b !~ 'whsec_abc' from t_body), true, 'R3 webhook secret redacted');
select is((select b !~ '_secret_Zzzz1234' from t_body), true, 'R4 client_secret-shaped token redacted');
select is((select b !~ 'eyJhbGci' from t_body), true, 'R5 bearer/JWT redacted');
select is((select b !~ 'user@example\.com' from t_body), true, 'R6 e-mail redacted');
select is((select b !~ '714 555 0100' from t_body), true, 'R7 phone redacted');

delete from private.backend_errors;
delete from net.http_request_queue;
update private.alert_dispatch set request_id = null where id = 1;
insert into private.backend_errors(source, message, context)
values (
  'direct-writer',
  'raw sk_test_51Hdirectwriterkey1234 card 4242424242424242 jane@example.com Authorization: Bearer abcDEF123.xyz',
  '{}'::jsonb
);
select public.dispatch_backend_error_alerts();
create temp table t_body2 as select convert_from(body, 'utf8') b from net.http_request_queue order by id desc limit 1;
grant all on t_body2 to public;
select is((select b !~ '4242424242424242|jane@example|abcDEF123' from t_body2), true, 'R8a a row written without record_backend_error: card/email/bearer redacted at alert time');
select is((select b !~ 'sk_test_51Hdirect' from t_body2), true, 'R8b a row written without record_backend_error: Stripe secret key redacted at alert time (defense in depth)');

delete from private.backend_errors;
delete from net.http_request_queue;
update private.alert_dispatch set request_id = null where id = 1;
select public.record_backend_error(
  'x',
  'call 7145550100 or +17145550100 or (714) 555-0100 acct 4111-1111-1111-1111 token seti_1Habc_secret_QQQ1234 key rk_live_51Habcdef0123',
  null,
  '{}'::jsonb
);
select public.dispatch_backend_error_alerts();
create temp table t_body3 as select convert_from(body, 'utf8') b from net.http_request_queue order by id desc limit 1;
grant all on t_body3 to public;
select is((select b ~ '7145550100' and b !~ '\+17145550100' from t_body3), true, 'R9 a bare 10-digit run stays and the E.164 number is redacted');
select is((select b !~ '555-0100' from t_body3), true, 'R9b parenthesised phone redacted');
select is((select b !~ 'seti_1Habc_secret' from t_body3), true, 'R10 seti_ client secret redacted');
select is((select b !~ 'rk_live_' from t_body3), true, 'R10b rk_live_ key redacted');

-- ===== L feedback loop =====
delete from private.backend_errors;
delete from net.http_request_queue;
delete from net._http_response;
update private.alert_dispatch set request_id = null where id = 1;
select public.record_backend_error('flush_push_outbox', 'push failed', null, '{}'::jsonb);
do $d$
declare
  i int;
  rid bigint;
begin
  for i in 1..5 loop
    perform public.dispatch_backend_error_alerts();
    select request_id into rid from private.alert_dispatch where id = 1;
    if rid is not null then
      insert into net._http_response(id, status_code, content, timed_out) values (rid, 500, 'down', false);
    end if;
  end loop;
end $d$;
select is((select count(*)::int from private.backend_errors where source = 'alert-sender'), 1, 'L1 dispatcher failure writes exactly one alert-sender row across 5 ticks');
select is((select (context->>'count')::int from private.backend_errors where source = 'alert-sender' limit 1), 1, 'L1b count stays 1 inside the 15-minute backoff');
select is((select count(*)::int from private.backend_errors where source = 'flush_push_outbox'), 1, 'L3 original error not duplicated');
select is((select count(*)::int from net.http_request_queue), 5, 'L2 one request per tick');

update private.backend_errors
  set context = context || jsonb_build_object('last_seen', now() - interval '16 minutes')
  where source = 'alert-sender';
select public.dispatch_backend_error_alerts();
select is((select (context->>'count')::int from private.backend_errors where source = 'alert-sender' limit 1), 2, 'L4 after the backoff the same row is bumped (count 2), no new row');
select is((select count(*)::int from private.backend_errors where source = 'alert-sender'), 1, 'L5 still one row');

-- ===== C: missing secret, invalid URL =====
delete from private.backend_errors;
delete from net.http_request_queue;
update private.alert_dispatch set request_id = null, function_url = 'not a url' where id = 1;
select lives_ok($$select public.dispatch_backend_error_alerts()$$, 'C3 invalid function_url does not raise');
update private.alert_dispatch set function_url = 'http://127.0.0.1:1/f' where id = 1;
delete from vault.secrets where name = 'alert_signing_secret';
select public.record_backend_error('flush_push_outbox', 'x', null, '{}'::jsonb);
select is(public.dispatch_backend_error_alerts(), 0, 'C4 missing alert_signing_secret -> 0, no request');
select is(
  (select count(*)::int from private.backend_errors where source = 'alert-sender' and message like '%alert_signing_secret%'),
  1,
  'C4b missing vault secret is recorded (one row)'
);

-- ===== S starvation / paging =====
delete from private.backend_errors;
delete from net.http_request_queue;
update private.alert_dispatch set request_id = null where id = 1;
delete from vault.secrets where name = 'alert_signing_secret';
select vault.create_secret(s, 'alert_signing_secret', 'pr42 qa') from t_secret;
insert into private.backend_errors(source, message, context)
select 'noisy-' || g, 'distinct failure ' || g, '{}'::jsonb from generate_series(1, 45) g;
select is(public.dispatch_backend_error_alerts(), 45, 'S1 dispatcher reports all 45 queued');
select is((select count(*)::int from net.http_request_queue), 3, 'S1b paged into 3 requests of <=20');
select is((select sum(jsonb_array_length(convert_from(body, 'utf8')::jsonb->'errors'))::int from net.http_request_queue), 45, 'S1c every error appears exactly once');
select is(
  (select bool_or((convert_from(body, 'utf8')::jsonb->'errors') @> '[{"source":"noisy-45"}]'::jsonb) from net.http_request_queue),
  true,
  'S2 the NEWEST unacknowledged error is queued'
);

-- ===== N nonce / timestamp =====
select is(public.claim_alert_nonce('n-1', now()), true, 'N1 first use of a nonce is accepted');
select is(public.claim_alert_nonce('n-1', now()), false, 'N2 replay of the same nonce is rejected');
select is(public.claim_alert_nonce('n-2', now() - interval '6 minutes'), false, 'N3 stale timestamp (6 min) rejected');
select is(public.claim_alert_nonce('n-3', now() + interval '2 minutes'), false, 'N4 future timestamp (+2 min) rejected');
select is(public.claim_alert_nonce('', now()), false, 'N5 empty nonce rejected');

-- ===== CL claim lifecycle =====
create temp table cl(name text primary key, nonce text);
insert into cl values ('a', public.claim_alert_send('fp-a'));
select is((select nonce is not null from cl where name = 'a'), true, 'CL1 first claim wins');
select is(public.claim_alert_send('fp-a') is null, true, 'CL2 second claim loses');
select is(public.mark_alert_claim('fp-a', 'failed', (select nonce from cl where name = 'a')), true, 'CL2b the owner can mark the claim failed');
insert into cl values ('a2', public.claim_alert_send('fp-a'));
select is((select nonce is not null from cl where name = 'a2'), true, 'CL3 a failed claim can be re-claimed (retry next tick)');
select is(public.mark_alert_claim('fp-a', 'sent', (select nonce from cl where name = 'a2')), true, 'CL3b the new nonce records the send');
select is((select count(*)::int from private.alert_sends where fingerprint = 'fp-a'), 1, 'CL4a mark_alert_claim records the send');
select is(public.claim_alert_send('fp-a') is null, true, 'CL4 a sent claim blocks a new claim inside 60 min');
update private.alert_claims set claimed_at = now() - interval '61 minutes' where fingerprint = 'fp-a';
select is(public.claim_alert_send('fp-a') is not null, true, 'CL5 after 60 minutes a new claim wins');
insert into cl values ('stuck', public.claim_alert_send('fp-stuck'));
select is((select nonce is not null from cl where name = 'stuck'), true, 'CL6 claim for a send that then dies (function killed)');
select is(public.claim_alert_send('fp-stuck') is null, true, 'CL7 the two-minute send lease blocks an immediate retry');
update private.alert_claims set claimed_at = now() - interval '3 minutes' where fingerprint = 'fp-stuck';
select is(public.claim_alert_send('fp-stuck') is not null, true, 'CL8 after the lease expires the claim can be taken again');
select is(
  (select count(*)::int from private.backend_errors where context->>'fingerprint' = 'fp-stuck'),
  1,
  'CL8b an expired unmarked claim is recorded as an alert-sender failure'
);
select is(public.mark_alert_claim('fp-stuck', 'sent', (select nonce from cl where name = 'stuck')), false, 'P42-21 the first nonce is refused after a re-claim');
select is(
  public.mark_alert_claim('fp-stuck', 'sent', (select claim_nonce::text from private.alert_claims where fingerprint = 'fp-stuck')),
  true,
  'P42-21 the nonce that owns the lease records the send'
);
select is((select count(*)::int from private.alert_sends where fingerprint = 'fp-stuck'), 1, 'P42-21 exactly one alert_sends row exists');

-- ===== P42-16 dispatcher resend =====
delete from private.backend_errors where source is distinct from 'alert-sender';
delete from net.http_request_queue;
update private.alert_dispatch set request_id = null, requested_at = null where id = 1;
insert into private.backend_errors(source, message) values ('lease-retry', 'send died mid flight');
select is(
  public.claim_alert_send(public.alert_fingerprint('lease-retry', 'send died mid flight')) is not null,
  true,
  'P42-16 the send is claimed and then never marked'
);
update private.alert_claims
  set claimed_at = now() - interval '3 minutes'
  where fingerprint = public.alert_fingerprint('lease-retry', 'send died mid flight');
select is(public.dispatch_backend_error_alerts() >= 1, true, 'P42-16 dispatch resends after the lease expires');
select is(
  (select count(*)::int from private.backend_errors
    where context->>'fingerprint' = public.alert_fingerprint('lease-retry', 'send died mid flight')),
  1,
  'P42-16 the dispatcher records the expired lease'
);
select is(
  (select bool_or(convert_from(body, 'utf8') like '%send died mid flight%') from net.http_request_queue),
  true,
  'P42-16 the resend is queued'
);
select is(
  public.claim_alert_send(public.alert_fingerprint('lease-retry', 'send died mid flight')) is not null,
  true,
  'P42-16 the next attempt claims the resend'
);

-- ===== P42-15 reopen through the dispatcher =====
delete from private.backend_errors where source is distinct from 'alert-sender';
delete from private.alert_sends;
delete from net.http_request_queue;
update private.alert_dispatch set request_id = null, requested_at = null where id = 1;
alter table private.backend_errors add column if not exists seen_count integer;
insert into private.backend_errors(source, message, stripe_event_id, seen_count)
values ('stripe-webhook', 'Charge rejected', 'evt_a', 1);
select is(public.dispatch_backend_error_alerts(), 1, 'P42-15 the first stripe event is queued');
select public.record_alert_sent(public.alert_fingerprint('stripe-webhook', 'Charge rejected', '1', 'evt_a'), 'sent');
insert into private.backend_errors(source, message, stripe_event_id, seen_count)
values ('stripe-webhook', 'Charge rejected', 'evt_b', 1);
select is(public.dispatch_backend_error_alerts(), 1, 'P42-15 a different event with the same reason is queued inside 60 minutes');
select public.record_alert_sent(public.alert_fingerprint('stripe-webhook', 'Charge rejected', '1', 'evt_b'), 'sent');
select is(public.dispatch_backend_error_alerts(), 0, 'P42-15 the same generation is not queued again');
update private.backend_errors set seen_count = 2 where stripe_event_id = 'evt_a';
select is(public.dispatch_backend_error_alerts(), 1, 'a reopened stripe mismatch is queued through the dispatcher');

-- ===== P42-17 success after an outage resolves the incident =====
delete from private.backend_errors;
delete from net.http_request_queue;
delete from net._http_response;
delete from private.alert_sends;
update private.alert_dispatch set request_id = null, requested_at = null where id = 1;
select public.record_backend_error('flush_push_outbox', 'outage then up', null, '{}'::jsonb);
select public.dispatch_backend_error_alerts();
insert into net._http_response(id, status_code, content, timed_out)
select request_id, 500, 'down', false from private.alert_dispatch where id = 1;
select public.dispatch_backend_error_alerts();
select is(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender' and context->>'fingerprint' = 'alert-dispatch' and acknowledged_at is null),
  1,
  'P42-17 the outage is one open alert-sender row'
);
select public.record_alert_sent(public.alert_fingerprint('flush_push_outbox', 'outage then up'), 'sent');
insert into net._http_response(id, status_code, content, timed_out)
select request_id, 200, '{"ok":true,"configured":true}', false from private.alert_dispatch where id = 1;
select public.dispatch_backend_error_alerts();
select is(
  (select resolved_at is not null and acknowledged_at is not null
    from private.backend_errors
    where source = 'alert-sender' and context->>'fingerprint' = 'alert-dispatch'),
  true,
  'P42-17 a later success sets resolved_at on the open alert-sender row'
);
update private.backend_errors
  set acknowledged_at = pg_catalog.now()
  where acknowledged_at is null
    and coalesce(context->>'fingerprint', '') is distinct from 'alert-dispatch';
select is(public.raise_if_unacknowledged_backend_errors(), 0, 'P42-17 the health check clears');

-- ===== P42-22 a configured:false 200 does not resolve =====
delete from private.backend_errors;
delete from net._http_response;
update private.alert_dispatch set request_id = null, requested_at = null where id = 1;
select public.note_backend_alert_failure('destination down', 'alert-dispatch');
select public.dispatch_backend_error_alerts();
insert into net._http_response(id, status_code, content, timed_out)
select request_id, 200, '{"ok":true,"configured":false}', false from private.alert_dispatch where id = 1;
select public.dispatch_backend_error_alerts();
select is(
  (select acknowledged_at is null from private.backend_errors
    where source = 'alert-sender' and context->>'fingerprint' = 'alert-dispatch' and resolved_at is null
    order by id desc limit 1),
  true,
  'P42-22 a 200 with configured false leaves the failure open'
);

-- ===== P42-23 flapping =====
delete from private.backend_errors;
insert into private.backend_errors(source, message, context, resolved_at, acknowledged_at)
select 'alert-sender', 'flap ' || g, jsonb_build_object('fingerprint', 'fp-flap-' || g), now(), now()
from generate_series(1, 3) g;
select public.dispatch_backend_error_alerts();
select is(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender' and context->>'fingerprint' = 'alert-sender-flapping' and acknowledged_at is null),
  1,
  'P42-23 three alert-sender rows in an hour open one flap incident'
);
select public.dispatch_backend_error_alerts();
select is(
  (select count(*)::int from private.backend_errors
    where source = 'alert-sender' and context->>'fingerprint' = 'alert-sender-flapping' and acknowledged_at is null),
  1,
  'P42-23 a second tick does not open another flap row'
);

-- ===== P42-25 acking an incident closes its lease =====
delete from private.alert_claims;
delete from private.backend_errors;
insert into private.backend_errors(source, message) values ('flush_push_outbox', 'ack the lease');
select public.claim_alert_send(public.alert_fingerprint('flush_push_outbox', 'ack the lease'));
update private.backend_errors
  set acknowledged_at = now()
  where source = 'flush_push_outbox' and message = 'ack the lease';
select is(
  (select count(*)::int from private.alert_claims
    where fingerprint = public.alert_fingerprint('flush_push_outbox', 'ack the lease')),
  0,
  'P42-25 acknowledging the incident closes the lease'
);

-- ===== K cron registration =====
create temp table t_cron as
  select jobname, schedule, command from cron.job where jobname = 'dispatch-backend-alerts';
grant all on t_cron to public;
select is((select count(*)::int from t_cron), 1, 'K1 dispatch-backend-alerts is scheduled exactly once');
select is(
  (select schedule || '|' || command from t_cron),
  '*/5 * * * *|select public.dispatch_backend_error_alerts()',
  'K2 schedule */5 and the command carries no secret'
);

select * from finish();
rollback;
