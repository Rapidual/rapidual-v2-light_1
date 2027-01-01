-- Rollback for 0066. It refuses once a store has earned or been paid anything,
-- because these tables are the only record of it.
do $$
begin
  if exists (select 1 from private.partner_ledger) or exists (select 1 from private.partner_payouts) or exists (select 1 from private.shop_refund_items) then
    raise exception 'Stores have earnings on record. Pay and export those first.';
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'partner-payouts';
  end if;
end;
$$;
drop function if exists public.partner_payouts_tick();
drop function if exists public.finish_partner_payout(uuid, integer, text, text);
drop function if exists public.claim_partner_payouts(boolean);
drop function if exists public.partner_accounts_due();
drop function if exists private.partner_due(boolean);
drop function if exists public.save_partner_payout_account(uuid, boolean, text, boolean, boolean);
drop function if exists public.partner_payout_account(uuid);
drop function if exists public.my_sales();
drop function if exists private.my_partner_id();
drop function if exists private.post_sales(uuid);
drop table if exists private.partner_ledger;
drop function if exists private.keep_partner_ledger();
drop table if exists private.partner_payouts;
drop table if exists private.partner_payout_accounts;
drop function if exists private.partner_payouts_mode();
drop function if exists public.admin_shop_orders(integer);
grant execute on function public.refund_shop_items(uuid, jsonb, text) to authenticated;
drop function if exists public.refund_shop_order(uuid, jsonb, text, boolean);
drop table if exists private.shop_refund_items;
drop trigger if exists shop_order_stores_commission on public.shop_order_stores;
drop function if exists private.set_commission();
alter table public.shop_order_stores drop column if exists commission_bps;
drop trigger if exists partners_first_approval on public.partners;
drop function if exists private.first_approval();
alter table public.partners drop column if exists approved_at;
update public.app_settings set value = value - 'commission_free_days' where key = 'shop';
delete from public.app_settings where key = 'partner_payouts';
