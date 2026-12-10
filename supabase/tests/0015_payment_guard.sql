-- pgTAP for the payment-field freeze and the one-live-charge rule in 0015.
-- Local database only (`supabase test db --local`). No Stripe calls and no secrets.
--
-- 77 assertions:
--   2  function body names every guarded column and both end-user roles
--   54 customer, driver, and anon, one per guarded column
--   2  service_role can still write the charge columns
--   2  a locked unpaid order cannot be prepared a second time
--   3  a charged tip cannot be cleared and reserved again
--   2  that tip is still one earnings row for the return driver
--   12 concurrent claims, a retry, the unique index, and one deterministic intent id

begin;
select plan(77);

-- Columns the trigger puts back for authenticated and anon.
create temp table guard_writes (
  col text primary key,
  rhs text not null
);
insert into guard_writes (col, rhs) values
  ('paid', 'true'),
  ('amount_cents', '1'),
  ('stripe_payment_intent_id', '''pi_hacked'''),
  ('stripe_payment_method_id', '''pm_hacked'''),
  ('stripe_tip_payment_intent_id', '''pi_tip_hacked'''),
  ('pending_tip_cents', '900'),
  ('tip_cents', '500'),
  ('payment_status', '''unpaid'''),
  ('counted_at', 'null'),
  ('payment_failed_at', 'null'),
  ('charge_retry_count', '0'),
  ('charge_last_attempt_at', 'null'),
  ('laundry_charge_token', 'null'),
  ('laundry_charge_locked_at', 'null'),
  ('tip_status', '''charged'''),
  ('tip_charged_at', 'null'),
  ('bag_count', '9'),
  ('per_bag_price', '1');

grant select on guard_writes to anon, authenticated, service_role;

select is(
  (
    select coalesce(string_agg(w.col, ',' order by w.col), '')
    from guard_writes w
    where position(
      w.col in pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)
    ) = 0
  ),
  '',
  'protect_order_payment_fields names every guarded column'
);

select ok(
  position('authenticated' in pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)) > 0
  and position('anon' in pg_get_functiondef('public.protect_order_payment_fields()'::regprocedure)) > 0,
  'the guard applies to authenticated and anon sessions'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'c15c0000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated', 'guard-customer@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Guard Customer"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'c15d0000-0000-4000-8000-0000000000d1', 'authenticated', 'authenticated', 'guard-driver@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Guard Driver"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true
where id = 'c15d0000-0000-4000-8000-0000000000d1';

insert into public.addresses (id, user_id, line1, city, state, zip, lat, lng)
values (
  'c15a0000-0000-4000-8000-0000000000a1',
  'c15c0000-0000-4000-8000-0000000000c1',
  '15 Guard St', 'Irvine', 'CA', '92618', 33.65, -117.74
);

-- Delivered and tipped first. An unpaid counted order blocks the next insert.
-- The return driver should see this tip once.
insert into public.orders (
  id, user_id, address_id, stage, bag_count, per_bag_price, scheduled_for,
  paid, amount_cents, payment_status, counted_at,
  stripe_payment_method_id, stripe_tip_payment_intent_id,
  pending_tip_cents, tip_cents, tip_status, tip_charged_at
) values (
  'c15e0000-0000-4000-8000-0000000000e1',
  'c15c0000-0000-4000-8000-0000000000c1',
  'c15a0000-0000-4000-8000-0000000000a1',
  'delivered', 2, 6.50, '2026-12-01 20:00:00+00',
  true, 1400, 'charged', '2026-12-01 18:00:00+00',
  'pm_tip_original', 'pi_tip_original',
  500, 500, 'charged', '2026-12-02 20:00:00+00'
);

update public.stops
set assigned_driver_id = 'c15d0000-0000-4000-8000-0000000000d1',
    status = 'completed'
where order_id = 'c15e0000-0000-4000-8000-0000000000e1'
  and kind = 'laundry_return';

