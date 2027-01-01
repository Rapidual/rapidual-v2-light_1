-- Rolls back 0070. Ratings already given are deleted. Save them first if you want them.
drop trigger if exists shop_orders_forget_notes on public.shop_orders;
drop function if exists private.forget_store_notes();
drop function if exists public.store_ratings(uuid);
drop function if exists public.rate_store(uuid, uuid, integer, text);
alter table public.shop_order_stores drop column if exists rating, drop column if exists rating_note, drop column if exists rated_at;
