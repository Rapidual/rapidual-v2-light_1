-- Reverses supabase/migrations/0011_account_deletion.sql
-- Not applied by `supabase db reset` or `supabase db push`. Run it by hand
-- in one transaction:
--   psql -1 -v ON_ERROR_STOP=1 -f supabase/rollbacks/0011_account_deletion.sql
--
-- This file has no BEGIN/COMMIT of its own so supabase/tests/0011_rollback.sql
-- can include it and roll the undo back after the assertions.
--
-- Restoring NOT NULL fails while any anonymized order, retail order, or rating
-- still has a null user_id. Reattach those rows to a real auth user first, or
-- leave the nullable foreign keys in place. Dropping orders.zip / retail_orders.zip
-- discards postal codes that were copied at deletion.
--
-- 0011 creates no policies. apple_refresh_tokens has RLS enabled and a
-- service_role grant, and no client policy. Dropping the table removes both.

drop trigger if exists profiles_protect_deletion_pending on public.profiles;
drop trigger if exists on_auth_user_deleted_storage on auth.users;
drop trigger if exists orders_reject_deletion_pending on public.orders;
drop trigger if exists retail_orders_reject_deletion_pending on public.retail_orders;

-- Revoke only when the object is still there, so a second run is a no-op.
do $$
begin
  if to_regprocedure('public.anonymize_deleted_account(uuid)') is not null then
    revoke all on function public.anonymize_deleted_account(uuid) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.purge_customer_name(uuid)') is not null then
    revoke all on function public.purge_customer_name(uuid) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.delete_custody_storage_for_auth_user()') is not null then
    revoke all on function public.delete_custody_storage_for_auth_user() from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.delete_custody_storage(uuid)') is not null then
    revoke all on function public.delete_custody_storage(uuid) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.account_deletion_block_reason(uuid)') is not null then
    revoke all on function public.account_deletion_block_reason(uuid) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.redact_optional_user_table(text, uuid)') is not null then
    revoke all on function public.redact_optional_user_table(text, uuid) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.begin_account_deletion(uuid)') is not null then
    revoke all on function public.begin_account_deletion(uuid) from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.reject_booking_while_deletion_pending()') is not null then
    revoke all on function public.reject_booking_while_deletion_pending() from public, anon, authenticated, service_role;
  end if;
  if to_regprocedure('public.protect_deletion_pending_at()') is not null then
    revoke all on function public.protect_deletion_pending_at() from public, anon, authenticated, service_role;
  end if;
  if to_regclass('public.apple_refresh_tokens') is not null then
    revoke all on table public.apple_refresh_tokens from public, anon, authenticated, service_role;
  end if;
  if to_regclass('public.deletion_stripe_customers') is not null then
    revoke all on table public.deletion_stripe_customers from public, anon, authenticated, service_role;
  end if;
end $$;

drop function if exists public.anonymize_deleted_account(uuid);
drop function if exists public.purge_customer_name(uuid);
drop function if exists public.delete_custody_storage_for_auth_user();
drop function if exists public.delete_custody_storage(uuid);
drop function if exists public.account_deletion_block_reason(uuid);
drop function if exists public.redact_optional_user_table(text, uuid);
drop function if exists public.begin_account_deletion(uuid);
drop function if exists public.reject_booking_while_deletion_pending();
drop function if exists public.protect_deletion_pending_at();

drop table if exists public.apple_refresh_tokens;
drop table if exists public.deletion_stripe_customers;

do $$
begin
  if exists (select 1 from public.orders where user_id is null)
     or exists (select 1 from public.retail_orders where user_id is null)
     or exists (select 1 from public.ratings where user_id is null)
  then
    raise exception 'Anonymized rows still have a null user_id. Reattach them before restoring NOT NULL.';
  end if;
end $$;

alter table public.orders drop constraint if exists orders_user_id_fkey;
alter table public.orders alter column user_id set not null;
alter table public.orders
  add constraint orders_user_id_fkey
  foreign key (user_id) references auth.users (id) on delete cascade;

alter table public.retail_orders drop constraint if exists retail_orders_user_id_fkey;
alter table public.retail_orders alter column user_id set not null;
alter table public.retail_orders
  add constraint retail_orders_user_id_fkey
  foreign key (user_id) references auth.users (id) on delete cascade;

alter table public.ratings drop constraint if exists ratings_user_id_fkey;
alter table public.ratings alter column user_id set not null;
alter table public.ratings
  add constraint ratings_user_id_fkey
  foreign key (user_id) references auth.users (id) on delete cascade;

alter table public.orders drop column if exists zip;
alter table public.retail_orders drop column if exists zip;
alter table public.profiles drop column if exists deletion_pending_at;
