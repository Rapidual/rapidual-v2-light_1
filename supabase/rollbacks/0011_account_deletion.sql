-- Reverses supabase/migrations/0011_account_deletion.sql
-- Not applied by `supabase db reset` or `supabase db push`. Run it by hand.
--
-- Restoring NOT NULL fails while any anonymized order, retail order, or rating
-- still has a null user_id. Reattach those rows to a real auth user first, or
-- leave the nullable foreign keys in place. Dropping orders.zip / retail_orders.zip
-- discards postal codes that were copied at deletion.

begin;

drop trigger if exists on_auth_user_deleted_storage on auth.users;
drop function if exists public.anonymize_deleted_account(uuid);
drop function if exists public.purge_customer_name(uuid);
drop function if exists public.delete_custody_storage_for_auth_user();
drop function if exists public.delete_custody_storage(uuid);
drop function if exists public.account_deletion_block_reason(uuid);
drop function if exists public.redact_optional_user_table(text, uuid);

drop table if exists public.apple_refresh_tokens;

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

commit;
