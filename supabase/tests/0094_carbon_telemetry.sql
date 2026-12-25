-- pgTAP for migration 0094. Local database only.
-- Placeholder WashHQ numbers must never appear on a customer read.

begin;
select plan(23);

select is(
  (select (value ->> 'enabled') from public.app_settings where key = 'routing_carbon_telemetry'),
  'false',
  'carbon telemetry stays off'
);
select is(public.carbon_telemetry_enabled(), false, 'the flag function agrees');
select is(public.carbon_customer_ready(), false, 'customer carbon stays unpublished while WashHQ is a placeholder');
select has_table('public', 'carbon_route_days', 'route-day telemetry exists');
select has_table('public', 'carbon_order_telemetry', 'per-order telemetry exists');
select has_table('public', 'carbon_customer_rollups', 'customer rollup exists');
select has_function('public', 'carbon_home', 'Home read exists');
select has_function('public', 'carbon_for_user', array['uuid'], 'per-customer read exists');
select has_function('public', 'carbon_for_order', array['uuid'], 'per-order read exists');
select has_function('public', 'carbon_network', array['date', 'date'], 'platform read exists');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.carbon_order_telemetry'::regclass),
  'row level security is on'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'c9400000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'carbon-a@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Carbon A"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'c9400000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'carbon-b@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Carbon B"}', now(), now(), '', '', '', '', false, false);

insert into public.orders (id, user_id, stage, bag_count, scheduled_for)
values ('c9411111-1111-4111-8111-111111111111', 'c9400000-0000-4000-8000-000000000001', 'scheduled', 2, '2026-12-29T18:00:00Z');

insert into public.carbon_order_telemetry (
  order_key, order_kind, order_id, customer_id, driver_key, service_date,
  depot_placeholder, matrix_source, formula, allocation, stop_ids,
  solo_m, attributed_m, saved_m, solo_miles, attributed_miles, miles_saved, co2_kg
) values (
  'laundry:c9411111-1111-4111-8111-111111111111',
  'laundry',
  'c9411111-1111-4111-8111-111111111111',
  'c9400000-0000-4000-8000-000000000001',
  'drv',
  '2026-12-29',
  true,
  'fallback',
  'solo_minus_corouted_share.v1',
  'solo_share',
  array['stop-a'],
  8000, 3000, 5000, 4.97, 1.86, 3.11, 1.24
);

select public.refresh_carbon_rollups();

select is(
  jsonb_typeof(public.carbon_for_user('c9400000-0000-4000-8000-000000000001')->'miles_saved'),
  'null',
  'placeholder telemetry does not leak miles to the customer'
);
select is(
  public.carbon_for_user('c9400000-0000-4000-8000-000000000001')->>'customer_metrics',
  'coming_soon',
  'customer metrics stay coming soon while WashHQ is a placeholder'
);
select is(
  (select count(*)::int from public.carbon_customer_rollups),
  0,
  'placeholder rows are left out of the customer rollup'
);

update public.app_settings
set value = jsonb_build_object('enabled', true)
where key = 'routing_carbon_telemetry';

select is(
  jsonb_typeof(public.carbon_for_user('c9400000-0000-4000-8000-000000000001')->'miles_saved'),
  'null',
  'turning the switch on still hides placeholder miles'
);

update public.depots
set is_placeholder = false
where id = 'washhq';

update public.carbon_order_telemetry
set depot_placeholder = false
where order_id = 'c9411111-1111-4111-8111-111111111111';

select public.refresh_carbon_rollups();

select is(
  (public.carbon_for_user('c9400000-0000-4000-8000-000000000001')->>'miles_saved')::numeric,
  3.11,
  'confirmed WashHQ and the switch on publish the stored 5000 m as 3.11 mi'
);
select is(
  (public.carbon_for_order('c9411111-1111-4111-8111-111111111111')->>'miles_saved')::numeric,
  3.11,
  'the order read publishes the same stored miles'
);
select is(
  (public.carbon_network()->>'miles_saved')::numeric,
  3.11,
  'the platform read publishes the same stored miles'
);
select is(
  (public.carbon_for_user('c9400000-0000-4000-8000-000000000001')->>'co2_kg')::numeric,
  1.24,
  'CO2 is miles times 0.4 kg'
);

update public.app_settings
set value = jsonb_build_object('enabled', false)
where key = 'routing_carbon_telemetry';
update public.depots
set is_placeholder = true
where id = 'washhq';

select is(
  jsonb_typeof(public.carbon_network()->'miles_saved'),
  'null',
  'turning the gate back on hides the published miles again'
);

\ir 0094_rollback_body.sqlinc
select hasnt_table('public', 'carbon_order_telemetry', 'rolls back');
\ir 0094_apply_body.sqlinc
select has_table('public', 'carbon_order_telemetry', 'and applies again');
select is(public.carbon_telemetry_enabled(), false, 'reapply leaves the switch off');

select * from finish();
rollback;
