-- Rollback for supabase/migrations/0004_charge_after_count.sql
-- Run by hand. Do not put this file in supabase/migrations.

drop policy if exists "read own retail items" on public.retail_order_items;
drop policy if exists "read own retail" on public.retail_orders;
drop trigger if exists retail_orders_protect_payment on public.retail_orders;
drop function if exists public.protect_retail_payment_fields();
drop policy if exists "read active retail products" on public.retail_products;
drop table if exists public.retail_products;

drop trigger if exists orders_protect_payment on public.orders;
drop function if exists public.protect_order_payment_fields();
drop function if exists public.is_washhq();
alter table public.profiles drop column if exists is_washhq;

alter table public.orders drop column if exists pending_tip_cents;
alter table public.orders drop column if exists stripe_tip_payment_intent_id;
alter table public.orders drop column if exists promo_code;
alter table public.orders drop column if exists counted_at;
alter table public.orders drop column if exists estimated_bag_count;
alter table public.orders drop column if exists rush;
alter table public.orders drop column if exists amount_cents;
alter table public.orders drop column if exists stripe_payment_method_id;
alter table public.orders drop column if exists payment_status;
