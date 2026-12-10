-- Applies the rollback, then asserts every object 0011 created is gone.
-- The SQL is copied to 0011_rollback_body.sqlinc (not .sql, so pg_prove does
-- not run it as its own test). That copy must match
-- supabase/rollbacks/0011_account_deletion.sql (CI diffs the two files).
-- The transaction rolls back, so the rest of the suite still sees 0011.
-- Local database only (`supabase test db --local`).

begin;
select plan(23);

\ir 0011_rollback_body.sqlinc

select hasnt_function('public', 'anonymize_deleted_account', array['uuid'], 'anonymize_deleted_account is gone');
select hasnt_function('public', 'purge_customer_name', array['uuid'], 'purge_customer_name is gone');
select hasnt_function('public', 'delete_custody_storage', array['uuid'], 'delete_custody_storage is gone');
select hasnt_function('public', 'delete_custody_storage_for_auth_user', array[]::text[], 'custody trigger function is gone');
select hasnt_function('public', 'account_deletion_block_reason', array['uuid'], 'account_deletion_block_reason is gone');
select hasnt_function('public', 'redact_optional_user_table', array['text', 'uuid'], 'redact_optional_user_table is gone');
select hasnt_function('public', 'begin_account_deletion', array['uuid'], 'begin_account_deletion is gone');
select hasnt_function('public', 'reject_booking_while_deletion_pending', array[]::text[], 'booking guard function is gone');
select hasnt_function('public', 'protect_deletion_pending_at', array[]::text[], 'pending-flag guard is gone');

select is(
  (select count(*)::int from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'anonymize_deleted_account',
        'purge_customer_name',
        'delete_custody_storage',
        'delete_custody_storage_for_auth_user',
        'account_deletion_block_reason',
        'redact_optional_user_table',
        'begin_account_deletion',
        'reject_booking_while_deletion_pending',
        'protect_deletion_pending_at'
      )),
  0,
  'no 0011 function overload remains'
);

select hasnt_trigger('auth', 'users', 'on_auth_user_deleted_storage', 'auth.users custody trigger is gone');
select hasnt_trigger('public', 'orders', 'orders_reject_deletion_pending', 'laundry booking guard is gone');
select hasnt_trigger('public', 'retail_orders', 'retail_orders_reject_deletion_pending', 'retail booking guard is gone');
select hasnt_trigger('public', 'profiles', 'profiles_protect_deletion_pending', 'members cannot clear the pending flag');

select hasnt_column('public', 'orders', 'zip', 'orders.zip is gone');
select hasnt_column('public', 'retail_orders', 'zip', 'retail_orders.zip is gone');
select hasnt_column('public', 'profiles', 'deletion_pending_at', 'deletion_pending_at is gone');
select hasnt_table('public', 'apple_refresh_tokens', 'apple refresh token table is gone');
select hasnt_table('public', 'deletion_stripe_customers', 'saved Stripe customer ids are gone');

select is(
  (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'apple_refresh_tokens'),
  0,
  'apple token policies are gone'
);

select is(
  (select c.confdeltype::text from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public' and t.relname = 'orders' and c.conname = 'orders_user_id_fkey'),
  'c',
  'orders.user_id is ON DELETE CASCADE again'
);
select is(
  (select c.confdeltype::text from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public' and t.relname = 'retail_orders' and c.conname = 'retail_orders_user_id_fkey'),
  'c',
  'retail_orders.user_id is ON DELETE CASCADE again'
);
select is(
  (select c.confdeltype::text from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public' and t.relname = 'ratings' and c.conname = 'ratings_user_id_fkey'),
  'c',
  'ratings.user_id is ON DELETE CASCADE again'
);

select * from finish();
rollback;
