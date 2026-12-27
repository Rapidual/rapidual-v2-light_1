-- Undoes 0120. Deletion goes back to the function 0104 left in place.
-- Prop 22 rows go back to ON DELETE RESTRICT. Refuses while any period has
-- already been unlinked, because that driver_id cannot be filled in again.
-- Credit rows and WashHQ scan rows are not deleted by this file.

do $$
begin
  if to_regclass('public.driver_prop22_periods') is not null
     and exists (select 1 from public.driver_prop22_periods where driver_id is null) then
    raise exception '0120 rollback refused: a Prop 22 period is already unlinked';
  end if;
end $$;

alter table if exists public.driver_prop22_periods
  drop constraint if exists driver_prop22_periods_driver_id_fkey;

alter table if exists public.driver_prop22_periods
  alter column driver_id set not null;

alter table if exists public.driver_prop22_periods
  add constraint driver_prop22_periods_driver_id_fkey
  foreign key (driver_id) references auth.users (id) on delete restrict;

comment on column public.driver_prop22_periods.driver_id is null;

create or replace function private.washhq_events_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'washhq_bag_events is append-only' using errcode = '42501';
end;
$$;

create or replace function private.credits_ledger_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'The credit ledger is append-only' using errcode = '42501';
end;
$$;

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
    raise exception '%', v_reason using errcode = 'P0001';
  end if;

  perform public.purge_customer_name(p_user);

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

  -- The store pickup keeps the store's own street. The drop-off is the customer's door.
  update public.stops s
  set
    customer_name = 'Redacted',
    address_line = 'Redacted',
    notes = null,
    exception_note = null,
    proof_photo_path = null,
    lat = null,
    lng = null
  where s.kind = 'retail_dropoff'
    and s.shop_order_id in (select id from public.shop_orders where user_id = p_user);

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

  -- Triggers on these two tables clear the street, the pin, and the notes when the person is unlinked.
  update public.shop_orders
  set user_id = null
  where user_id = p_user;

  update public.jobs
  set user_id = null
  where user_id = p_user;

  update public.ratings
  set user_id = null, comments = null
  where user_id = p_user;

  delete from public.addresses where user_id = p_user;
  if to_regclass('public.push_tokens') is not null then
    delete from public.push_tokens where user_id = p_user;
  end if;
  delete from public.standing_pickups where user_id = p_user;
  delete from public.subscriptions where user_id = p_user;
  update public.referrals set referred_by = null where referred_by = p_user;
  delete from public.referrals where user_id = p_user;
  delete from public.loyalty_ledger where user_id = p_user;

  if to_regclass('private.shop_searches') is not null then
    delete from private.shop_searches where user_id = p_user;
  end if;
  if to_regclass('public.shop_gift_notes') is not null then
    delete from public.shop_gift_notes where user_id = p_user;
  end if;
  if to_regclass('public.shop_favorites') is not null then
    delete from public.shop_favorites where user_id = p_user;
  end if;
  if to_regclass('public.notification_choices') is not null then
    delete from public.notification_choices where user_id = p_user;
  end if;
  if to_regclass('public.feedback') is not null then
    delete from public.feedback where user_id = p_user;
  end if;
  if to_regclass('public.customer_credits') is not null then
    update public.customer_credits set friend_id = null where friend_id = p_user;
    delete from public.customer_credits where user_id = p_user;
  end if;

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

revoke all on function public.anonymize_deleted_account(uuid) from public, anon, authenticated;
grant execute on function public.anonymize_deleted_account(uuid) to service_role;

create or replace function public.delete_custody_storage_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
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

  update public.stops s
  set
    customer_name = 'Redacted',
    address_line = 'Redacted',
    notes = null,
    exception_note = null,
    proof_photo_path = null,
    lat = null,
    lng = null
  where s.kind = 'retail_dropoff'
    and s.shop_order_id in (select id from public.shop_orders where user_id = old.id);

  update public.shop_orders set user_id = null where user_id = old.id;
  update public.jobs set user_id = null where user_id = old.id;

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
