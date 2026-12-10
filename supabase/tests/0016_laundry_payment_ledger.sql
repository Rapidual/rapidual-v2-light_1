-- B-155. The ledger leaves every claim in a terminal or still-retryable state,
-- and two overlapping claims cannot insert two live charges.

begin;
select plan(37);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'a16a16a1-6a16-4161-8161-161616161616',
  'authenticated', 'authenticated', 'ledger@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Ledger"}',
  now(), now(), '', '', '', '', false, false
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, counted_at,
  payment_failed_at, stripe_payment_method_id, amount_cents
) values (
  'b16b16b1-6b16-4161-8161-161616161617',
  'a16a16a1-6a16-4161-8161-161616161616',
  'delivered', 3, '2026-06-01T18:00:00Z', false, 'payment_needed', now(),
  now() - interval '2 hours', 'pm_ledger', 1800
);

select ok(
  public.record_backend_error('0016-test', 'claim closed', 'P0001', '{"order":"16161616"}'::jsonb) > 0,
  'a caught failure is stored for an operator'
);
select is(
  (select count(*)::int from private.backend_errors where source = '0016-test' and message = 'claim closed'),
  1,
  'the stored failure keeps the source and the message'
);

select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 1800, 3)->>'action',
  'claimed',
  'the first claim inserts the only live charge'
);
select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 2200, 4)->>'action',
  'in_flight',
  'a retry while that row is processing does not open a second charge'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'b16b16b1-6b16-4161-8161-161616161617' and status = 'processing'),
  1,
  'exactly one processing row exists after the retried claim'
);

select ok(
  public.transition_laundry_payment(
    (select id from public.payments where order_id = 'b16b16b1-6b16-4161-8161-161616161617' and status = 'processing'),
    'failed',
    'card_declined'
  ),
  'processing moves to failed and records why'
);
select is(
  (select failure_reason from public.payments where order_id = 'b16b16b1-6b16-4161-8161-161616161617'),
  'card_declined',
  'the failure reason is visible on the row'
);
select throws_ok(
  $$ update public.payments
       set status = 'processing'
     where order_id = 'b16b16b1-6b16-4161-8161-161616161617' $$,
  '23514',
  'illegal laundry payment transition from failed to processing',
  'a finished payment cannot become processing again'
);

select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 1800, 3)->>'action',
  'claimed',
  'a failed row can be followed by one new claim'
);

update public.payments
  set created_at = now() - interval '3 minutes'
  where order_id = 'b16b16b1-6b16-4161-8161-161616161617'
    and status = 'processing';

select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 1800, 3)->>'action',
  'claimed',
  'an unattached claim older than two minutes is abandoned'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'b16b16b1-6b16-4161-8161-161616161617' and status = 'canceled'),
  1,
  'the abandoned claim is canceled, not left processing'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'b16b16b1-6b16-4161-8161-161616161617' and status = 'processing'),
  1,
  'abandoning the old claim still leaves only one live row'
);

update public.payments
  set stripe_payment_intent_id = 'pi_live_attached',
      created_at = now() - interval '3 days'
  where order_id = 'b16b16b1-6b16-4161-8161-161616161617'
    and status = 'processing';

select is(
  public.claim_laundry_payment('b16b16b1-6b16-4161-8161-161616161617', 1800, 3)->>'action',
  'in_flight',
  'a processing row that already has an intent is not expired'
);

select throws_ok(
  $$ update public.payments
       set stripe_payment_intent_id = 'pi_other'
     where stripe_payment_intent_id = 'pi_live_attached' $$,
  '23514',
  'payment intent is immutable once set',
  'a live intent cannot be swapped for a second charge'
);

update public.orders
  set stripe_payment_intent_id = 'pi_live_attached', payment_status = 'charging', paid = false
  where id = 'b16b16b1-6b16-4161-8161-161616161617';

