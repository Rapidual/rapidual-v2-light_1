-- pgTAP for the abandoned cart sweep.

begin;
select plan(31);

create temp table sweep_token as
select public.begin_abandoned_cart_sweep() as token;
select ok((select token is not null from sweep_token), 'the first sweep takes the lease');
select ok(public.begin_abandoned_cart_sweep() is null, 'a second sweep does not overlap');
select is(
  public.finish_abandoned_cart_sweep('00000000-0000-0000-0000-000000000000'),
  false,
  'a different owner cannot release the lease'
);
select is(
  public.finish_abandoned_cart_sweep((select token from sweep_token)),
  true,
  'the owner releases the lease'
);
select is(public.run_abandoned_cart_sweep(), 0, 'an unconfigured sweep does nothing');
select ok(
  position('net.http_post' in pg_get_functiondef('public.run_abandoned_cart_sweep()'::regprocedure)) > 0
    and position('extnamespace' in pg_get_functiondef('public.run_abandoned_cart_sweep()'::regprocedure)) = 0
    and position('timeout_milliseconds := 30000' in pg_get_functiondef('public.run_abandoned_cart_sweep()'::regprocedure)) > 0,
  'the sweep calls net.http_post with a 30 second timeout and does not look up extensions.http_post'
);
select ok(
  position('limit 24' in pg_get_functiondef('public.list_abandoned_retail_orders()'::regprocedure)) > 0
    and position('timed_out' in pg_get_functiondef('public.check_abandoned_cart_sweep()'::regprocedure)) > 0
    and position('error_msg' in pg_get_functiondef('public.check_abandoned_cart_sweep()'::regprocedure)) > 0,
  'the batch is 24 and a pg_net timeout or transport error fails the health check'
);
select ok(
  pg_get_indexdef('public.retail_orders_abandoned_pending_idx'::regclass) like '%status = ''pending_payment''%'
    and pg_get_indexdef('public.retail_orders_abandoned_pending_idx'::regclass) not like '%drv:%',
  'the abandoned index predicate is pending_payment, matching the list'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'c1800000-0000-4000-8000-000000000018',
  'authenticated', 'authenticated', 'sweep@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Sweep"}', now(), now(),
  '', '', '', '', false, false
);

insert into public.retail_orders (user_id, subtotal_cents, status, stripe_payment_intent_id, checkout_attempt_id, created_at)
values
  ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_drv',
    'drv:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', now() - interval '40 minutes'),
  ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_old',
    '11111111-1111-4111-8111-111111111111', now() - interval '35 minutes'),
  ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_fresh', null, now()),
  ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', null, null, now()),
  ('c1800000-0000-4000-8000-000000000018', 500, 'paid', 'pi_paid', null, now() - interval '2 hours');

set local enable_seqscan = off;
create temporary table explain_plan (plan text);
do $do$
declare
  line text;
begin
  for line in execute $e$
    explain select o.id
    from public.retail_orders o
    where o.status = 'pending_payment'
      and (o.next_sweep_at is null or o.next_sweep_at <= now())
      and (
        o.stripe_payment_intent_id is not null
        or o.created_at <= now() - interval '60 minutes'
      )
    order by (o.sweep_attempts > 0), o.next_sweep_at nulls first, o.created_at
    limit 24
  $e$
  loop
    insert into explain_plan values (line);
  end loop;
end $do$;
select ok(
  (select string_agg(plan, E'\n') from explain_plan) like '%retail_orders_abandoned_pending_idx%',
  'explain uses the abandoned index for the list query'
);
set local enable_seqscan = on;

