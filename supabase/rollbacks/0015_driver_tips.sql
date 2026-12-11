-- Rolls back the driver-earnings objects created by 0015_driver_tips.sql.
--
-- Does not drop orders.tip_charged_at. Migration 0009 owns that column, and
-- record_succeeded_tip writes it when a tip PaymentIntent succeeds.
-- Does not replace protect_order_payment_fields. 0015 reinstalls 0009's full
-- freeze; putting the shorter 0012 body back would reopen the client write.

begin;

drop view if exists public.driver_charged_tips;
drop function if exists public.driver_earnings(date, date);
drop function if exists public.driver_attributed_tips(date, date);
drop function if exists public.earnings_week_start(date);
drop function if exists public.tip_attribution();

commit;
