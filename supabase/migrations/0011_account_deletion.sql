-- Account deletion (App Store 5.1.1(v)).
--
-- This migration is 0011. Do not renumber it.
-- Other PRs own 0007 addresses, 0008 webhooks, 0009 tips, 0010 push,
-- 0012 earnings, and 0013 theme.
--
-- push_tokens may be created by 0003 on this branch or by 0010 on an
-- integration branch. The delete below runs only when the table exists.
--
-- While any order is active, deletion is refused. The only member-facing
-- sentence is "We'll finish returning your bags first".
--
-- Deletion is three steps. A small transaction marks profiles.deletion_pending_at
-- first, which refuses new laundry and retail bookings. Stripe customer delete
-- is next. Anonymize and the auth delete are last. A retry repeats whichever
-- step is not finished. resource_missing on the Stripe customer is success.
--
-- Once nothing is active, personal rows are deleted and order / payment / tax
-- rows are anonymized in this transaction. Orders are not cascade-deleted.
-- user_id becomes null (ON DELETE SET NULL) so removing the auth user cannot
-- drop the books. Amounts, dates, Stripe charge ids, and ZIP are kept.
-- Name, phone, street address, and photos are removed.
--
-- Rollback: supabase/rollbacks/0011_account_deletion.sql
-- Retention rule: docs/adr/0011-account-deletion-retention.md

-- ── Tax ZIP survives after the street address is deleted ──
alter table public.orders add column if not exists zip text;
alter table public.retail_orders add column if not exists zip text;
alter table public.profiles add column if not exists deletion_pending_at timestamptz;

comment on column public.profiles.deletion_pending_at is
  'Set when account deletion has started. New bookings and PaymentSheet setup are refused until the login is gone.';

comment on column public.orders.zip is
  'Postal code kept for tax after account deletion. Street address is not stored on the order.';
comment on column public.retail_orders.zip is
  'Postal code kept for tax after account deletion. Street address is not stored on the retail order.';

-- ── Detach books from auth.users instead of cascading them away ──
alter table public.orders alter column user_id drop not null;
alter table public.orders drop constraint if exists orders_user_id_fkey;
alter table public.orders
  add constraint orders_user_id_fkey
  foreign key (user_id) references auth.users (id) on delete set null;

alter table public.retail_orders alter column user_id drop not null;
alter table public.retail_orders drop constraint if exists retail_orders_user_id_fkey;
alter table public.retail_orders
  add constraint retail_orders_user_id_fkey
  foreign key (user_id) references auth.users (id) on delete set null;

alter table public.ratings alter column user_id drop not null;
alter table public.ratings drop constraint if exists ratings_user_id_fkey;
alter table public.ratings
  add constraint ratings_user_id_fkey
  foreign key (user_id) references auth.users (id) on delete set null;

comment on column public.orders.user_id is
  'Null after account deletion. Money, dates, Stripe charge ids, and zip stay on the row.';

-- ── Apple refresh token, service role only. Never readable by the client. ──
create table if not exists public.apple_refresh_tokens (
  user_id uuid primary key references auth.users (id) on delete cascade,
  refresh_token text not null,
  token_type text not null default 'refresh_token'
    check (token_type in ('refresh_token', 'access_token')),
  updated_at timestamptz not null default now()
);

alter table public.apple_refresh_tokens enable row level security;
revoke all on table public.apple_refresh_tokens from public, anon, authenticated;
grant select, insert, update, delete on table public.apple_refresh_tokens to service_role;

comment on table public.apple_refresh_tokens is
  'Server-only Sign in with Apple refresh token, used to call Apple''s revoke endpoint. No client policies.';

