-- Undoes 0102. Stored digests are deleted. Orders, searches, and reports stay.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'founder-ops-digest';
  end if;
end;
$$;
drop function if exists public.founder_ops_digest_tick();
drop function if exists public.founder_ops_digest(date);
drop function if exists public.generate_founder_ops_digest(date);
drop function if exists public.founder_ops_daily(integer);
drop function if exists public.founder_ops_kpis(date);
drop function if exists public.founder_ops_enabled();
drop function if exists private.write_founder_ops_digest(date);
drop function if exists private.founder_ops_kpis(date);
drop function if exists private.founder_ops_bounds(date);
drop function if exists private.need_founder_ops();
drop function if exists private.founder_ops_auto();
drop table if exists private.founder_ops_digests;
delete from public.app_settings where key = 'founder_ops';
