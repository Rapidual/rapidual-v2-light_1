-- pgTAP for the payment-field freeze and the one-live-charge rule in 0015.
-- Local database only (`supabase test db --local`). No Stripe calls and no secrets.
--
-- 65 assertions:
--   2  function body names every guarded column and both end-user roles
--   54 customer, driver, and anon, one per guarded column
--   2  service_role can still write the charge columns
--   2  a locked unpaid order cannot be prepared a second time
--   3  a charged tip cannot be cleared and reserved again
--   2  that tip is still one earnings row for the return driver
-- The concurrent charge race lives in scripts/race-one-charge.sh. It reads the
-- database password from the environment and deletes its rows on the way out.

begin;
select plan(65);
-- 0046 stops a driver from reaching the row at all. This file tests the trigger
-- behind that, so 0046 comes off first.
\ir 0046_rollback_body.sqlinc

-- Next Tuesday 08:30 America/Los_Angeles. ZIP 92618 (Irvine) is a Tuesday route.
-- Today itself is skipped so 08:30 is not already in the past.
create temp table fixture_pickup as
select (
  (
    (now() at time zone 'America/Los_Angeles')::date
    + (((2 - extract(dow from (now() at time zone 'America/Los_Angeles'))::int + 7) % 7))
    + case
        when extract(dow from (now() at time zone 'America/Los_Angeles'))::int = 2 then 7
        else 0
      end
  )::timestamp + time '08:30'
) at time zone 'America/Los_Angeles' as scheduled_for;
grant select on fixture_pickup to anon, authenticated, service_role;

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
  ('tip_charged_at', '''2026-08-01 12:00:00+00'''),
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
  'delivered', 2, 6.50, (select scheduled_for from fixture_pickup),
  true, 1400, 'charged', '2026-12-01 18:00:00+00',
  'pm_tip_original', 'pi_tip_original',
  500, 500, 'charged', (
    select (
      (((scheduled_for at time zone 'America/Los_Angeles')::date + 1) + time '12:00')
      at time zone 'America/Los_Angeles'
    )
    from fixture_pickup
  )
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
  'washing', 2, 6.50, (select scheduled_for from fixture_pickup),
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
    from jsonb_array_elements(public.driver_earnings(
      (select ((scheduled_for at time zone 'America/Los_Angeles')::date + 1) from fixture_pickup),
      (select ((scheduled_for at time zone 'America/Los_Angeles')::date + 1) from fixture_pickup)
    )->'days') d,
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
    from jsonb_array_elements(public.driver_earnings(
      (select ((scheduled_for at time zone 'America/Los_Angeles')::date + 1) from fixture_pickup),
      (select ((scheduled_for at time zone 'America/Los_Angeles')::date + 1) from fixture_pickup)
    )->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'order_id' = 'c15e0000-0000-4000-8000-0000000000e1'
  )::int,
  1,
  'driver earnings does not list that tip twice'
);

reset role;

select * from finish();
rollback;
