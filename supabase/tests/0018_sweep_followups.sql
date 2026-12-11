-- Health check, unknown-PaymentIntent give-up, and canceled-order refund notes.

begin;
select plan(25);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'c1800000-0000-4000-8000-000000000036',
  'authenticated', 'authenticated', 'followup@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Followup"}', now(), now(),
  '', '', '', '', false, false
);

insert into private.cart_sweep (id, function_url, secret)
values (1, 'https://example.test/functions/v1/stripe-sweep-abandoned-carts', 'sweep-secret');

insert into private.cart_sweep_run (at, request_id)
values (now() - interval '2 minutes', 36101);
insert into net._http_response (id, status_code, timed_out, error_msg)
values (36101, null, null, 'Could not resolve host name');
select throws_ok(
  $$select public.check_abandoned_cart_sweep()$$,
  'P0001',
  'abandoned cart sweep pg_net transport error',
  'a pg_net transport error fails the health check'
);

update net._http_response
  set status_code = 401, timed_out = false, error_msg = null
  where id = 36101;
select throws_ok(
  $$select public.check_abandoned_cart_sweep()$$,
  'P0001',
  'abandoned cart sweep pg_net response was 401',
  'a 401 fails the health check'
);

delete from net._http_response where id = 36101;
select throws_ok(
  $$select public.check_abandoned_cart_sweep()$$,
  'P0001',
  'abandoned cart sweep pg_net response is missing',
  'a settled request with no response row fails the health check'
);

insert into net._http_response (id, status_code, timed_out, error_msg)
values (36101, null, true, null);
select throws_ok(
  $$select public.check_abandoned_cart_sweep()$$,
  'P0001',
  'abandoned cart sweep pg_net response timed out',
  'a pg_net timeout fails the health check'
);

update net._http_response
  set status_code = 200, timed_out = false, error_msg = null
  where id = 36101;
select is(public.check_abandoned_cart_sweep(), 0, 'a settled 200 passes');

insert into private.cart_sweep_run (at, request_id) values (now(), 36102);
select is(
  public.check_abandoned_cart_sweep(),
  0,
  'an in-flight newest request does not hide an older 200'
);

update net._http_response
  set status_code = 401, timed_out = false, error_msg = null
  where id = 36101;
select throws_ok(
  $$select public.check_abandoned_cart_sweep()$$,
  'P0001',
  'abandoned cart sweep pg_net response was 401',
  'an in-flight newest request does not hide an older 401'
);

update net._http_response
  set status_code = 200, timed_out = false, error_msg = null
  where id = 36101;
update private.cart_sweep_run set at = now() - interval '11 minutes';
select throws_ok(
  $$select public.check_abandoned_cart_sweep()$$,
  'P0001',
  'abandoned cart sweep heartbeat is stale',
  'no sweep request in the last two intervals fails the health check'
);

do $$
declare
  v_ok boolean := true;
  v_schedule text;
  v_sweep text;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    select schedule into v_schedule from cron.job where jobname = 'check-abandoned-cart-sweep';
    select schedule into v_sweep from cron.job where jobname = 'sweep-abandoned-carts';
    v_ok := v_schedule = '2-59/5 * * * *' and v_sweep = '*/5 * * * *' and v_schedule is distinct from v_sweep;
  end if;
  create temporary table sweep_check_offset (ok boolean);
  insert into sweep_check_offset values (v_ok);
end $$;
select ok((select ok from sweep_check_offset), 'the health check cron is offset to minute 2 of every 5');

insert into public.retail_orders (
  user_id, subtotal_cents, status, stripe_payment_intent_id, created_at, sweep_attempts, next_sweep_at
) values
  ('c1800000-0000-4000-8000-000000000036', 500, 'pending_payment', 'pi_retried',
    now() - interval '5 hours', 1, now() - interval '1 minute'),
  ('c1800000-0000-4000-8000-000000000036', 500, 'pending_payment', 'pi_never',
    now() - interval '70 minutes', 0, null);
select is(
  (public.list_abandoned_retail_orders()->0->>'payment_intent_id'),
  'pi_never',
  'a never-tried order is listed before an older retry'
);