-- ── Why deletion must wait. Null means it may proceed. No writes. ──
create or replace function public.account_deletion_block_reason(p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_user is null then
    return 'We''ll finish returning your bags first';
  end if;

  -- Active means not delivered and not canceled. A delivered laundry order
  -- still blocks while its payment is unpaid, failed, or otherwise unsettled,
  -- so the Stripe customer is not deleted before that money is resolved.
  if exists (
    select 1 from public.orders
    where user_id = p_user
      and (
        stage::text not in ('delivered', 'canceled')
        or (
          stage::text = 'delivered'
          and paid is distinct from true
          and payment_status in ('unpaid', 'method_saved', 'charging', 'failed', 'payment_needed')
        )
      )
  ) or exists (
    select 1 from public.retail_orders
    where user_id = p_user
      and status not in ('delivered', 'canceled')
  ) then
    return 'We''ll finish returning your bags first';
  end if;

  return null;
end;
$$;

comment on function public.account_deletion_block_reason(uuid) is
  'Service-role only. The active-order sentence, or null when account deletion may proceed.';

-- Optional tables from later migrations: waitlist and saved preferences are
-- deleted; a receipts table is anonymized in place (amounts, Stripe ids, zip stay).
create or replace function public.redact_optional_user_table(p_table text, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  col text;
  sets text[] := array[]::text[];
  pii text[] := array[
    'email', 'phone', 'full_name', 'name', 'customer_name',
    'address', 'address_line', 'line1', 'line2',
    'notes', 'note', 'comments', 'photo_path', 'photo_url', 'storage_path'
  ];
  has_user boolean;
  user_nullable boolean;
begin
  if p_table not in ('waitlist', 'saved_preferences', 'user_preferences', 'receipts') then
    raise exception 'Unexpected table' using errcode = '42501';
  end if;
  if to_regclass('public.' || p_table) is null then
    return;
  end if;
  if p_user is null then
    return;
  end if;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = p_table and column_name = 'user_id'
  ) into has_user;
  if not has_user then
    return;
  end if;

  if p_table in ('waitlist', 'saved_preferences', 'user_preferences') then
    execute format('delete from public.%I where user_id = $1', p_table) using p_user;
    return;
  end if;

  select c.is_nullable = 'YES'
    into user_nullable
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'receipts' and c.column_name = 'user_id';

  if not coalesce(user_nullable, false) then
    raise exception 'receipts.user_id must be nullable so a deleted member can be detached without losing the total'
      using errcode = '55000';
  end if;

  sets := array_append(sets, 'user_id = null');

  foreach col in array pii loop
    if exists (
      select 1 from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = 'receipts'
        and c.column_name = col
        and c.is_nullable = 'YES'
        and c.data_type in ('text', 'character varying')
    ) then
      sets := array_append(sets, format('%I = null', col));
    elsif exists (
      select 1 from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = 'receipts'
        and c.column_name = col
        and c.is_nullable = 'NO'
        and c.data_type in ('text', 'character varying')
    ) then
      raise exception 'receipts.% must be nullable so personal data can be removed', col
        using errcode = '55000';
    end if;
  end loop;

  execute format(
    'update public.receipts set %s where user_id = $1',
    array_to_string(sets, ', ')
  ) using p_user;
end;
$$;

-- Idempotent. Removes every custody-photo object tied to this member,
-- their orders, or their bags. Missing rows are a no-op so retries are safe.
create or replace function public.delete_custody_storage(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user is null then
    return;
  end if;

  delete from storage.objects o
  where o.bucket_id = 'custody-photos'
    and (
      o.owner = p_user
      or o.name like p_user::text || '/%'
      or o.name in (
        select cp.storage_path
        from public.custody_photos cp
        join public.orders ord on ord.id = cp.order_id
        where ord.user_id = p_user and cp.storage_path is not null
        union
        select c.photo_path
        from public.claims c
        where c.user_id = p_user and c.photo_path is not null
        union
        select s.proof_photo_path
        from public.stops s
        where s.proof_photo_path is not null
          and (
            s.order_id in (select id from public.orders where user_id = p_user)
            or s.retail_order_id in (select id from public.retail_orders where user_id = p_user)
          )
      )
      or exists (
        select 1 from public.orders ord
        where ord.user_id = p_user
          and position(ord.id::text in o.name) > 0
      )
      or exists (
        select 1 from public.bags b
        join public.orders ord on ord.id = b.order_id
        where ord.user_id = p_user
          and position(b.id::text in o.name) > 0
      )
    );
end;
$$;

create or replace function public.delete_custody_storage_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Direct removal of the login must not leave photo rows or street text.
  -- The self-serve path still refuses while an order is active; this only
  -- runs once the auth row is actually being deleted.
  perform public.delete_custody_storage(old.id);

  delete from public.custody_photos cp
  using public.orders ord
  where cp.order_id = ord.id and ord.user_id = old.id;

  update public.stops s
  set
    customer_name = 'Redacted',
    address_line = 'Redacted',
    notes = null,
    exception_note = null,
    proof_photo_path = null,
    lat = null,
    lng = null
  where s.kind in ('laundry_pickup', 'laundry_return', 'retail_dropoff')
    and (
      s.order_id in (select id from public.orders where user_id = old.id)
      or s.retail_order_id in (select id from public.retail_orders where user_id = old.id)
    );

  update public.orders o
  set zip = coalesce(o.zip, a.zip)
  from public.addresses a
  where o.user_id = old.id and o.address_id = a.id and o.zip is null and a.zip is not null;

  update public.orders
  set
    preferences = '{}'::jsonb,
    driver = null,
    promo_code = null,
    stripe_payment_method_id = null
  where user_id = old.id;

  update public.ratings
  set comments = null
  where user_id = old.id;

  return old;
end;
$$;

drop trigger if exists on_auth_user_deleted_storage on auth.users;
create trigger on_auth_user_deleted_storage
  before delete on auth.users
  for each row execute procedure public.delete_custody_storage_for_auth_user();

-- Replace the member's name on driver-facing push and inbox copies.
-- No-op when push_dispatches has not been created yet (migration 0010).
create or replace function public.purge_customer_name(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if p_user is null then
    return;
  end if;
  select btrim(full_name) into v_name from public.profiles where id = p_user;
  if v_name is null or v_name = '' or v_name ~ '["\\]' then
    return;
  end if;

  update public.notifications
  set
    title = replace(title, v_name, 'Customer'),
    body = replace(body, v_name, 'Customer')
  where title like '%' || v_name || '%'
     or body like '%' || v_name || '%';

  if to_regclass('public.push_dispatches') is null then
    return;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'push_dispatches' and column_name = 'facts'
  ) then
    execute $sql$
      update public.push_dispatches
      set
        title = replace(title, $1, 'Customer'),
        body = replace(body, $1, 'Customer'),
        facts = case
          when facts is null then null
          else replace(facts::text, $1, 'Customer')::jsonb
        end
      where coalesce(title, '') like '%' || $1 || '%'
         or coalesce(body, '') like '%' || $1 || '%'
         or coalesce(facts::text, '') like '%' || $1 || '%'
    $sql$ using v_name;
  else
    execute $sql$
      update public.push_dispatches
      set
        title = replace(title, $1, 'Customer'),
        body = replace(body, $1, 'Customer')
      where coalesce(title, '') like '%' || $1 || '%'
         or coalesce(body, '') like '%' || $1 || '%'
    $sql$ using v_name;
  end if;
end;
$$;

-- ── One transaction: anonymize books, delete personal rows. ──
create or replace function public.anonymize_deleted_account(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_user is null then
    raise exception 'Missing user' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('rapidual-account-deletion:' || p_user::text, 0));

  v_reason := public.account_deletion_block_reason(p_user);
  if v_reason is not null then
    return jsonb_build_object('ok', false, 'blocked', true, 'message', v_reason);
  end if;

  -- Driver copies of this member's name live on the driver's notification
  -- rows, so they are not removed by deleting this member's own inbox.
  perform public.purge_customer_name(p_user);

  -- Copy ZIP off the street address before that row is deleted.
  update public.orders o
  set zip = coalesce(o.zip, a.zip)
  from public.addresses a
  where o.user_id = p_user
    and o.address_id = a.id
    and o.zip is null
    and a.zip is not null;

  update public.orders o
  set zip = coalesce(o.zip, (
    select a.zip from public.addresses a
    where a.user_id = p_user and a.zip is not null
    order by a.created_at desc
    limit 1
  ))
  where o.user_id = p_user and o.zip is null;

  update public.retail_orders r
  set zip = coalesce(r.zip, (
    select a.zip from public.addresses a
    where a.user_id = p_user and a.zip is not null
    order by a.created_at desc
    limit 1
  ))
  where r.user_id = p_user and r.zip is null;

  -- Photos first, while the paths are still on the rows. Idempotent.
  perform public.delete_custody_storage(p_user);

  delete from public.custody_photos cp
  using public.orders ord
  where cp.order_id = ord.id and ord.user_id = p_user;

  update public.stops s
  set
    customer_name = 'Redacted',
    address_line = 'Redacted',
    notes = null,
    exception_note = null,
    proof_photo_path = null,
    lat = null,
    lng = null
  where s.kind in ('laundry_pickup', 'laundry_return', 'retail_dropoff')
    and (
      s.order_id in (select id from public.orders where user_id = p_user)
      or s.retail_order_id in (select id from public.retail_orders where user_id = p_user)
    );

  update public.bag_events e
  set
    note = null,
    actor_id = case when e.actor_id = p_user then null else e.actor_id end
  where e.bag_id in (
    select b.id
    from public.bags b
    join public.orders ord on ord.id = b.order_id
    where ord.user_id = p_user
  )
  and (e.note is not null or e.actor_id = p_user);

  update public.stop_scans
  set scanned_by = null
  where scanned_by = p_user;

  delete from public.chat_messages
  where sender_id = p_user
     or order_id in (select id from public.orders where user_id = p_user);

  delete from public.claims where user_id = p_user;
  delete from public.notifications where user_id = p_user;

  -- Keep amounts, dates, Stripe charge ids, bag counts, and zip.
  -- Drop the member link, saved card id, free text, and the home coordinates
  -- that were copied onto the driver snapshot.
  update public.orders
  set
    user_id = null,
    address_id = null,
    subscription_id = null,
    preferences = '{}'::jsonb,
    driver = null,
    promo_code = null,
    stripe_payment_method_id = null
  where user_id = p_user;

  update public.retail_orders
  set user_id = null
  where user_id = p_user;

  update public.ratings
  set user_id = null, comments = null
  where user_id = p_user;

  delete from public.addresses where user_id = p_user;
  -- 0010 may introduce push_tokens later. Skip the delete when it is absent.
  if to_regclass('public.push_tokens') is not null then
    delete from public.push_tokens where user_id = p_user;
  end if;
  delete from public.standing_pickups where user_id = p_user;
  delete from public.subscriptions where user_id = p_user;
  update public.referrals set referred_by = null where referred_by = p_user;
  delete from public.referrals where user_id = p_user;
  delete from public.loyalty_ledger where user_id = p_user;

  perform public.redact_optional_user_table('waitlist', p_user);
  perform public.redact_optional_user_table('saved_preferences', p_user);
  perform public.redact_optional_user_table('user_preferences', p_user);
  perform public.redact_optional_user_table('receipts', p_user);

  update public.profiles
  set full_name = null, phone = null, stripe_customer_id = null
  where id = p_user;

  return jsonb_build_object('ok', true);
end;
$$;

comment on function public.anonymize_deleted_account(uuid) is
  'Service-role only. Deletes personal rows and anonymizes orders in one transaction. Refuses while an order is active. Does not delete order or payment rows.';

-- Step A. One transaction: lock the profile, refuse while an order is active,
-- otherwise stamp deletion_pending_at. A second call keeps the original time.
create or replace function public.begin_account_deletion(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_pending timestamptz;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_user is null then
    return jsonb_build_object(
      'ok', false,
      'blocked', true,
      'message', 'We''ll finish returning your bags first'
    );
  end if;

  perform 1 from public.profiles where id = p_user for update;

  v_reason := public.account_deletion_block_reason(p_user);
  if v_reason is not null then
    return jsonb_build_object('ok', false, 'blocked', true, 'message', v_reason);
  end if;

  update public.profiles
  set deletion_pending_at = coalesce(deletion_pending_at, now())
  where id = p_user
  returning deletion_pending_at into v_pending;

  if v_pending is null then
    return jsonb_build_object('ok', false, 'message', 'Profile not found');
  end if;

  return jsonb_build_object('ok', true, 'pending_at', v_pending);
end;
$$;

comment on function public.begin_account_deletion(uuid) is
  'Service-role only. Marks the account deletion_pending before the Stripe customer is deleted. Idempotent.';

create or replace function public.reject_booking_while_deletion_pending()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pending timestamptz;
begin
  if new.user_id is null then
    return new;
  end if;

  select deletion_pending_at into v_pending
  from public.profiles
  where id = new.user_id
  for update;

  if v_pending is not null then
    raise exception 'This account is being deleted.' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists orders_reject_deletion_pending on public.orders;
create trigger orders_reject_deletion_pending
  before insert on public.orders
  for each row execute procedure public.reject_booking_while_deletion_pending();

drop trigger if exists retail_orders_reject_deletion_pending on public.retail_orders;
create trigger retail_orders_reject_deletion_pending
  before insert on public.retail_orders
  for each row execute procedure public.reject_booking_while_deletion_pending();

revoke all on function public.account_deletion_block_reason(uuid) from public, anon, authenticated;
revoke all on function public.anonymize_deleted_account(uuid) from public, anon, authenticated;
revoke all on function public.redact_optional_user_table(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.delete_custody_storage(uuid) from public, anon, authenticated;
revoke all on function public.delete_custody_storage_for_auth_user() from public, anon, authenticated, service_role;
revoke all on function public.purge_customer_name(uuid) from public, anon, authenticated, service_role;
revoke all on function public.begin_account_deletion(uuid) from public, anon, authenticated;
revoke all on function public.reject_booking_while_deletion_pending() from public, anon, authenticated, service_role;

-- Owner (migration role) must keep execute: anonymize calls the other functions as security definer.
grant execute on function public.account_deletion_block_reason(uuid) to current_user;
grant execute on function public.anonymize_deleted_account(uuid) to current_user;
grant execute on function public.redact_optional_user_table(text, uuid) to current_user;
grant execute on function public.delete_custody_storage(uuid) to current_user;
grant execute on function public.delete_custody_storage_for_auth_user() to current_user;
grant execute on function public.purge_customer_name(uuid) to current_user;
grant execute on function public.begin_account_deletion(uuid) to current_user;
grant execute on function public.reject_booking_while_deletion_pending() to current_user;

grant execute on function public.account_deletion_block_reason(uuid) to service_role;
grant execute on function public.anonymize_deleted_account(uuid) to service_role;
grant execute on function public.delete_custody_storage(uuid) to service_role;
grant execute on function public.begin_account_deletion(uuid) to service_role;
