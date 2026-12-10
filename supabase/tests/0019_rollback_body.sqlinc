-- Rolls 0019 back to the 0016/0017 laundry ledger.
-- private.backend_errors and record_backend_error stay. 0013 owns both.
-- Forward fix: re-apply 0019_laundry_charge_followups.sql and redeploy
-- stripe-retry-laundry and stripe-record-bag-count.

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.unschedule('sweep-stuck-laundry-charges');
    exception when others then
      null;
    end;
  end if;
end $$;

drop function if exists public.wake_laundry_payment_sweep();
drop function if exists public.claim_stuck_laundry_payments(timestamptz);
drop function if exists public.mark_laundry_authentication_required(uuid, text);

alter table public.payments drop column if exists sweep_leased_until;

update public.orders
  set payment_status = 'payment_needed'
  where payment_status = 'authentication_required';

alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders add constraint orders_payment_status_check
  check (payment_status in (
    'unpaid', 'method_saved', 'charging', 'charged', 'failed', 'payment_needed'
  ));
