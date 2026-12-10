-- pgTAP for migration 0015 (driver earnings, renumbered from 0012). Local database only (`supabase test db --local`).
-- Fixture coordinates are customer addresses, not a WashHQ location.

begin;
select plan(26);

select is(public.tip_attribution(), 'return', 'TIP_ATTRIBUTION defaults to the return driver');

select is(public.earnings_week_start('2026-12-10'::date), '2026-12-07'::date, 'a Thursday starts the week on Monday');
select is(public.earnings_week_start('2026-12-07'::date), '2026-12-07'::date, 'Monday is its own week start');
select is(public.earnings_week_start('2026-12-13'::date), '2026-12-07'::date, 'Sunday belongs to the Monday that opened the week');

select is(
  (
    select prosecdef
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'driver_earnings'
  ),
  false,
  'driver_earnings is security invoker'
);

select ok(
  exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'driver_charged_tips'
      and 'security_invoker=true' = any (c.reloptions)
  ),
  'driver_charged_tips is security invoker'
);

select ok(
  position('ratings' in lower(pg_get_functiondef('public.driver_earnings(date,date)'::regprocedure))) = 0
  and position('ratings' in lower(pg_get_functiondef('public.driver_attributed_tips(date,date)'::regprocedure))) = 0,
  'earnings does not read ratings'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'tips-a@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Driver A"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'tips-b@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Driver B"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'tips-c@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Customer C"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true
where id in ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

insert into public.addresses (id, user_id, line1, city, state, zip, lat, lng)
values (
  'c1111111-1111-4111-8111-1111111111c1',
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  '1 Fixture St', 'Irvine', 'CA', '92618', 33.65, -117.74
);

-- Next Tuesday 08:30 America/Los_Angeles. 92618 is Irvine, whose route day is Tuesday.
-- Skip today when today is Tuesday so 08:30 is not already in the past.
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

-- a_return: A delivered, B picked up. Charged today.
-- b_return: B delivered, A picked up. Charged today. A must not see it.
-- a_late: A delivered 8 days ago, charged now. Counts on today, with a note.
-- a_pending: A delivered today, payment not settled. ratings.tip_cents disagrees.
-- a_failed: created after tip_status exists.
insert into public.orders (
  id, user_id, address_id, stage, bag_count, scheduled_for,
  tip_cents, pending_tip_cents, stripe_tip_payment_intent_id, tip_charged_at, tip_status,
  payment_failed_at, charge_retry_count, laundry_charge_token
) values
  ('a1111111-1111-4111-8111-1111111111a1', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'c1111111-1111-4111-8111-1111111111c1', 'delivered', 1, (select scheduled_for from fixture_pickup), 400, 400, 'pi_a_today', now(), 'charged', '2026-12-01 12:00:00+00', 2, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
  ('b1111111-1111-4111-8111-1111111111b1', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'c1111111-1111-4111-8111-1111111111c1', 'delivered', 1, (select scheduled_for from fixture_pickup), 700, 700, 'pi_b_today', now(), 'charged', null, 0, null),
  ('a2222222-2222-4222-8222-2222222222a2', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'c1111111-1111-4111-8111-1111111111c1', 'delivered', 1, (select scheduled_for from fixture_pickup), 900, 900, 'pi_a_late', now(), 'charged', null, 0, null),
  ('d1111111-1111-4111-8111-1111111111d1', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'c1111111-1111-4111-8111-1111111111c1', 'delivered', 1, (select scheduled_for from fixture_pickup), 0, 500, 'pi_pending', null, 'pending', null, 0, null);

insert into public.ratings (order_id, user_id, driver, timeliness, quality, tip_cents)
values ('d1111111-1111-4111-8111-1111111111d1', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 5, 5, 5, 5000);

update public.stops set
  assigned_driver_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  service_date = (now() at time zone 'America/Los_Angeles')::date,
  seq = 1
where order_id = 'a1111111-1111-4111-8111-1111111111a1' and kind = 'laundry_pickup';

update public.stops set
  assigned_driver_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  service_date = (now() at time zone 'America/Los_Angeles')::date,
  seq = 2,
  status = 'completed'
where order_id = 'a1111111-1111-4111-8111-1111111111a1' and kind = 'laundry_return';

update public.stops set
  assigned_driver_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  service_date = (now() at time zone 'America/Los_Angeles')::date,
  seq = 3
where order_id = 'b1111111-1111-4111-8111-1111111111b1' and kind = 'laundry_pickup';

update public.stops set
  assigned_driver_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  service_date = (now() at time zone 'America/Los_Angeles')::date,
  seq = 4,
  status = 'completed'
where order_id = 'b1111111-1111-4111-8111-1111111111b1' and kind = 'laundry_return';

update public.stops set
  assigned_driver_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  service_date = ((now() - interval '8 days') at time zone 'America/Los_Angeles')::date,
  seq = 1,
  status = 'completed'
where order_id = 'a2222222-2222-4222-8222-2222222222a2' and kind = 'laundry_return';

update public.stops set
  assigned_driver_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  service_date = ((now() - interval '8 days') at time zone 'America/Los_Angeles')::date,
  seq = 2
where order_id = 'a2222222-2222-4222-8222-2222222222a2' and kind = 'laundry_pickup';

update public.stops set
  assigned_driver_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  service_date = (now() at time zone 'America/Los_Angeles')::date,
  seq = 5,
  status = 'completed'
where order_id = 'd1111111-1111-4111-8111-1111111111d1' and kind = 'laundry_return';

insert into public.retail_orders (id, user_id, status, subtotal_cents)
values ('c2222222-2222-4222-8222-2222222222c2', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'pending_payment', 0);

update public.retail_orders
set status = 'paid', subtotal_cents = 100
where id = 'c2222222-2222-4222-8222-2222222222c2';

update public.stops
set assigned_driver_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    service_date = (now() at time zone 'America/Los_Angeles')::date,
    seq = 9,
    status = 'completed'
where retail_order_id = 'c2222222-2222-4222-8222-2222222222c2'
  and kind = 'retail_dropoff';

-- Customer and driver JWTs cannot reset the charge lock. 0009's
-- protect_order_payment_fields keeps these four columns.
do $$
begin
  perform set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'role', 'authenticated')::text,
    true
  );
