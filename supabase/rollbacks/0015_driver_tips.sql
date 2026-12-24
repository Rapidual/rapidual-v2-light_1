-- Rolls back the driver-earnings objects created by 0015_driver_tips.sql.
--
-- This file has its own BEGIN/COMMIT. Run it without psql -1 and without
-- --single-transaction. A second transaction around the file commits at the
-- inner COMMIT and leaves the rest outside that transaction:
--   psql -v ON_ERROR_STOP=1 -v force_data_loss=off -f supabase/rollbacks/0015_driver_tips.sql
-- Or: python3 scripts/rollback-migration.py 0015
--
-- Data impact: drops the earnings view and four functions. It does not drop
-- orders.tip_charged_at (0009 owns that column) and it does not replace
-- protect_order_payment_fields (0015 reinstalls 0009's body). No table and no
-- column is dropped, so this rollback does not destroy rows. Values 0015
-- backfilled into tip_charged_at stay. --force-data-loss changes nothing here.

select set_config('rapidual.force_data_loss', :'force_data_loss', false);

begin;

comment on column public.orders.tip_cents is null;
comment on column public.orders.tip_charged_at is null;
comment on function public.protect_order_payment_fields() is null;

drop view if exists public.driver_charged_tips;
drop function if exists public.driver_earnings(date, date);
drop function if exists public.driver_attributed_tips(date, date);
drop function if exists public.earnings_week_start(date);
drop function if exists public.tip_attribution();

commit;
