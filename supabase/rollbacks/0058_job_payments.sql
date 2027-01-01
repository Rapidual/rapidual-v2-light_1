-- Rollback for 0058. It refuses while any customer's money is still held or has been
-- taken, because this table is the only record of it.
do $$
begin
  if exists (select 1 from public.job_charges where status in ('held', 'captured')) then
    raise exception 'job_charges still has money in it. Settle those first.';
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'settle-job-holds';
  end if;
end;
$$;
drop trigger if exists payments_refuse_on_demand on public.payments;
drop function if exists private.refuse_job_payment();
drop trigger if exists jobs_card_to_order on public.jobs;
drop function if exists private.job_card_to_order();
drop function if exists public.job_holds_tick();
drop function if exists public.claim_job_holds(uuid, integer);
drop function if exists public.job_difference_failed(uuid, text);
drop function if exists public.job_hold_released(uuid, text);
drop function if exists public.job_charge_captured(text, integer);
drop function if exists public.next_job_charge(uuid, integer, integer, numeric);
drop function if exists private.settle_job_order(uuid, uuid);
drop function if exists public.job_hold_placed(text, integer, text, timestamptz);
drop function if exists public.attach_job_charge(uuid, text);
drop function if exists public.start_job_hold(uuid);
drop function if exists private.server_only();
drop function if exists public.job_receipt(uuid);
drop table if exists public.job_charges;
