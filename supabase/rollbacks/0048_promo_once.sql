-- Rollback for 0048. A customer can use the same code on every order again.
drop trigger if exists orders_promo_once on public.orders;
drop function if exists public.enforce_promo_once();
drop index if exists public.orders_user_promo_idx;