-- Unpaid, lock held. Clients must not be able to clear it and open a second charge.
insert into public.orders (
  id, user_id, address_id, stage, bag_count, per_bag_price, scheduled_for,
  paid, amount_cents, payment_status, counted_at,
  stripe_payment_intent_id, stripe_payment_method_id, stripe_tip_payment_intent_id,
  pending_tip_cents, tip_cents, tip_status, tip_charged_at,
  payment_failed_at, charge_retry_count, charge_last_attempt_at,
  laundry_charge_token, laundry_charge_locked_at
) values (
  'c15b0000-0000-4000-8000-0000000000b1',
  'c15c0000-0000-4000-8000-0000000000c1',
  'c15a0000-0000-4000-8000-0000000000a1',
  'washing', 2, 6.50, '2026-12-01 20:00:00+00',
  false, 1400, 'payment_needed', '2026-12-01 18:00:00+00',
  'pi_lock_original', 'pm_lock_original', null,
  0, 0, 'none', null,
  '2026-12-01 18:05:00+00', 2, '2026-12-01 18:06:00+00',
  '11111111-1111-4111-8111-111111111111', now()
);

-- The assigned-driver update policy is the path that used to skip the freeze.
update public.stops
set assigned_driver_id = 'c15d0000-0000-4000-8000-0000000000d1'
where order_id = 'c15b0000-0000-4000-8000-0000000000b1'
  and kind = 'laundry_pickup';

create temp table guard_snapshot as
select to_jsonb(o) as body
from public.orders o
where o.id = 'c15b0000-0000-4000-8000-0000000000b1';

create temp table guard_log (
  actor text not null,
  col text not null,
  unchanged boolean not null,
  primary key (actor, col)
);

-- Runs the writes as the current role. Customer and driver must match a row
-- (RLS allowed the update) so a frozen value is the trigger, not a hidden row.
-- Anon is denied either by privilege or by RLS. Any other error propagates.
create procedure pg_temp.freeze_writes(p_actor text, p_order uuid)
language plpgsql
as $$
declare
  r record;
  n int;
begin
  for r in select col, rhs from guard_writes order by col loop
    begin
      execute format(
        'update public.orders set %I = %s where id = %L',
        r.col, r.rhs, p_order
      );
      get diagnostics n = row_count;
      if p_actor in ('customer', 'driver') and n <> 1 then
        raise exception '% update of % touched % rows', p_actor, r.col, n;
      end if;
    exception
      when insufficient_privilege then
        if p_actor <> 'anon' then
          raise;
        end if;
    end;
  end loop;
end;
$$;

-- Anon is not the row owner. Privilege errors are the denial. Other errors propagate.
create procedure pg_temp.freeze_writes_anon(p_order uuid)
language plpgsql
as $$
declare
  r record;
begin
  for r in select col, rhs from guard_writes order by col loop
    begin
      execute format(
        'update public.orders set %I = %s where id = %L',
        r.col, r.rhs, p_order
      );
    exception
      when insufficient_privilege then
        null;
    end;
  end loop;
end;
$$;

select set_config('request.jwt.claim.sub', 'c15c0000-0000-4000-8000-0000000000c1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"c15c0000-0000-4000-8000-0000000000c1","role":"authenticated"}',
  true
);
set local role authenticated;
call pg_temp.freeze_writes('customer', 'c15b0000-0000-4000-8000-0000000000b1');
reset role;
insert into guard_log (actor, col, unchanged)
select 'customer', w.col,
  s.body -> w.col is not distinct from to_jsonb(o) -> w.col
from guard_writes w
cross join guard_snapshot s
cross join public.orders o
where o.id = 'c15b0000-0000-4000-8000-0000000000b1';

select set_config('request.jwt.claim.sub', 'c15d0000-0000-4000-8000-0000000000d1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"c15d0000-0000-4000-8000-0000000000d1","role":"authenticated"}',
  true
);
set local role authenticated;
call pg_temp.freeze_writes('driver', 'c15b0000-0000-4000-8000-0000000000b1');
reset role;
insert into guard_log (actor, col, unchanged)
select 'driver', w.col,
  s.body -> w.col is not distinct from to_jsonb(o) -> w.col
