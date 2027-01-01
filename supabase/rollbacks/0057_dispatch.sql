-- Rollback for 0057. Offers and the dispatch log are deleted. Jobs stay.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('dispatch-tick', 'trim-cron-log');
  end if;
end;
$$;
drop trigger if exists jobs_withdraw_offers on public.jobs;
drop function if exists private.withdraw_offers();
drop function if exists public.job_driver_position(uuid);
drop function if exists public.my_offer();
drop function if exists public.arrive_at_job(uuid, text);
drop function if exists public.drop_job(uuid, text);
drop function if exists public.decline_offer(uuid);
drop function if exists private.assign_return(uuid, uuid);
drop function if exists public.accept_offer(uuid);
drop function if exists private.release_driver(uuid, text, uuid, text);
drop function if exists private.remove_order(uuid);
drop function if exists public.dispatch_tick();
drop function if exists private.expire_offers();
drop function if exists private.tell_driver_offer(uuid);
drop function if exists private.offer_next(uuid, text);
drop function if exists private.trip_pay(double precision, double precision, boolean);
drop function if exists private.rank_drivers(uuid, text);
drop function if exists private.offers_allowed(uuid);
drop function if exists private.drive_minutes(double precision);
drop function if exists private.drive_miles(double precision, double precision, double precision, double precision);
alter table public.jobs drop column if exists return_search_at;
drop table if exists private.dispatch_log;
drop table if exists public.job_offers;
