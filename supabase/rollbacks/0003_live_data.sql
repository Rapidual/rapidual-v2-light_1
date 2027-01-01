-- Rollback for supabase/migrations/0003_live_data.sql
-- Run by hand. Do not put this file in supabase/migrations.

drop policy if exists "drivers read retail items" on public.retail_order_items;
drop policy if exists "drivers update retail" on public.retail_orders;
drop policy if exists "drivers read retail" on public.retail_orders;
drop policy if exists "drivers read addresses" on public.addresses;
drop policy if exists "drivers update stage" on public.orders;
drop policy if exists "drivers read orders" on public.orders;
drop policy if exists "chat write" on public.chat_messages;
drop policy if exists "chat read" on public.chat_messages;
drop policy if exists "own retail items" on public.retail_order_items;
drop policy if exists "own retail" on public.retail_orders;
drop policy if exists "own referral" on public.referrals;
drop policy if exists "own notifs" on public.notifications;
drop policy if exists "own tokens" on public.push_tokens;
drop policy if exists "own standing" on public.standing_pickups;
drop policy if exists "own claims" on public.claims;
drop policy if exists "own ratings" on public.ratings;
drop policy if exists "own ledger" on public.loyalty_ledger;

drop function if exists public.committed_bags(text, date);
drop table if exists public.referrals;
drop table if exists public.notifications;
drop table if exists public.push_tokens;
drop table if exists public.standing_pickups;
drop table if exists public.retail_order_items;
drop table if exists public.retail_orders;
drop table if exists public.chat_messages;
drop table if exists public.claims;
drop table if exists public.ratings;
drop table if exists public.loyalty_ledger;
drop function if exists public.is_driver();

alter table public.profiles drop column if exists is_driver;
alter table public.orders drop column if exists tip_cents;
alter table public.orders drop column if exists stripe_payment_intent_id;
alter table public.orders drop column if exists paid;
