-- pgTAP for migration 0138. Local database only.

begin;
select no_plan();

select is(
  (select (value ->> 'enabled') from public.app_settings where key = 'founder_ops'),
  'false',
  'founder ops stays off'
);
select is(public.retailer_ops(), false, 'retailer ops stays off');

select is(
  (select confdeltype from pg_constraint where conname = 'driver_prop22_periods_driver_id_fkey'),
  'n',
  'a Prop 22 period unlinks the driver instead of blocking the delete'
);
select ok(
  (select attnotnull from pg_attribute where attrelid = 'public.driver_prop22_periods'::regclass and attname = 'driver_id') = false,
  'driver_id may be empty after the account is gone'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'a1200000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'del-a@rapidual.test', 'x', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Ada Delete"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a1200000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'del-b@rapidual.test', 'x', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Bea Stay"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a1200000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'del-d@rapidual.test', 'x', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Dee Driver"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true, is_washhq = true where id = 'a1200000-0000-4000-8000-000000000003';
update public.profiles set full_name = 'Ada Delete', phone = '949-555-0120' where id = 'a1200000-0000-4000-8000-000000000001';

insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('c1200000-0000-4000-8000-000000000001', 'a1200000-0000-4000-8000-000000000001', 'Home', '1 Gone St', 'Newport Beach', 'CA', '92660', 33.61, -117.91);

insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for)
select
  'b1200000-0000-4000-8000-000000000001',
  'a1200000-0000-4000-8000-000000000001',
  'c1200000-0000-4000-8000-000000000001',
  'scheduled',
  1,
  (min(d::date) + time '10:00') at time zone 'America/Los_Angeles'
from generate_series(
  (now() at time zone 'America/Los_Angeles')::date + 1,
  (now() at time zone 'America/Los_Angeles')::date + 14,
  interval '1 day'
) d
where extract(dow from d) = (
  select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660'
)
and public.closed_date_name(d::date) is null;

set local session_replication_role = replica;
update public.orders
set stage = 'delivered', paid = true, payment_status = 'charged', amount_cents = 1300
where id = 'b1200000-0000-4000-8000-000000000001';
set local session_replication_role = origin;

insert into public.customer_claims (
  order_id, user_id, type, amount_cents, details, photo_paths, delivered_at, eligible_until, status, created_at
) values (
  'b1200000-0000-4000-8000-000000000001',
  'a1200000-0000-4000-8000-000000000001',
  'lost_damaged',
  2500,
  'The shirt came back torn.',
  array['a1200000-0000-4000-8000-000000000001/b1200000-0000-4000-8000-000000000001/claim-1.jpg'],
  now() - interval '2 hours',
  now() + interval '46 hours',
  'founder_review',
  now()
);

insert into public.post_delivery_reviews (order_id, user_id, stars, tip_cents, issue_report, route)
values ('b1200000-0000-4000-8000-000000000001', 'a1200000-0000-4000-8000-000000000001', 2, 0, 'Late and damp.', 'support');

insert into public.referral_codes (user_id, code) values
  ('a1200000-0000-4000-8000-000000000001', 'DEF234'),
  ('a1200000-0000-4000-8000-000000000002', 'STY234');
insert into public.referral_redemptions (referee_id, referrer_id, code, status)
values ('a1200000-0000-4000-8000-000000000001', 'a1200000-0000-4000-8000-000000000002', 'STY234', 'pending');
insert into public.customer_credits_ledger (user_id, cents, reason, idempotency_key)
values
  ('a1200000-0000-4000-8000-000000000001', 1000, 'referral_get', 'del-get-1'),
  ('a1200000-0000-4000-8000-000000000002', 1000, 'referral_give', 'stay-give-1');

insert into public.notification_preferences (user_id, sms_enabled) values
  ('a1200000-0000-4000-8000-000000000001', true);
insert into public.notification_device_tokens (user_id, token, platform)
values ('a1200000-0000-4000-8000-000000000001', 'device-token-ada', 'ios');