select is(
  (public.list_abandoned_retail_orders()->0->>'payment_intent_id'),
  'pi_drv',
  'the list is oldest first and includes a drv: order'
);
select is(
  (public.list_abandoned_retail_orders()->1->>'payment_intent_id'),
  'pi_old',
  'a client UUID checkout is listed too'
);
select ok(
  not exists (
    select 1 from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' = 'pi_paid'
  ),
  'a paid order is not listed'
);
select ok(
  (select count(*) from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' is null) = 0,
  'a new order with no PaymentIntent is not listed inside the margin'
);
insert into public.retail_orders (user_id, subtotal_cents, status, stripe_payment_intent_id, created_at)
values ('c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', null, now() - interval '2 hours');
select ok(
  (select count(*) from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' is null) = 1,
  'an order with no PaymentIntent is listed after the margin'
);

select throws_ok(
  $$update public.retail_orders set status = 'canceled' where stripe_payment_intent_id = 'pi_old'$$,
  '42501',
  'pending retail orders are canceled only after Stripe confirms the PaymentIntent',
  'a direct cancel is refused'
);
select is(
  public.cancel_abandoned_retail_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_old'),
    'pi_old'
  ),
  true,
  'the sweep can cancel after Stripe confirms'
);
select is(
  public.cancel_abandoned_retail_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_old'),
    'pi_old'
  ),
  true,
  'canceling the same order again is a no-op'
);
select throws_ok(
  $$update public.retail_orders set status = 'paid' where stripe_payment_intent_id = 'pi_old'$$,
  '42501',
  'canceled retail orders stay canceled',
  'canceled is terminal'
);
select throws_ok(
  $$update public.retail_orders set status = 'canceled' where stripe_payment_intent_id = 'pi_drv'$$,
  '42501',
  'pending retail orders are canceled only after Stripe confirms the PaymentIntent',
  'the guard flag is off again after the rpc'
);
select is(
  public.cancel_abandoned_retail_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_paid'),
    'pi_paid'
  ),
  false,
  'a paid order is not canceled'
);
select is(
  public.cancel_abandoned_retail_order(
    (select id from public.retail_orders
      where status = 'pending_payment' and stripe_payment_intent_id is null
        and created_at < now() - interval '60 minutes'
      limit 1),
    null
  ),
  true,
  'an old order with no PaymentIntent is canceled by the same rpc'
);

select public.note_unknown_sweep_intent('pi_missing');
select public.note_unknown_sweep_intent('pi_missing');
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_missing' and acknowledged_at is null),
  1,
  'an unknown PaymentIntent is logged once'
);
select public.clear_unknown_sweep_intent('pi_missing');
select public.note_unknown_sweep_intent('pi_missing');
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_missing' and acknowledged_at is null),
  0,
  'an acknowledged unknown PaymentIntent stays acknowledged'
);
select public.note_unknown_sweep_intent('pi_missing', 'changed');
select is(
  (select count(*)::int from private.backend_errors
    where intent_id = 'pi_missing' and acknowledged_at is null),
  1,
  'a changed unknown PaymentIntent state opens one new row'
);

insert into public.retail_orders (user_id, subtotal_cents, status, stripe_payment_intent_id, created_at, next_sweep_at)
select
  'c1800000-0000-4000-8000-000000000018',
  500,
  'pending_payment',
  'pi_parked_' || g,
  now() - interval '3 hours',
  now() + interval '1 day'
from generate_series(1, 50) as g;

insert into public.retail_orders (user_id, subtotal_cents, status, stripe_payment_intent_id, created_at)
values (
  'c1800000-0000-4000-8000-000000000018', 500, 'pending_payment', 'pi_due', now() - interval '3 hours'
);

select ok(
  exists (
    select 1 from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' = 'pi_due'
  )
  and not exists (
    select 1 from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' like 'pi_parked_%'
  ),
  'fifty parked orders do not block a fresh abandoned order'
);
select is(
  public.cancel_abandoned_retail_order(
    (select id from public.retail_orders where stripe_payment_intent_id = 'pi_due'),
    'pi_due'
  ),
  true,
  'the fresh abandoned order is canceled'
);
select is(
  (select status from public.retail_orders where stripe_payment_intent_id = 'pi_due'),
  'canceled',
  'the fresh abandoned order is no longer pending'
);

select public.note_sweep_attempt((select id from public.retail_orders where stripe_payment_intent_id = 'pi_fresh'));
select ok(
  not exists (
    select 1 from jsonb_array_elements(public.list_abandoned_retail_orders()) row
    where row->>'payment_intent_id' = 'pi_fresh'
  ),
  'a parked order is skipped until next_sweep_at'
);

insert into private.cart_sweep (id, function_url, secret)
values (1, 'https://example.test/functions/v1/stripe-sweep-abandoned-carts', 'sweep-secret');
select throws_ok(
  $$select public.check_abandoned_cart_sweep()$$,
  'P0001',
  'abandoned cart sweep heartbeat is stale',
  'a configured sweep with no heartbeat fails loudly'
);
insert into private.cart_sweep_run (at, request_id) values (now() - interval '2 minutes', 18001);
insert into net._http_response (id, status_code, timed_out) values (18001, 200, false);
select is(public.check_abandoned_cart_sweep(), 0, 'a settled 200 passes');

do $$
declare
  v_ok boolean := true;
  v_command text;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    select command into v_command from cron.job where jobname = 'check-abandoned-cart-sweep';
    v_ok := v_command = 'select public.check_abandoned_cart_sweep()';
  end if;
  create temporary table sweep_check_cron (ok boolean);
  insert into sweep_check_cron values (v_ok);
end $$;
select ok((select ok from sweep_check_cron), 'pg_cron raises when the sweep heartbeat is dead');

select * from finish();
rollback;
