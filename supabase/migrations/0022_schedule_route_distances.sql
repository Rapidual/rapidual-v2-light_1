-- Nightly schedule for compute-route-distances.
--
-- pg_cron on hosted Supabase runs in GMT. cron.timezone is a server setting
-- that requires a restart, and Supabase does not let a migration change it.
-- Changing it would also move every other job. There is no per-job timezone.
--
-- 23:30 America/Los_Angeles is 07:30 UTC while Pacific Standard Time is in
-- effect (UTC-8) and 06:30 UTC while Pacific Daylight Time is in effect
-- (UTC-7). One job is registered at both minutes: '30 6,7 * * *'. The command
-- posts only when the Los Angeles clock hour is 23, so one of the two ticks
-- does the work and the other returns without calling the function. The edge
-- function upserts on (driver_id, service_date), so a second call in the same
-- evening would still be safe.
--
-- The project URL and the bearer key are read from Supabase Vault at run time.
-- This file does not contain either value. Create them once, with your own
-- project URL and the service-role JWT (the function checks that JWT):
--
--   select vault.create_secret('https://YOUR_PROJECT.supabase.co', 'project_url');
--   select vault.create_secret('YOUR_SERVICE_ROLE_KEY', 'route_distances_cron_key');
--
-- If either secret is missing, the job returns without posting.
--
-- Rollback:
--   select cron.unschedule('compute-route-distances-nightly');

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if exists (
    select 1 from cron.job where jobname = 'compute-route-distances-nightly'
  ) then
    perform cron.unschedule('compute-route-distances-nightly');
  end if;
end $$;

select cron.schedule(
  'compute-route-distances-nightly',
  '30 6,7 * * *',
  $cmd$
  do $job$
  declare
    v_url text;
    v_key text;
  begin
    -- One of 06:30 UTC and 07:30 UTC is 23:30 in Los Angeles. The other is not.
    if extract(hour from (now() at time zone 'America/Los_Angeles')) <> 23 then
      return;
    end if;

    select decrypted_secret into v_url
    from vault.decrypted_secrets
    where name = 'project_url'
    limit 1;

    select decrypted_secret into v_key
    from vault.decrypted_secrets
    where name = 'route_distances_cron_key'
    limit 1;

    if v_url is null or v_key is null then
      return;
    end if;

    perform net.http_post(
      url := v_url || '/functions/v1/compute-route-distances',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_key,
        'apikey', v_key
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 5000
    );
  end
  $job$;
  $cmd$
);
