-- Rolls back 0106. Existing orders, payments, and holds stay.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'reconcile-stale-holds';
  end if;
end;
$$;

drop trigger if exists payments_payment_guard_card on public.payments;
drop trigger if exists retail_orders_payment_guard_duplicate on public.retail_orders;
drop trigger if exists shop_orders_payment_guard_duplicate on public.shop_orders;
drop trigger if exists jobs_payment_guard_duplicate on public.jobs;
drop trigger if exists orders_payment_guard_promo on public.orders;
drop function if exists public.stale_holds_tick();
drop function if exists public.finish_stale_hold(text, text);
drop function if exists public.claim_stale_holds(integer);
drop function if exists private.stale_hold_due(text, timestamptz, text, timestamptz);
drop function if exists private.guard_laundry_card_failure();
drop function if exists private.guard_duplicate_order();
drop function if exists private.guard_order_promo();
drop function if exists public.record_card_failure(uuid, text);
drop function if exists public.card_failures_blocked(uuid);
drop function if exists public.note_promo_attempt(text);
drop function if exists public.check_payment_guard(uuid, text, text);
drop function if exists private.payment_guard_check(uuid, text, text);
drop table if exists private.stale_hold_claims;
drop table if exists private.payment_guard_attempts;
drop function if exists public.payment_guard();
drop function if exists private.payment_guard_setting(text, integer);
delete from public.app_settings where key = 'payment_guard';
