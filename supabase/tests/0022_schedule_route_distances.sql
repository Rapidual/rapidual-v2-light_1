-- pgTAP for migration 0022. Calls the scheduled function with a stubbed clock.
-- Vault values below are fixtures, not a project URL or a service-role key.

begin;
select plan(10);

select ok(
  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'route_distances_cron_tick'
  ),
  'route_distances_cron_tick exists'
);

select is(
  (select schedule from cron.job where jobname = 'compute-route-distances-nightly'),
  '30 6,7 * * *',
  'the nightly job is registered at 06:30 and 07:30 UTC'
);

select is(
  public.route_distances_cron_tick('2026-07-04 07:30:00+00'),
  'skipped',
  '07:30 UTC in July is 00:30 Los Angeles, so the tick does nothing'
);

select is(
  (select count(*)::int from public.route_distance_job_runs),
  0,
  'a skipped tick does not record a run'
);

select is(
  public.route_distances_cron_tick('2026-07-04 06:30:00+00'),
  'failed',
  '23:30 Los Angeles with no vault secrets fails'
);

select is(
  (select reason from public.route_distance_job_runs order by id desc limit 1),
  'vault_secret_missing',
  'a missing vault secret is recorded'
);

-- Fixture names only. Not a live project and not a credential.
do $$
begin
  perform vault.create_secret('https://example.test', 'project_url');
  perform vault.create_secret('fixture-cron-key', 'route_distances_cron_key');
end $$;

select is(
  public.route_distances_cron_tick('2026-01-15 07:30:00+00'),
  'failed',
  '23:30 Los Angeles in January with a null depot fails'
);

select is(
  (select reason from public.route_distance_job_runs order by id desc limit 1),
  'depot_not_configured',
  'an unconfigured depot is recorded'
);

-- SYNTHETIC TEST DATA. Not a WashHQ address.
update public.depots set lat = 11.11, lng = 22.22 where id = 'washhq';

select is(
  public.route_distances_cron_tick('2026-07-04 06:30:00+00'),
  'posted',
  '23:30 Los Angeles with secrets and a depot posts the function'
);

select is(
  (select status from public.route_distance_job_runs order by id desc limit 1),
  'posted',
  'a posted tick is recorded'
);

select * from finish();
rollback;