select is(
  (public.settle_bag_charge(
    'b16b16b1-6b16-4161-8161-161616161617', 'pi_live_attached', 'succeeded'
  )->>'applied')::boolean,
  true,
  'succeeded settles the order and the payment together'
);
select is(
  (select paid::text || ':' || payment_status from public.orders where id = 'b16b16b1-6b16-4161-8161-161616161617'),
  'true:charged',
  'the order is paid only after the ledger row succeeds'
);
select is(
  (public.settle_bag_charge(
    'b16b16b1-6b16-4161-8161-161616161617', 'pi_live_attached', 'succeeded'
  )->>'already_settled')::boolean,
  true,
  'a retried success webhook does not write the order again'
);

insert into public.orders (
  id, user_id, stage, bag_count, scheduled_for, paid, payment_status, counted_at,
  payment_failed_at, stripe_payment_method_id, amount_cents, stripe_payment_intent_id
) values (
  'c16c16c1-6c16-4161-8161-161616161618',
  'a16a16a1-6a16-4161-8161-161616161616',
  'delivered', 3, '2026-06-02T18:00:00Z', false, 'charging', now(),
  now() - interval '2 hours', 'pm_ledger', 1800, 'pi_fail'
);
insert into public.payments (order_id, status, amount_cents, bag_count, stripe_payment_intent_id)
values ('c16c16c1-6c16-4161-8161-161616161618', 'processing', 1800, 3, 'pi_fail');

select is(
  (public.settle_bag_charge(
    'c16c16c1-6c16-4161-8161-161616161618', 'pi_fail', 'failed'
  )->>'applied')::boolean,
  true,
  'a failed bag intent closes the ledger row'
);
select is(
  (select paid::text || ':' || payment_status || ':' || status
     from public.orders o
     join public.payments p on p.order_id = o.id
    where o.id = 'c16c16c1-6c16-4161-8161-161616161618'),
  'false:payment_needed:failed',
  'the order is payment_needed and the payment is failed, not stuck processing'
);
select is(
  (public.settle_bag_charge(
    'c16c16c1-6c16-4161-8161-161616161618', 'pi_other', 'failed'
  )->>'reason'),
  'failed',
  'a different intent does not match the failed payment'
);
select is(
  (select status from public.payments where order_id = 'c16c16c1-6c16-4161-8161-161616161618'),
  'failed',
  'the failed payment stays failed'
);

-- The failed payment above is terminal, so a mismatched intent finds no processing
-- row and does not change the order. The reason is already_succeeded only when
-- the matched row succeeded. Confirm the order stayed payment_needed.
select is(
  (select payment_status from public.orders where id = 'c16c16c1-6c16-4161-8161-161616161618'),
  'payment_needed',
  'a mismatched failure event leaves the order payment_needed'
);

select is(
  (select count(*)::int from public.claim_due_laundry_retry(now())),
  1,
  'a due unpaid order can be leased'
);
select is(
  (select charge_retry_count from public.orders where id = 'c16c16c1-6c16-4161-8161-161616161618'),
  0,
  'leasing the slot does not burn the retry attempt'
);
select is(
  (select count(*)::int from public.claim_due_laundry_retry(now())),
  0,
  'a second worker does not take the leased slot'
);
select is(
  public.release_laundry_retry_lease('c16c16c1-6c16-4161-8161-161616161618'),
  1,
  'releasing the lease gives the slot back'
);
select is(
  public.commit_laundry_retry_attempt('c16c16c1-6c16-4161-8161-161616161618'),
  0,
  'a released slot cannot be committed'
);

select is(
  (select count(*)::int from public.claim_due_laundry_retry(now())),
  1,
  'the same slot can be leased again'
);
select is(
  public.commit_laundry_retry_attempt('c16c16c1-6c16-4161-8161-161616161618'),
  1,
  'committing the attempt advances the counter once'
);
select is(
  (select charge_retry_count from public.orders where id = 'c16c16c1-6c16-4161-8161-161616161618'),
  1,
  'the counter moved only after the attempt was committed'
);
select is(
  public.commit_laundry_retry_attempt('c16c16c1-6c16-4161-8161-161616161618'),
  0,
  'a second commit does not advance the counter again'
);

update public.orders
  set laundry_retry_leased_until = now() + interval '10 minutes'
  where id = 'b16b16b1-6b16-4161-8161-161616161617';

