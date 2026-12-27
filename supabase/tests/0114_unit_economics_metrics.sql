-- pgTAP for migration 0114. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

select is(
  (select (value ->> 'enabled') from public.app_settings where key = 'unit_economics_engine'),
  'false',
  'the unit economics engine starts off'
);
select is(public.unit_economics_engine(), false, 'the flag function agrees');
select has_table('public', 'economics_cost_assumptions', 'cost assumptions exist');
select has_table('public', 'economics_daily_rollups', 'daily rollups exist');
select is(
  (select wash_cost_per_bag_cents from public.economics_cost_assumptions where effective_on = '2026-12-10'),
  null,
  'wash cost starts unset'
);
select is(
  (select stripe_fee_bps from public.economics_cost_assumptions where effective_on = '2026-12-10'),
  null,
  'Stripe fee rate starts unset'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.economics_cost_assumptions'::regclass),
  'cost assumptions have row level security'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.economics_daily_rollups'::regclass),
  'daily rollups have row level security'
);

select public.upsert_economics_daily_rollup(
  '2026-12-28', 2, 4500, 1800, 1200, 600, 0.5, 2, null, 'coming_soon', array['wash_cost_per_bag']
);
select public.upsert_economics_daily_rollup(
  '2026-12-28', 3, 5100, 2100, 1400, 700, 0.5, 2, null, 'coming_soon', array['wash_cost_per_bag']
);
select is(
  (select orders from public.economics_daily_rollups where service_date = '2026-12-28'),
  3,
  'upserting the same day replaces the earlier rollup'
);
select is(
  (select co2_grams_saved from public.economics_daily_rollups where service_date = '2026-12-28'),
  null,
  'coming_soon rollups store no CO2 grams'
);
select throws_ok(
  $$ select public.upsert_economics_daily_rollup('2026-12-29', 1, 700, 700, 100, 600, 0, 1, 3200, 'coming_soon', '{}') $$,
  '22023',
  null,
  'coming_soon cannot store fabricated CO2 grams'
);

select public.t_as(1);
set local role authenticated;
select is((select count(*)::int from public.economics_daily_rollups), 0, 'a customer cannot read daily rollups');
select is((select count(*)::int from public.economics_cost_assumptions), 0, 'a customer cannot read cost assumptions');
reset role;

select public.t_as(3);
set local role authenticated;
select is((select count(*)::int from public.economics_daily_rollups), 1, 'an admin can read daily rollups');
select throws_ok(
  $$ insert into public.economics_cost_assumptions (effective_on, wash_cost_per_bag_cents) values ('2026-12-28', 200) $$,
  '42501',
  null,
  'an admin JWT cannot write cost assumptions'
);
reset role;

\ir 0114_rollback_body.sqlinc
select hasnt_table('public', 'economics_daily_rollups', 'rolls back');
\ir 0114_apply_body.sqlinc
select has_table('public', 'economics_daily_rollups', 'and applies again');
select is(public.unit_economics_engine(), false, 'reapply leaves the switch off');

select * from finish();
rollback;