from guard_writes w
cross join guard_snapshot s
cross join public.orders o
where o.id = 'c15b0000-0000-4000-8000-0000000000b1';

select set_config('request.jwt.claim.sub', 'c15d0000-0000-4000-8000-0000000000d1', true);
select set_config('request.jwt.claim.role', 'anon', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"c15d0000-0000-4000-8000-0000000000d1","role":"anon"}',
  true
);
set local role anon;
call pg_temp.freeze_writes_anon('c15b0000-0000-4000-8000-0000000000b1');
reset role;

insert into guard_log (actor, col, unchanged)
select 'anon', w.col,
  s.body -> w.col is not distinct from to_jsonb(o) -> w.col
from guard_writes w
cross join guard_snapshot s
cross join public.orders o
where o.id = 'c15b0000-0000-4000-8000-0000000000b1';

select ok(unchanged, actor || ' cannot write ' || col)
from guard_log
order by actor, col;

-- JWT cleared so auth.role() is service_role, matching the charge functions.
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;

update public.orders
set charge_retry_count = 7,
    charge_last_attempt_at = '2026-06-01 00:00:00+00'
where id = 'c15b0000-0000-4000-8000-0000000000b1';

select is(
  (select charge_retry_count from public.orders where id = 'c15b0000-0000-4000-8000-0000000000b1'),
  7,
  'service_role can write charge_retry_count'
);
select is(
  (select charge_last_attempt_at from public.orders where id = 'c15b0000-0000-4000-8000-0000000000b1'),
  '2026-06-01 00:00:00+00'::timestamptz,
  'service_role can write charge_last_attempt_at'
);

reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '', true);

-- Put the lock columns back. service_role was allowed to change the counters,
-- and prepare checks the token, not the retry count.
update public.orders
set charge_retry_count = 2,
    charge_last_attempt_at = '2026-12-01 18:06:00+00',
    laundry_charge_locked_at = now()
where id = 'c15b0000-0000-4000-8000-0000000000b1';

select is(
  (public.prepare_laundry_charge('c15b0000-0000-4000-8000-0000000000b1')->>'reason'),
  'in_flight',
  'a second prepare while the token is locked does not open another charge'
);
select is(
  (select laundry_charge_token from public.orders where id = 'c15b0000-0000-4000-8000-0000000000b1'),
  '11111111-1111-4111-8111-111111111111'::uuid,
  'the charge token survived customer, driver, and anon writes'
);

select set_config('request.jwt.claim.sub', 'c15c0000-0000-4000-8000-0000000000c1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"c15c0000-0000-4000-8000-0000000000c1","role":"authenticated"}',
  true
);
set local role authenticated;
do $$
declare
  n int;
begin
  update public.orders
  set tip_status = 'none',
      tip_cents = 0,
      tip_charged_at = null
  where id = 'c15e0000-0000-4000-8000-0000000000e1';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'customer tip update touched % rows', n;
  end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', '', true);
select set_config('request.jwt.claims', '', true);

select is(
  (select tip_status from public.orders where id = 'c15e0000-0000-4000-8000-0000000000e1'),
  'charged',
  'a customer cannot flip a charged tip back to none'
);
select is(
  (public.reserve_order_tip(
    'c15e0000-0000-4000-8000-0000000000e1',
    'c15c0000-0000-4000-8000-0000000000c1',
    500
  )->>'code'),
  'already_tipped',
  'a retried tip on a charged order does not reserve a second charge'
);
select is(
  (select tip_cents from public.orders where id = 'c15e0000-0000-4000-8000-0000000000e1'),
  500,
  'the charged tip amount is still 500 cents'
);

select set_config('request.jwt.claim.sub', 'c15d0000-0000-4000-8000-0000000000d1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"c15d0000-0000-4000-8000-0000000000d1","role":"authenticated"}',
  true
);
set local role authenticated;