do $$
begin
  perform set_config('request.jwt.claim.sub', 'a16a16a1-6a16-4161-8161-161616161616', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    '{"sub":"a16a16a1-6a16-4161-8161-161616161616","role":"authenticated"}',
    true
  );
end $$;
set local role authenticated;

update public.orders
  set laundry_retry_leased_until = null
  where id = 'b16b16b1-6b16-4161-8161-161616161617';

select ok(
  (select laundry_retry_leased_until is not null from public.orders where id = 'b16b16b1-6b16-4161-8161-161616161617'),
  'a customer cannot clear a retry lease'
);

select throws_ok(
  $$ select public.record_backend_error('member', 'nope', null, '{}'::jsonb) $$,
  '42501',
  'permission denied for function record_backend_error',
  'members cannot write the operator error log'
);
select throws_ok(
  $$ select count(*) from private.backend_errors $$,
  '42501',
  'permission denied for schema private',
  'members cannot read the operator error log'
);

reset role;

-- Overlapping claims. Session "hold" locks the order and inserts the live
-- row. Session "other" calls claim and blocks on that lock. After hold
-- commits, the waiter must observe in_flight and must not insert another row.
select lives_ok(
  $$ create extension if not exists dblink $$,
  'dblink is available for the overlapping claim'
);
set local search_path = public, extensions;

select dblink_connect('setup', format('host=127.0.0.1 dbname=%s user=%s password=postgres', current_database(), current_user));
select dblink_exec('setup', $sql$
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token,
    is_sso_user, is_anonymous
  ) values (
    '00000000-0000-0000-0000-000000000000',
    'd16d16d1-6d16-4161-8161-161616161619',
    'authenticated', 'authenticated', 'race@rapidual.test', 'test-not-a-login', now(),
    '{"provider":"email","providers":["email"]}', '{}',
    now(), now(), '', '', '', '', false, false
  )
$sql$);
select dblink_exec('setup', $sql$
  insert into public.orders (id, user_id, stage, bag_count, scheduled_for, paid, payment_status)
  values (
    'e16e16e1-6e16-4161-8161-161616161620',
    'd16d16d1-6d16-4161-8161-161616161619',
    'delivered', 3, '2026-06-03T18:00:00Z', false, 'method_saved'
  )
$sql$);

select dblink_connect('hold', format('host=127.0.0.1 dbname=%s user=%s password=postgres', current_database(), current_user));
select dblink_exec('hold', 'begin');
select id from dblink(
  'hold',
  $sql$ select id from public.orders where id = 'e16e16e1-6e16-4161-8161-161616161620' for update $sql$
) as t(id uuid);
select dblink_exec('hold', $sql$
  insert into public.payments (order_id, status, amount_cents, bag_count)
  values ('e16e16e1-6e16-4161-8161-161616161620', 'processing', 1800, 3)
$sql$);

select dblink_connect('other', format('host=127.0.0.1 dbname=%s user=%s password=postgres', current_database(), current_user));
select dblink_exec('other', 'set statement_timeout = 8000');
select dblink_send_query('other', $sql$
  select public.claim_laundry_payment(
    'e16e16e1-6e16-4161-8161-161616161620', 1800, 3
  )->>'action'
$sql$);
select pg_sleep(0.3);
select dblink_exec('hold', 'commit');

select is(
  (select result from dblink_get_result('other') as t(result text)),
  'in_flight',
  'an overlapping claim sees the locked row and does not start a second charge'
);
select is(
  (select count(*)::int from public.payments
    where order_id = 'e16e16e1-6e16-4161-8161-161616161620' and status in ('processing', 'succeeded')),
  1,
  'the overlapping claim leaves exactly one live charge'
);

select dblink_exec('setup', $sql$
  delete from public.orders where id = 'e16e16e1-6e16-4161-8161-161616161620'
$sql$);
select dblink_exec('setup', $sql$
  delete from auth.users where id = 'd16d16d1-6d16-4161-8161-161616161619'
$sql$);
select dblink_disconnect('other');
select dblink_disconnect('hold');
select dblink_disconnect('setup');

select * from finish();
rollback;
