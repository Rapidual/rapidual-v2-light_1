-- pgTAP for migration 0013. A mismatch is stored once, the event becomes
-- mismatch rather than processed, and an unacknowledged row fails the cron check.

begin;
select plan(45);

select has_table('private', 'backend_errors', 'backend_errors exists');
select has_column('private', 'backend_errors', 'stripe_event_id', 'event id is stored');
select has_column('private', 'backend_errors', 'expected_amount_cents', 'expected amount is stored');
select has_column('private', 'backend_errors', 'amount_received_cents', 'amount received is stored');
select has_column('private', 'backend_errors', 'acknowledged_at', 'an alert can be acknowledged');
select ok(
  (select relrowsecurity from pg_class where oid = 'private.backend_errors'::regclass),
  'backend_errors has row level security'
);
select ok(
  not exists (
    select 1 from information_schema.columns
    where table_schema = 'private' and table_name = 'backend_errors'
      and column_name ~* 'secret|card|pan|cvc|payload|raw|email|phone'
  ),
  'backend_errors has no secret or card columns'
);
select ok(
  not has_table_privilege('anon', 'private.backend_errors', 'select,insert,update,delete')
    and not has_table_privilege('authenticated', 'private.backend_errors', 'select,insert,update,delete'),
  'anon and authenticated have no privileges on backend_errors'
);
select ok(
  has_table_privilege('service_role', 'private.backend_errors', 'select')
    and has_table_privilege('service_role', 'private.backend_errors', 'insert')
    and has_table_privilege('service_role', 'private.backend_errors', 'update'),
  'service_role can read and write backend_errors'
);
select ok(
  not has_function_privilege('anon', 'public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text,uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text,uuid)', 'execute')
    and not has_function_privilege('anon', 'public.record_backend_error(text,text,text,jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'public.raise_if_unacknowledged_backend_errors()', 'execute')
    and has_function_privilege('service_role', 'public.record_stripe_mismatch(text,text,text,text,text,text,integer,integer,integer,text,text,uuid)', 'execute')
    and has_function_privilege('service_role', 'public.record_backend_error(text,text,text,jsonb)', 'execute'),
  'only service_role can execute the log functions'
);

select lives_ok(
  $$create table if not exists private.backend_errors (
      id bigint generated always as identity primary key,
      at timestamptz not null default now(),
      source text not null,
      sqlstate text,
      message text not null,
      context jsonb not null default '{}'::jsonb,
      acknowledged_at timestamptz
    )$$,
  'creating backend_errors again is a no-op'
);
select lives_ok(
  $$create index if not exists backend_errors_unacked_idx
      on private.backend_errors (id)
      where acknowledged_at is null$$,
  'the unacknowledged index can be created again'
);
select lives_ok(
  $test$
    do $guard$
    begin
      drop policy if exists backend_errors_service_role on private.backend_errors;
      create policy backend_errors_service_role
        on private.backend_errors for all to service_role using (true) with check (true);
      drop policy if exists backend_errors_service_role on private.backend_errors;
      create policy backend_errors_service_role
        on private.backend_errors for all to service_role using (true) with check (true);
    end
    $guard$
  $test$,
  'the service_role policy can be applied twice'
);

select is(public.raise_if_unacknowledged_backend_errors(), 0, 'an empty log does not fail the check');

select is(
  (public.claim_stripe_event('evt_mismatch', 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'the mismatched event can be claimed'
);
select is(
  public.complete_stripe_event(
    'evt_mismatch',
    (select lease from public.stripe_events where id = 'evt_mismatch'),
    'mismatch'
  ),
  false,
  'a mismatch is not acknowledged before the row is committed'
);
select is(
  (select status from public.stripe_events where id = 'evt_mismatch'),
  'processing',
  'the event is not processed and not mismatch until the row exists'
);

select is(
  (public.record_stripe_mismatch(
    'evt_mismatch', 'payment_intent.succeeded', 'pi_mismatch', 'ord_1', 'bags',
    'Charge amount does not match the order',
    1800, 1552, 1552, 'USD', 'cus_owner',
    (select lease from public.stripe_events where id = 'evt_mismatch')
  )->>'recorded'),
  'true',
  'the mismatch is recorded'
);
select results_eq(
  $$select stripe_event_id, event_type, intent_id, order_id, kind, message,
           expected_amount_cents, amount_cents, amount_received_cents, currency, stripe_customer_id,
           context->>'alert'
    from private.backend_errors where stripe_event_id = 'evt_mismatch'$$,
  $$values (
    'evt_mismatch', 'payment_intent.succeeded', 'pi_mismatch', 'ord_1', 'bags',
    'Charge amount does not match the order',
    1800, 1552, 1552, 'usd', 'cus_owner', 'stripe_mismatch'
  )$$,
  'the row stores the event, intent, order, reason, amounts, currency, and customer'
);
select is(
  public.complete_stripe_event(
    'evt_mismatch',
    (select lease from public.stripe_events where id = 'evt_mismatch'),
    'mismatch'
  ),
  true,
  'the event is acknowledged only after the row is committed'
);
select is(
  (select status from public.stripe_events where id = 'evt_mismatch'),
  'mismatch',
  'a mismatch is not marked processed'
);

select is(
  (public.record_stripe_mismatch(
    'evt_mismatch', 'payment_intent.succeeded', 'pi_mismatch', 'ord_1', 'bags',
    'Charge amount does not match the order',
    1800, 1552, 1552, 'usd', 'cus_owner'
  )->>'duplicate'),
  'true',
  'replaying the event does not insert another row'
);
select is(
  (select count(*)::int from private.backend_errors where stripe_event_id = 'evt_mismatch'),
  1,
  'a replay leaves one mismatch row and one alert'
);
select is(
  (public.claim_stripe_event('evt_mismatch', 'payment_intent.succeeded')->>'outcome'),
  'duplicate',
  'a recorded mismatch is not delivered again'
);

select throws_ok(
  $$select public.raise_if_unacknowledged_backend_errors()$$,
  'P0001',
  'unacknowledged backend errors: 1',
  'the unacknowledged mismatch fails the cron check'
);
update private.backend_errors set acknowledged_at = now() where stripe_event_id = 'evt_mismatch';
select is(public.raise_if_unacknowledged_backend_errors(), 0, 'an acknowledged row does not fail the check');

select is(
  (public.record_stripe_mismatch(
    'evt_pan', 'payment_intent.succeeded', 'pi_pan', 'ord_pan', 'cart',
    'declined 4242424242424242 sk_test_51SECRET',
    500, 500, 500, 'usd', 'cus_owner'
  )->>'recorded'),
  'true',
  'a reason that mentions a card is still stored'
);
select is(
  (select position('4242424242424242' in message) + position('sk_test_' in message)
     from private.backend_errors where stripe_event_id = 'evt_pan'),
  0,
  'the stored reason does not keep a card number or an API key'
);

select is(
  (public.claim_stripe_event('evt_settled', 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'a settlement can be claimed'
);
select is(
  public.complete_stripe_event('evt_settled', (select lease from public.stripe_events where id = 'evt_settled')),
  true,
  'a settlement is still marked processed without a mismatch row'
);
select is(
  (select status from public.stripe_events where id = 'evt_settled'),
  'processed',
  'settled stays processed'
);

do $$
declare
  i int;
  dup int := 0;
begin
  perform public.record_stripe_mismatch(
    'evt_concurrent_reject', 'payment_intent.succeeded', 'pi_concurrent', 'ord_concurrent', 'bags',
    'PaymentIntent does not match the one stored for this order',
    1800, 2500, 2500, 'usd', 'cus_owner'
  );
  for i in 2..8 loop
    if (public.record_stripe_mismatch(
      'evt_concurrent_reject', 'payment_intent.succeeded', 'pi_concurrent', 'ord_concurrent', 'bags',
      'PaymentIntent does not match the one stored for this order',
      1800, 2500, 2500, 'usd', 'cus_owner'
    )->>'duplicate') = 'true' then
      dup := dup + 1;
    end if;
  end loop;
  if dup <> 7 then
    raise exception 'expected 7 duplicate replays, got %', dup;
  end if;
end $$;

select is(
  (select count(*)::int from private.backend_errors where stripe_event_id = 'evt_concurrent_reject'),
  1,
  'eight deliveries of one event leave one row'
);

do $$
declare
  v_ok boolean := true;
  v_command text;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    select command into v_command from cron.job where jobname = 'check-backend-errors';
    v_ok := v_command = 'select public.raise_if_unacknowledged_backend_errors()'
      and position('secret' in coalesce(v_command, '')) = 0;
  end if;
  create temporary table backend_cron_ok (ok boolean);
  insert into backend_cron_ok values (v_ok);
end $$;
select ok((select ok from backend_cron_ok), 'pg_cron raises when backend errors are unacknowledged');

select is(public.requeue_stripe_event('evt_mismatch', 'ada'), true, 'a mismatch can be requeued by name');
select is(
  (select status from public.stripe_events where id = 'evt_mismatch'),
  'failed',
  'requeue makes the event replayable'
);
select is(
  (select context->>'actor' from private.backend_errors where source = 'requeue_stripe_event'),
  'ada',
  'requeue logs who did it'
);
select ok(
  (select acknowledged_at is not null from private.backend_errors where source = 'requeue_stripe_event'),
  'a requeue audit row does not raise a new alert'
);
select is(
  (public.claim_stripe_event('evt_requeue', 'payment_intent.succeeded')->>'outcome'),
  'claimed',
  'a fresh mismatch can be claimed'
);
select is(
  (public.record_stripe_mismatch(
    'evt_requeue', 'payment_intent.succeeded', 'pi_requeue', 'ord_requeue', 'bags',
    'Charge amount does not match the order',
    1800, 1552, 1552, 'usd', 'cus_owner',
    (select lease from public.stripe_events where id = 'evt_requeue')
  )->>'recorded'),
  'true',
  'the fresh mismatch is recorded and still unacknowledged'
);
select is(
  public.complete_stripe_event(
    'evt_requeue',
    (select lease from public.stripe_events where id = 'evt_requeue'),
    'mismatch'
  ),
  true,
  'the fresh mismatch is stored on the event'
);
select is(public.requeue_stripe_event('evt_requeue', 'ada'), true, 'requeue of that mismatch succeeds');
select ok(
  (select acknowledged_at is null
     from private.backend_errors
    where stripe_event_id = 'evt_requeue' and source = 'stripe-webhook'),
  'requeue leaves the original mismatch open'
);

set local role authenticated;
select throws_ok(
  'select id from private.backend_errors',
  '42501',
  'permission denied for schema private',
  'authenticated cannot read backend errors'
);
reset role;

set local role anon;
select throws_ok(
  $$select public.record_stripe_mismatch('evt_anon', 'payment_intent.succeeded', null, null, 'bags', 'x', null, null, null, null, null)$$,
  '42501',
  'permission denied for function record_stripe_mismatch',
  'anon cannot record a mismatch'
);
reset role;

set local role service_role;
select lives_ok('select id from private.backend_errors', 'service_role can read backend errors');
reset role;

select * from finish();
rollback;
