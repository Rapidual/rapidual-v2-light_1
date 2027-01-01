-- Rollback for 0009_tip_claim_and_standard_return.sql.
-- Run by hand. Do not put this file in supabase/migrations.
--
-- Restore the previous payment_status check (without payment_needed) before
-- dropping the columns that migration added. orders.rush stays.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'laundry-charge-retries';
  end if;
exception
  when undefined_table or undefined_function then
    null;
end $$;

drop function if exists public.finish_laundry_payment(uuid, text);
drop function if exists public.attach_laundry_payment_intent(uuid, text);
drop function if exists public.claim_laundry_payment(uuid, integer, integer);
drop table if exists public.payments;
drop function if exists public.run_laundry_charge_retries();
drop function if exists public.claim_due_laundry_retry(timestamptz);
drop function if exists public.release_laundry_charge(uuid, uuid);
drop function if exists public.commit_laundry_charge_intent(uuid, uuid, text);
drop function if exists public.prepare_laundry_charge(uuid);
drop table if exists private.laundry_retry;

drop trigger if exists orders_reject_unpaid_booking on public.orders;
drop function if exists public.reject_booking_when_unpaid();
drop function if exists public.due_laundry_charge_retries(timestamptz);
drop function if exists public.booking_blocked_for(uuid);
drop function if exists public.laundry_payment_config();
drop table if exists public.app_settings;

alter table public.notifications drop column if exists url;

alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders
  add constraint orders_payment_status_check
  check (payment_status in ('unpaid', 'method_saved', 'charging', 'charged', 'failed'));

alter table public.orders drop column if exists tip_charged_at;
alter table public.orders drop constraint if exists orders_tip_status_check;
alter table public.orders drop column if exists tip_status;
alter table public.orders drop column if exists laundry_charge_locked_at;
alter table public.orders drop column if exists laundry_charge_token;
alter table public.orders drop column if exists charge_last_attempt_at;
alter table public.orders drop column if exists charge_retry_count;
alter table public.orders drop column if exists payment_failed_at;

-- Recreate protect_order_payment_fields from 0004_charge_after_count.sql
-- after the columns above are gone, or the trigger body will still mention them.
-- Then recreate public.create_laundry_custody from 0005_dispatch_bags.sql so the
-- return date again follows orders.rush. Do not drop orders.rush.

drop function if exists public.record_succeeded_tip(uuid, uuid, text, integer);
drop function if exists public.attach_tip_intent(uuid, uuid, text, integer);
drop function if exists public.reserve_order_tip(uuid, uuid, integer);
