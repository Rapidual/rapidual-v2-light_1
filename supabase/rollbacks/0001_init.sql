-- Rollback for supabase/migrations/0001_init.sql
-- Run by hand. Do not put this file in supabase/migrations.

drop policy if exists "own custody files write" on storage.objects;
drop policy if exists "own custody files read" on storage.objects;

drop policy if exists "read wardrobe" on public.wardrobe_items;
drop policy if exists "read routes" on public.routes;
drop policy if exists "read plans" on public.plans;
drop policy if exists "own custody photos" on public.custody_photos;
drop policy if exists "own orders" on public.orders;
drop policy if exists "own subscriptions" on public.subscriptions;
drop policy if exists "own addresses" on public.addresses;
drop policy if exists "own profile" on public.profiles;

drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();

drop table if exists public.wardrobe_items;
drop table if exists public.custody_photos;
drop table if exists public.orders;
drop table if exists public.subscriptions;
drop table if exists public.addresses;
drop table if exists public.routes;
drop table if exists public.plans;
drop table if exists public.profiles;

drop type if exists public.order_stage;
drop type if exists public.route_load;
drop type if exists public.sub_status;
drop type if exists public.plan_tier;