insert into public.retail_orders (
  user_id, subtotal_cents, status, stripe_payment_intent_id, created_at, sweep_attempts, unknown_since, unknown_miss_count
) values (
  'c1800000-0000-4000-8000-000000000036', 500, 'pending_payment', 'pi_ghost',
  now() - interval '5 hours', 4, now() - interval '3 hours', 4
);
select public.note_unknown_sweep_intent('pi_ghost');
select is(
  public.abandon_unknown_sweep_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_ghost'),
    'pi_ghost'
  ),
  false,
  'five misses do not cancel an unknown PaymentIntent'
);
update public.retail_orders
  set unknown_miss_count = 5, unknown_since = now() - interval '90 minutes'
  where stripe_payment_intent_id = 'pi_ghost';
select is(
  public.abandon_unknown_sweep_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_ghost'),
    'pi_ghost'
  ),
  false,
  'six misses inside two hours do not cancel an unknown PaymentIntent'
);
update public.retail_orders
  set unknown_miss_count = 5, unknown_since = now() - interval '2 hours', status = 'pending_payment'
  where stripe_payment_intent_id = 'pi_ghost';
select is(
  public.abandon_unknown_sweep_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_ghost'),
    'pi_ghost'
  ),
  true,
  'six misses across two hours cancel an unknown PaymentIntent'
);
select is(
  (select status from public.retail_orders where stripe_payment_intent_id = 'pi_ghost'),
  'canceled',
  'the unknown PaymentIntent order is canceled'
);
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_ghost' and message = 'unknown payment intent canceled'),
  1,
  'giving up on an unknown PaymentIntent records one info row'
);
select ok(
  (select acknowledged_at is not null from private.backend_errors
    where intent_id = 'pi_ghost' and message = 'unknown payment intent canceled'),
  'the unknown PaymentIntent info row does not page'
);
select is(current_setting('app.abandon_retail_order', true), 'off', 'the guard flag is off after the unknown cancel');

insert into private.backend_errors (source, message, intent_id, kind, stripe_event_id)
values ('stripe-webhook', 'Retail order is canceled', 'pi_refund', 'cart', 'evt_refund');
select public.note_canceled_retail_refund('pi_refund', 're_done', 'pending', null, 'cart', null, null, true);
select ok(
  (select acknowledged_at is null and refund_status = 'pending' and refund_id = 're_done'
     and context->>'refund_status' = 'pending'
   from private.backend_errors
   where stripe_event_id = 'evt_refund'),
  'a pending refund is stored on the mismatch and stays open'
);
select public.note_canceled_retail_refund('pi_refund', 're_done', 'succeeded', null, 'cart', 1500, 1500, true);
select is(
  (select ack_note from private.backend_errors where stripe_event_id = 'evt_refund'),
  'auto: refund succeeded re_done',
  'a succeeded refund auto-acks the mismatch and keeps the row'
);
select ok(
  (select acknowledged_at is not null from private.backend_errors where stripe_event_id = 'evt_refund'),
  'the auto-ack leaves the mismatch row in place'
);
select public.note_canceled_retail_refund('pi_refund', 're_done', 'failed', 'card network rejected the refund');
select ok(
  (select acknowledged_at is null and refund_status = 'failed'
   from private.backend_errors where stripe_event_id = 'evt_refund'),
  'a failed refund reopens the mismatch'
);
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_refund' and message = 'canceled retail refund failed' and acknowledged_at is null),
  1,
  'a failed refund records one alert'
);
select public.note_canceled_retail_refund('pi_refund', 're_done', 'failed', 'again');
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_refund' and message = 'canceled retail refund failed'),
  1,
  'a repeated refund failure does not insert another alert'
);

select public.note_refund_permission_error('pi_refund');
select public.note_refund_permission_error('pi_refund');
select is(
  (select count(*)::int from private.backend_errors
    where message = 'stripe key is missing refunds:write' and acknowledged_at is null),
  1,
  'a refund permission error is recorded once'
);

select ok(
  not has_function_privilege('anon', 'public.abandon_unknown_sweep_order(uuid,text)', 'execute')
    and not has_function_privilege('authenticated', 'public.abandon_unknown_sweep_order(uuid,text)', 'execute')
    and has_function_privilege('service_role', 'public.abandon_unknown_sweep_order(uuid,text)', 'execute')
    and not has_function_privilege('anon', 'public.note_canceled_retail_refund(text,text,text,text,text,integer,integer,boolean,timestamptz)', 'execute')
    and has_function_privilege('service_role', 'public.note_canceled_retail_refund(text,text,text,text,text,integer,integer,boolean,timestamptz)', 'execute'),
  'the new sweep and refund functions are service_role only'
);

select * from finish();
rollback;