end $$;
set local role authenticated;
update public.orders set
  tip_status = 'failed',
  payment_failed_at = null,
  charge_retry_count = 0,
  laundry_charge_token = null
where id = 'a1111111-1111-4111-8111-1111111111a1';
reset role;

select ok(
  (
    select tip_status = 'charged'
      and payment_failed_at = '2026-12-01 12:00:00+00'
      and charge_retry_count = 2
      and laundry_charge_token = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    from public.orders
    where id = 'a1111111-1111-4111-8111-1111111111a1'
  ),
  'a customer login cannot change tip_status, payment_failed_at, charge_retry_count, or laundry_charge_token'
);

do $$
begin
  perform set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
    true
  );
end $$;
set local role authenticated;
update public.orders set
  tip_status = 'none',
  payment_failed_at = null,
  charge_retry_count = 9,
  laundry_charge_token = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
where id = 'a1111111-1111-4111-8111-1111111111a1';
reset role;

select ok(
  (
    select tip_status = 'charged'
      and charge_retry_count = 2
      and laundry_charge_token = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    from public.orders
    where id = 'a1111111-1111-4111-8111-1111111111a1'
  ),
  'a driver login cannot change tip_status, payment_failed_at, charge_retry_count, or laundry_charge_token'
);

do $$
begin
  perform set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
    true
  );
end $$;
set local role authenticated;

select is(auth.uid(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, 'session is driver A');

select is(
  (select count(*) from public.driver_charged_tips where order_id = 'b1111111-1111-4111-8111-1111111111b1')::int,
  0,
  'driver A cannot see driver B tips'
);

select is(
  (select coalesce(sum(charged_cents), 0)::int from public.driver_charged_tips where order_id = 'a1111111-1111-4111-8111-1111111111a1'),
  400,
  'the return driver is paid once for that order'
);

select is(
  (
    select (public.driver_earnings(public.oc_today(), public.oc_today())->'days'->0->>'tips_charged_cents')::int
  ),
  400 + 900,
  'today charged total is the return tip plus the late tip'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'order_id' = 'a1111111-1111-4111-8111-1111111111a1'
      and t->>'status' = 'charged'
      and (t->>'charged_cents')::int = 400
  ),
  'the return driver sees the charged tip'
);