select is(
  coalesce((
    select sum((t->>'charged_cents')::int)
    from jsonb_array_elements(public.driver_earnings('2026-12-02'::date, '2026-12-02'::date)->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'order_id' = 'c15e0000-0000-4000-8000-0000000000e1'
      and t->>'status' = 'charged'
  ), 0)::int,
  500,
  'driver earnings still counts the protected tip once'
);
select is(
  (
    select count(*)
    from jsonb_array_elements(public.driver_earnings('2026-12-02'::date, '2026-12-02'::date)->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'order_id' = 'c15e0000-0000-4000-8000-0000000000e1'
  )::int,
  1,
  'driver earnings does not list that tip twice'
);

reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Concurrent claims commit on their own connections so both can run at once.
-- The fixture is deleted on those connections too; this transaction rolls back
-- and would otherwise leave the race rows behind.
create extension if not exists dblink;

-- 127.0.0.1 is trust in the local image, so a password there is ignored and
-- dblink refuses the session. Use the server's own address, which requires
-- the local Supabase password. That value is the documented local default,
-- not a hosted secret.
do $$
declare
  v_host text := host(inet_server_addr());
begin
  if v_host is null or v_host in ('127.0.0.1', '::1') then
    raise exception 'run this test over TCP so the race sessions can authenticate';
  end if;
  perform set_config(
    'test.charge_conn',
    format('host=%s dbname=postgres user=postgres password=postgres', v_host),
    true
  );
end $$;

select dblink_connect('race_admin', current_setting('test.charge_conn'));
select dblink_exec('race_admin', $cleanup$
  delete from auth.users where id = 'c15f0000-0000-4000-8000-0000000000f1'
$cleanup$);

select dblink_exec('race_admin', $setup$
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token,
    is_sso_user, is_anonymous
  ) values (
    '00000000-0000-0000-0000-000000000000',
    'c15f0000-0000-4000-8000-0000000000f1',
    'authenticated', 'authenticated', 'guard-race@rapidual.test', 'test-not-a-login', now(),
    '{"provider":"email","providers":["email"]}', '{"full_name":"Race Customer"}',
    now(), now(), '', '', '', '', false, false
  );
  insert into public.addresses (id, user_id, line1, city, state, zip, lat, lng)
  values (
    'c15f0000-0000-4000-8000-0000000000a2',
    'c15f0000-0000-4000-8000-0000000000f1',
    '15 Race St', 'Irvine', 'CA', '92618', 33.65, -117.74
  );
  insert into public.orders (
    id, user_id, address_id, stage, bag_count, scheduled_for,
    paid, payment_status, stripe_payment_method_id
  ) values (
    'c15f0000-0000-4000-8000-0000000000e2',
    'c15f0000-0000-4000-8000-0000000000f1',
    'c15f0000-0000-4000-8000-0000000000a2',
    'washing', 2, now(),
    false, 'method_saved', 'pm_race'
  );
$setup$);

select dblink_connect('race_a', current_setting('test.charge_conn'));
select dblink_connect('race_b', current_setting('test.charge_conn'));
select dblink_exec('race_a', 'set lock_timeout = ''8s''');
select dblink_exec('race_b', 'set lock_timeout = ''8s''');
select dblink_send_query(
  'race_a',
  $q$select public.claim_laundry_payment('c15f0000-0000-4000-8000-0000000000e2', 1400, 2)$q$
);
select dblink_send_query(
  'race_b',
  $q$select public.claim_laundry_payment('c15f0000-0000-4000-8000-0000000000e2', 1400, 2)$q$
);

create temp table race_claim (conn text primary key, body jsonb);
insert into race_claim (conn, body)
select 'a', result from dblink_get_result('race_a') as t(result jsonb);
insert into race_claim (conn, body)
select 'b', result from dblink_get_result('race_b') as t(result jsonb);

select is(
  (select count(*) from race_claim where body->>'action' = 'claimed')::int,
  1,
  'one of two concurrent claims wins'
);
select is(
  (select count(*) from race_claim where body->>'action' = 'in_flight')::int,
  1,
  'the other concurrent claim is in flight'
);
select is(
  (select count(distinct body->>'payment_id') from race_claim)::int,
  1,
  'both concurrent claims refer to one payment row'
);
select is(
  (
    select count(*)
    from public.payments
    where order_id = 'c15f0000-0000-4000-8000-0000000000e2'
      and status in ('processing', 'succeeded')
  )::int,
  1,
  'concurrent claims leave exactly one live charge'
);

select is(
  (public.claim_laundry_payment('c15f0000-0000-4000-8000-0000000000e2', 1400, 2)->>'action'),
  'in_flight',
  'a retried claim does not open a second charge'
);
select is(
  (
    select count(*)
    from public.payments
    where order_id = 'c15f0000-0000-4000-8000-0000000000e2'
      and status in ('processing', 'succeeded')
  )::int,
  1,
  'the retried claim still leaves one live charge'
);

select throws_ok(
  $$
    insert into public.payments (order_id, status, amount_cents, bag_count)
    values ('c15f0000-0000-4000-8000-0000000000e2', 'processing', 1400, 2)
  $$,
  '23505',
  'duplicate key value violates unique constraint "payments_one_live_charge"',
  'a second processing row raises instead of being swallowed'
);

-- Same formula as laundryChargeIdempotencyKey: laundry-{orderId}-{paymentId}.
-- No bag count and no clock. Repeating the attach keeps that one id.
select ok(
  (
    select stripe_payment_intent_id is null
    from public.payments
    where id = (
      select (body->>'payment_id')::uuid from race_claim where body->>'action' = 'claimed'
    )
  ),
  'the claimed row has no intent until attach'
);

select public.attach_laundry_payment_intent(
  (select (body->>'payment_id')::uuid from race_claim where body->>'action' = 'claimed'),
  (
    select 'laundry-' || 'c15f0000-0000-4000-8000-0000000000e2' || '-' || (body->>'payment_id')
    from race_claim where body->>'action' = 'claimed'
  )
);
select public.attach_laundry_payment_intent(
  (select (body->>'payment_id')::uuid from race_claim where body->>'action' = 'claimed'),
  (
    select 'laundry-' || 'c15f0000-0000-4000-8000-0000000000e2' || '-' || (body->>'payment_id')
    from race_claim where body->>'action' = 'claimed'
  )
);

select is(
  (select stripe_payment_intent_id from public.payments where order_id = 'c15f0000-0000-4000-8000-0000000000e2'),
  (
    select 'laundry-' || 'c15f0000-0000-4000-8000-0000000000e2' || '-' || id::text
    from public.payments
    where order_id = 'c15f0000-0000-4000-8000-0000000000e2'
  ),
  'the retried attach keeps the deterministic laundry idempotency key'
);
select is(
  (select count(*) from public.payments where order_id = 'c15f0000-0000-4000-8000-0000000000e2')::int,
  1,
  'retrying the attach does not insert a second payment'
);

select public.finish_laundry_payment(
  (select id from public.payments where order_id = 'c15f0000-0000-4000-8000-0000000000e2'),
  'succeeded'
);
select is(
  (public.claim_laundry_payment('c15f0000-0000-4000-8000-0000000000e2', 1400, 2)->>'action'),
  'already_paid',
  'a charge retry after success does not create another charge'
);
select is(
  (
    select count(*)
    from public.payments
    where order_id = 'c15f0000-0000-4000-8000-0000000000e2'
      and status = 'succeeded'
  )::int,
  1,
  'exactly one succeeded charge remains'
);

-- Do not delete the race user from here. This transaction holds row locks on
-- the order it just finished, so a second connection's delete waits forever.
-- The opening delete runs after this transaction rolls back.
select dblink_disconnect('race_a');
select dblink_disconnect('race_b');
select dblink_disconnect('race_admin');

select * from finish();
rollback;
