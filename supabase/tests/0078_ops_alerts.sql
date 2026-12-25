-- pgTAP for migration 0078. Local database only.

begin;
select plan(16);

select is(
  (select (value ->> 'enabled') from public.app_settings where key = 'ops_alerts'),
  'false',
  'ops alerts stay off'
);
select is(public.ops_alerts_enabled(), false, 'the flag function agrees');
select is(
  (select (value ->> 'auto_scan') from public.app_settings where key = 'ops_alerts'),
  'false',
  'automatic scanning stays off'
);
select has_table('public', 'ops_alerts', 'ops_alerts exists');
select has_function('public', 'refresh_ops_alerts', array['timestamptz'], 'refresh exists');
select has_function('public', 'admin_reports', array['boolean', 'integer'], 'structured reports exist');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', mail, 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', json_build_object('full_name', name)::jsonb, now(), now(), '', '', '', '', false, false
from (values
  ('a8000000-0000-4000-8000-000000000001', 'casey-ops@rapidual.test', 'Casey'),
  ('a8000000-0000-4000-8000-000000000002', 'driver-ops@rapidual.test', 'Ada Driver'),
  ('a8000000-0000-4000-8000-000000000003', 'admin-ops@rapidual.test', 'Ada Admin')
) p(id, mail, name);
update public.profiles set is_admin = true where id = 'a8000000-0000-4000-8000-000000000003';
update public.profiles set is_driver = true, full_name = 'Ada Driver' where id = 'a8000000-0000-4000-8000-000000000002';

-- Booking provisions a laundry_pickup for the order. This fixture inserts its
-- own open pickup, so the order must not already have one.
alter table public.orders disable trigger orders_provision_custody;
insert into public.orders (id, user_id, stage, bag_count, scheduled_for)
values (
  'b8000001-0000-4000-8000-000000000001',
  'a8000000-0000-4000-8000-000000000001',
  'scheduled',
  2,
  '2026-12-28T16:30:00Z'
);
alter table public.orders enable trigger orders_provision_custody;

alter table public.stops disable trigger user;
insert into public.stops (
  id, service_date, seq, kind, status, assigned_driver_id, order_id, customer_name, address_line, lat, lng
) values (
  'c8000001-0000-4000-8000-000000000001',
  '2026-12-28',
  1,
  'laundry_pickup',
  'pending',
  'a8000000-0000-4000-8000-000000000002',
  'b8000001-0000-4000-8000-000000000001',
  'Casey',
  '1 Test St',
  33.68,
  -117.83
);
alter table public.stops enable trigger user;

alter table public.orders disable trigger user;
update public.orders
set payment_status = 'payment_needed', tip_status = 'failed', amount_cents = 1400, counted_at = '2026-12-28T20:00:00Z', paid = false
where id = 'b8000001-0000-4000-8000-000000000001';
alter table public.orders enable trigger user;

insert into public.payments (id, order_id, status, amount_cents, bag_count)
values ('d8000001-0000-4000-8000-000000000001', 'b8000001-0000-4000-8000-000000000001', 'failed', 1400, 2);

insert into private.order_refunds (id, order_id, from_bags, to_bags, amount_cents, stripe_payment_intent_id, status)
values ('e8000001-0000-4000-8000-000000000001', 'b8000001-0000-4000-8000-000000000001', 3, 2, 200, 'pi_test_ops_alert', 'failed');

select public.refresh_ops_alerts('2026-12-28T19:20:00Z');

select ok(
  exists (
    select 1 from public.ops_alerts
    where kind = 'late_stop'
      and status = 'open'
      and stop_id = 'c8000001-0000-4000-8000-000000000001'
  ),
  'a pickup still open after its window is a late stop'
);
select ok(
  exists (
    select 1 from public.ops_alerts
    where kind = 'stuck_driver'
      and status = 'open'
      and driver_id = 'a8000000-0000-4000-8000-000000000002'
  ),
  'a driver with an open stop and no location is stuck'
);
select ok(
  (
    select count(*) from public.ops_alerts
    where kind = 'failed_payment'
      and status = 'open'
      and order_id = 'b8000001-0000-4000-8000-000000000001'
  ) >= 2,
  'failed laundry and tip payments are written'
);
select ok(
  exists (
    select 1 from public.ops_alerts
    where kind = 'refund_mismatch'
      and status = 'open'
      and fingerprint = 'refund_mismatch:laundry:e8000001-0000-4000-8000-000000000001'
  ),
  'a failed laundry refund is a mismatch'
);

select set_config('request.jwt.claim.sub', 'a8000000-0000-4000-8000-000000000003', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', json_build_object('sub', 'a8000000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true);
set local role authenticated;
select ok(
  exists (select 1 from public.problem_reports() where details like 'Late stop:%'),
  'problem_reports returns the late stop'
);
select ok(
  exists (select 1 from public.admin_reports() where source = 'ops' and kind = 'stuck_driver'),
  'admin_reports returns the stuck driver'
);
reset role;

select is(public.routing_insertion_enabled(), false, 'insertion ranking stays off');

\ir 0078_rollback_body.sqlinc
select hasnt_table('public', 'ops_alerts', 'rolls back');
\ir 0078_apply_body.sqlinc
select has_table('public', 'ops_alerts', 'and applies again');
select is(public.ops_alerts_enabled(), false, 'ops alerts stay off after a second apply');

select * from finish();
rollback;