insert into public.driver_compliance_docs (driver_id, doc_type, status, storage_path)
values ('a1200000-0000-4000-8000-000000000003', 'drivers_license', 'verified', 'driver/license.jpg');
insert into public.driver_background_checks (driver_id, status)
values ('a1200000-0000-4000-8000-000000000003', 'clear');
insert into public.driver_prop22_periods (
  driver_id, period_start, period_end, engaged_minutes, engaged_miles,
  base_earnings_cents, tips_cents, floor_cents, top_up_cents
) values (
  'a1200000-0000-4000-8000-000000000003',
  date '2026-12-01',
  date '2026-12-14',
  120,
  40.5,
  8000,
  500,
  9000,
  1000
);

create function pg_temp.as_server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end $$;
select pg_temp.as_server();

select lives_ok(
  $$select public.anonymize_deleted_account('a1200000-0000-4000-8000-000000000001')$$,
  'deletion clears the later personal rows'
);
select is((select count(*)::int from public.customer_claims where user_id = 'a1200000-0000-4000-8000-000000000001'), 0, 'the claim and its photo paths are gone');
select is((select count(*)::int from public.post_delivery_reviews where user_id = 'a1200000-0000-4000-8000-000000000001'), 0, 'the review text is gone');
select is((select count(*)::int from public.referral_codes where user_id = 'a1200000-0000-4000-8000-000000000001'), 0, 'the share code is gone');
select is((select count(*)::int from public.referral_redemptions where referee_id = 'a1200000-0000-4000-8000-000000000001'), 0, 'the redemption is gone');
select is((select count(*)::int from public.customer_credits_ledger where user_id = 'a1200000-0000-4000-8000-000000000001'), 0, 'that person''s credit rows are gone');
select is((select count(*)::int from public.customer_credits_ledger where user_id = 'a1200000-0000-4000-8000-000000000002'), 1, 'the other person''s credit row stays');
select is((select count(*)::int from public.notification_device_tokens where user_id = 'a1200000-0000-4000-8000-000000000001'), 0, 'the device token is gone');
select is((select full_name from public.profiles where id = 'a1200000-0000-4000-8000-000000000001'), null, 'the profile name is gone');
select is((select referral_codes.code from public.referral_codes where user_id = 'a1200000-0000-4000-8000-000000000002'), 'STY234', 'the other share code stays');

select throws_ok(
  $$ delete from public.customer_credits_ledger where idempotency_key = 'stay-give-1' $$,
  '42501',
  'The credit ledger is append-only',
  'a credit row that is not being deleted with its account stays put'
);

select lives_ok(
  $$select public.anonymize_deleted_account('a1200000-0000-4000-8000-000000000003')$$,
  'a driver with a Prop 22 period can be anonymized'
);
select is((select driver_id from public.driver_prop22_periods where period_start = date '2026-12-01'), null, 'the period no longer names the driver');
select is((select top_up_cents from public.driver_prop22_periods where period_start = date '2026-12-01'), 1000, 'the Prop 22 top-up stays');
select is((select count(*)::int from public.driver_compliance_docs where driver_id = 'a1200000-0000-4000-8000-000000000003'), 0, 'the license row is gone');
select is((select count(*)::int from public.driver_background_checks where driver_id = 'a1200000-0000-4000-8000-000000000003'), 0, 'the background-check row is gone');

select lives_ok(
  $$delete from auth.users where id = 'a1200000-0000-4000-8000-000000000003'$$,
  'the auth user deletes after the Prop 22 row is unlinked'
);
select is((select count(*)::int from public.driver_prop22_periods where period_start = date '2026-12-01' and top_up_cents = 1000), 1, 'the compliance period is still there');

select lives_ok(
  $$delete from auth.users where id = 'a1200000-0000-4000-8000-000000000001'$$,
  'the customer auth user deletes after anonymize'
);

select * from finish();
rollback;
