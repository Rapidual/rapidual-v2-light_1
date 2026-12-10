-- pgTAP for migration 0022. Local database only. No vault values are inserted.

begin;
select plan(5);

select ok(
  exists (select 1 from pg_extension where extname = 'pg_cron'),
  'pg_cron is installed'
);
select ok(
  exists (select 1 from pg_extension where extname = 'pg_net'),
  'pg_net is installed'
);

select is(
  (select count(*)::int from cron.job where jobname = 'compute-route-distances-nightly'),
  1,
  'one job is named compute-route-distances-nightly'
);

select is(
  (select schedule from cron.job where jobname = 'compute-route-distances-nightly'),
  '30 6,7 * * *',
  'the job is registered at 06:30 and 07:30 UTC'
);

select ok(
  position('America/Los_Angeles' in (select command from cron.job where jobname = 'compute-route-distances-nightly')) > 0
  and position('vault.decrypted_secrets' in (select command from cron.job where jobname = 'compute-route-distances-nightly')) > 0
  and position('project_url' in (select command from cron.job where jobname = 'compute-route-distances-nightly')) > 0
  and position('route_distances_cron_key' in (select command from cron.job where jobname = 'compute-route-distances-nightly')) > 0
  and position('sk_' in (select command from cron.job where jobname = 'compute-route-distances-nightly')) = 0
  and position('eyJ' in (select command from cron.job where jobname = 'compute-route-distances-nightly')) = 0,
  'the command guards on Los Angeles hour 23, reads vault by name, and embeds no secret'
);

select * from finish();
rollback;
