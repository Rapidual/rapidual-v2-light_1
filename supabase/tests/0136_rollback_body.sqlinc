-- Undoes 0136. The queue by order still works, as before.
drop function if exists public.offer_swap_all(uuid[], uuid, integer), public.mark_found(uuid[], boolean), public.start_run(uuid[]), public.buying_board();
do $$ begin if to_regclass('public.shop_orders') is not null then execute 'drop function if exists private.store_deliver_by(public.shop_orders)'; end if; end $$;
drop table if exists private.shelf_finds;
delete from public.app_settings where key = 'buyer_queue';