select ok(
  not exists (
    select 1
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'order_id' = 'b1111111-1111-4111-8111-1111111111b1'
  ),
  'the pickup driver does not receive the other order tip'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'order_id' = 'a2222222-2222-4222-8222-2222222222a2'
      and t->>'status' = 'charged'
      and (t->>'charged_cents')::int = 900
      and t->>'note' like 'Tip from %'
  ),
  'a late tip counts on the charge day and notes the service date'
);

select is(
  coalesce((
    select (d->>'tips_charged_cents')::int
    from jsonb_array_elements(
      public.driver_earnings(
        ((now() - interval '8 days') at time zone 'America/Los_Angeles')::date,
        ((now() - interval '8 days') at time zone 'America/Los_Angeles')::date
      )->'days'
    ) d
    where d->>'service_date' = ((now() - interval '8 days') at time zone 'America/Los_Angeles')::date::text
  ), 0),
  0,
  'a late tip is not charged on the original service date'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'order_id' = 'd1111111-1111-4111-8111-1111111111d1'
      and t->>'status' = 'pending'
      and (t->>'pending_cents')::int = 500
  ),
  'an unsettled tip stays pending'
);

select is(
  (
    select (d->>'tips_charged_cents')::int
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d
    where d->>'service_date' = public.oc_today()::text
  ),
  400 + 900,
  'ratings.tip_cents is not added to the charged total'
);

select ok(
  exists (
    select 1
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d,
         jsonb_array_elements(d->'stops') s
    where s->>'kind' = 'retail_dropoff'
      and s->>'stop_status' = 'completed'
      and (d->>'stops_completed')::int >= 1
  ),
  'stops completed includes the store drop-off'
);

-- Failed is tip_status from 0009, not a column this test adds.
-- Clear the JWT too: auth.role() reads the claim, not the Postgres role,
-- and a leftover authenticated claim would freeze this update.
reset role;
do $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
update public.orders
set tip_status = 'failed', tip_cents = 0, pending_tip_cents = 600, tip_charged_at = null
where id = 'd1111111-1111-4111-8111-1111111111d1';

do $$
begin
  perform set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text,
    true
  );
end $$;
set local role authenticated;

select ok(
  exists (
    select 1
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'order_id' = 'd1111111-1111-4111-8111-1111111111d1'
      and t->>'status' = 'not_charged'
      and t->>'detail' = 'Tip didn''t go through'
  ),
  'a failed tip is shown as not charged'
);

select is(
  (
    select (d->>'tips_charged_cents')::int + (d->>'tips_pending_cents')::int
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d
    where d->>'service_date' = public.oc_today()::text
  ),
  400 + 900,
  'a failed tip is excluded from charged and pending totals'
);

do $$
begin
  perform set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'role', 'authenticated')::text,
    true
  );
end $$;

select is(
  coalesce((
    select sum((t->>'charged_cents')::int)
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'status' = 'charged'
  ), 0)::int,
  700,
  'driver B sees only the return they delivered'
);

select is(
  (
    select count(*)
    from jsonb_array_elements(public.driver_earnings(public.oc_today(), public.oc_today())->'days') d,
         jsonb_array_elements(d->'tips') t
    where t->>'order_id' = 'a1111111-1111-4111-8111-1111111111a1'
  )::int,
  0,
  'driver B cannot see driver A tips'
);

set local role anon;

select throws_ok(
  'select * from public.driver_charged_tips',
  '42501',
  'permission denied for view driver_charged_tips',
  'anon cannot read charged tips'
);

select throws_ok(
  'select public.driver_earnings(current_date, current_date)',
  '42501',
  'permission denied for function driver_earnings',
  'anon cannot call driver_earnings'
);

select * from finish();
rollback;
