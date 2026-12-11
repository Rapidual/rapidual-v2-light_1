-- Rollback for supabase/migrations/0002_stripe.sql
-- Run by hand. Do not put this file in supabase/migrations.

drop index if exists public.subscriptions_user_unique;
drop index if exists public.profiles_stripe_customer_idx;
alter table public.profiles drop column if exists stripe_customer_id;
