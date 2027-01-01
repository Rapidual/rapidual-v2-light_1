-- Rollback for 0064. It refuses once anyone's money has been held, taken, or given
-- back, because these tables are the only record of it.
do $$
declare
  v_src text;
  v_new text;
begin
  if exists (select 1 from private.shop_payments where status in ('held', 'captured')) or exists (select 1 from private.shop_refunds) then
    raise exception 'Store orders still have money in them. Settle and export those first.';
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'shop-orders';
  end if;
  select pg_get_functiondef('public.account_deletion_block_reason(uuid)'::regprocedure) into v_src;
  v_new := replace(v_src, ' or private.shop_order_open(p_user)', '');
  if v_new <> v_src then
    execute v_new;
  end if;
end;
$$;
drop function if exists public.shop_orders_tick();
drop function if exists public.shop_receipt(uuid);
drop function if exists public.retry_shop_refund(uuid);
drop function if exists public.finish_shop_refund(uuid, integer, text, text, text);
drop function if exists public.refund_shop_items(uuid, jsonb, text);
drop function if exists public.shop_payment_released(uuid, text);
drop function if exists public.shop_payment_captured(text, integer);
drop function if exists public.claim_shop_payments(integer);
drop function if exists public.cancel_shop_order(uuid);
drop function if exists public.store_orders(uuid);
drop function if exists public.answer_shop_order(uuid, uuid, jsonb);
drop function if exists private.close_shop_order(uuid);
drop function if exists public.shop_hold_placed(text, integer);
drop function if exists private.restock_shop_items(uuid, uuid);
drop function if exists private.tell_store(uuid, uuid, text, text, text);
drop function if exists public.shop_payment_intent(uuid, uuid);
drop function if exists public.attach_shop_payment(uuid, text);
drop function if exists public.open_shop_order(uuid, uuid, jsonb, integer, uuid, text);
drop function if exists public.quote_shop_order(uuid, jsonb);
drop function if exists private.price_shop_order(uuid, uuid, jsonb);
drop function if exists private.shop_order_open(uuid);
drop function if exists private.shop_due(public.shop_orders);
drop table if exists private.shop_refunds;
drop table if exists private.shop_payments;
drop table if exists public.shop_order_items;
drop table if exists public.shop_order_stores;
drop table if exists public.shop_orders;
drop function if exists private.forget_shop_address();
drop function if exists private.shop_int(text);
drop function if exists private.shop_setting(text);
delete from public.app_settings where key = 'shop';
