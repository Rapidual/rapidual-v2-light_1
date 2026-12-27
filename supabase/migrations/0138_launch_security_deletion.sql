-- Account deletion after the tables added once 0104 had already shipped.
--
-- Main ends at 0119. This branch already holds 0104 and 0107. This file is 0138.
-- It does not edit 0104, and it does not turn founder_ops, txn_notify, or retailer_ops on.
--
-- * Deletion clears claims, reviews, referrals, notification tokens, subscriptions,
--   driver compliance rows, and the other personal rows those later migrations added.
-- * Prop 22 period amounts stay. driver_id is cleared so the auth user can be deleted.
--   ON DELETE RESTRICT blocked that delete after anonymize, so the foreign key is
--   ON DELETE SET NULL and driver_id may be null once the account is gone.
-- * The credit ledger and the WashHQ scan log stay append-only for everyone else.
--   Deletion may remove that person's credit rows, and the scan log may drop the
--   operator link when the profile goes away.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0138_launch_security_deletion.sql

-- Prop 22 periods are the compliance record. Keep the minutes, miles, and cents.
-- Drop the person. A NOT NULL driver_id with ON DELETE RESTRICT made
-- auth.admin.deleteUser fail after personal data was already cleared.
alter table public.driver_prop22_periods alter column driver_id drop not null;

do $$
declare
  v_con text;
begin
  select c.conname into v_con
  from pg_constraint c
  join pg_class t on t.oid = c.conrelid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public'
    and t.relname = 'driver_prop22_periods'
    and c.contype = 'f'
    and pg_get_constraintdef(c.oid) like '%driver_id%';
  if v_con is not null then
    execute format('alter table public.driver_prop22_periods drop constraint %I', v_con);
  end if;
end $$;

alter table public.driver_prop22_periods
  add constraint driver_prop22_periods_driver_id_fkey
  foreign key (driver_id) references auth.users (id) on delete set null;

comment on column public.driver_prop22_periods.driver_id is
  'The driver while the account exists. Null after deletion. The period amounts stay.';

-- A raw auth delete cascades profiles, and that SET NULL is an update. The scan
-- log may drop only the operator link. Every other change stays refused.
create or replace function private.washhq_events_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
     and new.operator_id is null
     and old.operator_id is not null
     and new.id = old.id
     and new.bag_id = old.bag_id
     and new.from_stage is not distinct from old.from_stage
     and new.to_stage is not distinct from old.to_stage
     and new.bin_code is not distinct from old.bin_code
     and new.wash_cost_cents is not distinct from old.wash_cost_cents
     and new.note is not distinct from old.note
     and new.created_at is not distinct from old.created_at
  then
    return new;
  end if;
  raise exception 'washhq_bag_events is append-only' using errcode = '42501';
end;
$$;

-- Deletion removes that person's credit rows. A later auth delete then has
-- nothing left to cascade. Everyone else still cannot update or delete the ledger.
create or replace function private.credits_ledger_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE'
     and old.user_id is not null
     and current_setting('rapidual.deleting_account', true) = old.user_id::text
  then
    return old;
  end if;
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

  perform set_config('rapidual.deleting_account', p_user::text, true);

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

  -- Tables added after 0104. Personal rows go. Books and Prop 22 amounts stay.
  if to_regclass('public.customer_claims') is not null then
    delete from public.customer_claims where user_id = p_user;
  end if;
  if to_regclass('public.post_delivery_reviews') is not null then
    delete from public.post_delivery_reviews where user_id = p_user;
  end if;
  if to_regclass('public.customer_credits_ledger') is not null then
    delete from public.customer_credits_ledger where user_id = p_user;
  end if;
  if to_regclass('public.referral_redemptions') is not null then
    delete from public.referral_redemptions where referee_id = p_user or referrer_id = p_user;
  end if;
  if to_regclass('public.referral_codes') is not null then
    delete from public.referral_codes where user_id = p_user;
  end if;
  if to_regclass('public.notification_outbox') is not null then
    delete from public.notification_outbox where user_id = p_user;
  end if;
  if to_regclass('public.notification_device_tokens') is not null then
    delete from public.notification_device_tokens where user_id = p_user;
  end if;
  if to_regclass('public.notification_preferences') is not null then
    delete from public.notification_preferences where user_id = p_user;
  end if;
  if to_regclass('public.prepaid_bag_ledger') is not null then
    delete from public.prepaid_bag_ledger where user_id = p_user;
  end if;
  if to_regclass('public.prepaid_bag_bundles') is not null then
    delete from public.prepaid_bag_bundles where user_id = p_user;
  end if;
  if to_regclass('public.subscription_members') is not null then
    delete from public.subscription_members where user_id = p_user;
  end if;
  if to_regclass('public.subscription_skips') is not null then
    update public.subscription_skips set created_by = null where created_by = p_user;
  end if;
  if to_regclass('public.laundry_subscriptions') is not null then
    delete from public.laundry_subscriptions where user_id = p_user;
  end if;
  if to_regclass('public.recurring_pickup_occurrences') is not null then
    delete from public.recurring_pickup_occurrences where owner_user_id = p_user;
  end if;
  if to_regclass('public.b2b_accounts') is not null then
    delete from public.b2b_accounts where owner_user_id = p_user;
  end if;
  if to_regclass('public.driver_compliance_docs') is not null then
    delete from public.driver_compliance_docs where driver_id = p_user;
  end if;
  if to_regclass('public.driver_background_checks') is not null then
    delete from public.driver_background_checks where driver_id = p_user;
  end if;
  if to_regclass('public.driver_prop22_periods') is not null then
    update public.driver_prop22_periods set driver_id = null where driver_id = p_user;
  end if;
  if to_regclass('public.washhq_bag_state') is not null then
    update public.washhq_bag_state set operator_id = null where operator_id = p_user;
  end if;
  if to_regclass('public.washhq_bag_events') is not null then
    update public.washhq_bag_events set operator_id = null where operator_id = p_user;
  end if;
  if to_regclass('public.connect_accounts') is not null then
    delete from public.connect_accounts where payee_kind = 'driver' and payee_id = p_user;
  end if;
  if to_regclass('private.payment_guard_attempts') is not null then
    delete from private.payment_guard_attempts where user_id = p_user;
  end if;
  if to_regclass('private.retailer_ops_events') is not null then
    update private.retailer_ops_events set actor = null where actor = p_user;
  end if;
  if to_regclass('public.carbon_customer_rollups') is not null then
    delete from public.carbon_customer_rollups where customer_id = p_user;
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
  'Service-role only. Deletes personal rows and anonymizes orders in one transaction. Refuses while an order is active. Does not delete order, payment, or Prop 22 amount rows.';

revoke all on function public.anonymize_deleted_account(uuid) from public, anon, authenticated;
grant execute on function public.anonymize_deleted_account(uuid) to service_role;

-- Raw removal of the login, without the edge function, must still be able to finish.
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

  if to_regclass('public.driver_prop22_periods') is not null then
    update public.driver_prop22_periods set driver_id = null where driver_id = old.id;
  end if;
  if to_regclass('public.washhq_bag_state') is not null then
    update public.washhq_bag_state set operator_id = null where operator_id = old.id;
  end if;
  if to_regclass('public.washhq_bag_events') is not null then
    update public.washhq_bag_events set operator_id = null where operator_id = old.id;
  end if;
  if to_regclass('public.customer_credits_ledger') is not null then
    perform set_config('rapidual.deleting_account', old.id::text, true);
    delete from public.customer_credits_ledger where user_id = old.id;
  end if;

  return old;
end;
$$;
