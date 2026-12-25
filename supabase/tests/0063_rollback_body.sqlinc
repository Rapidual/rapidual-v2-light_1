-- Undo 0063. It stops if anyone was ever sent money, because this is the record of it.
do $$
begin
  if exists (select 1 from private.driver_payouts) then
    raise exception 'driver_payouts has payouts in it. Export and empty it first.';
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'driver-payouts';
  end if;
end $$;

drop trigger if exists profiles_post_earnings on public.profiles;
drop function if exists public.driver_payouts_tick();
drop function if exists public.owed_to_drivers_cents();
drop function if exists public.finish_driver_payout(uuid, integer, text, text);
drop function if exists public.claim_driver_payouts(boolean);
drop function if exists public.payout_accounts_due();
drop function if exists public.save_payout_account(uuid, boolean, text, boolean, boolean);
drop function if exists public.payout_account(uuid);
drop function if exists public.my_trip_pay(date, date);
drop function if exists public.my_pay();
drop function if exists private.post_before_leaving();
drop function if exists private.post_earnings(uuid);
drop function if exists private.pay_week_start(timestamptz);
drop table if exists private.driver_ledger;
drop table if exists private.driver_payouts;
drop table if exists private.driver_payout_accounts;
drop function if exists private.keep_ledger();
drop function if exists private.payouts_mode();
delete from public.app_settings where key = 'driver_payouts';
