-- Nightly schedule for compute-route-distances.
--
-- pg_cron on hosted Supabase runs in GMT. cron.timezone is a server setting
-- that requires a restart, and Supabase does not let a migration change it.
-- Changing it would also move every other job. There is no per-job timezone.
--
-- 23:30 America/Los_Angeles is 07:30 UTC while Pacific Standard Time is in
-- effect (UTC-8) and 06:30 UTC while Pacific Daylight Time is in effect
-- (UTC-7). One job is registered at both minutes: '30 6,7 * * *'.
-- public.route_distances_cron_tick posts only when the Los Angeles clock hour
-- is 23. The other tick returns 'skipped' and writes nothing. The edge
-- function upserts on (driver_id, service_date).
--
-- The project URL and the bearer key are read from Supabase Vault at run time.
-- This file does not contain either value. Create them once:
--
--   select vault.create_secret('https://YOUR_PROJECT.supabase.co', 'project_url');
--   select vault.create_secret('YOUR_SERVICE_ROLE_KEY', 'route_distances_cron_key');
--
-- A missing secret or an unconfigured WashHQ depot inserts a failed row in
-- route_distance_job_runs and raises a warning
-- (compute-route-distances-nightly failed: <reason>). That warning is the
-- log line an observer can alert on. There is no separate paid monitor.
--
-- The HTTP timeout is c_http_timeout_ms in route_distances_cron_tick (60s).
--
-- Rollback:
--   select cron.unschedule('compute-route-distances-nightly');

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table public.route_distance_job_runs (
  id      bigint generated always as identity primary key,
  ran_at  timestamptz not null default now(),
  status  text not null check (status in ('posted', 'failed')),
  reason  text
);

comment on table public.route_distance_job_runs is
  'One row each time the nightly distance job posts or fails before posting. skipped ticks outside the Los Angeles 23:00 hour are not stored.';

alter table public.route_distance_job_runs enable row level security;
revoke all on table public.route_distance_job_runs from public, anon, authenticated;
grant select, insert, update, delete on table public.route_distance_job_runs to service_role;

create policy "admin reads distance job runs" on public.route_distance_job_runs
  for select to authenticated
  using (public.is_admin());

create or replace function public.route_distances_cron_tick(p_now timestamptz default now())
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Mapbox driving for a driver-day is slower than pg_net's 5s default.
  c_http_timeout_ms constant integer := 60000;
  v_url text;
  v_key text;
  v_depot_ok boolean;
begin
  if extract(hour from (p_now at time zone 'America/Los_Angeles')) <> 23 then
    return 'skipped';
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
    insert into public.route_distance_job_runs (status, reason)
    values ('failed', 'vault_secret_missing');
    raise warning 'compute-route-distances-nightly failed: vault_secret_missing';
    return 'failed';
  end if;

  select exists (
    select 1 from public.depots
    where id = 'washhq' and lat is not null and lng is not null
  ) into v_depot_ok;

  if not v_depot_ok then
    insert into public.route_distance_job_runs (status, reason)
    values ('failed', 'depot_not_configured');
    raise warning 'compute-route-distances-nightly failed: depot_not_configured';
    return 'failed';
  end if;

  perform net.http_post(
    url := v_url || '/functions/v1/compute-route-distances',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key,
      'apikey', v_key
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := c_http_timeout_ms
  );

  insert into public.route_distance_job_runs (status, reason)
  values ('posted', null);
  return 'posted';
end;
$$;

revoke all on function public.route_distances_cron_tick(timestamptz) from public, anon, authenticated;
grant execute on function public.route_distances_cron_tick(timestamptz) to service_role;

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
  $$select public.route_distances_cron_tick();$$
);
