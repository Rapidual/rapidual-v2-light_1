-- Undoes 0104. Search rows, rate-limit counters, and the customer stop policy go away.
-- Deletion goes back to the functions that were live after 0093.
-- The private tables this migration locked go back to row security off, which is how they were.
-- They stay revoked from anon and signed-in roles.

drop policy if exists "customer reads own shop stops" on public.stops;

alter table if exists private.bag_codes disable row level security;
alter table if exists private.cart_sweep_run disable row level security;
alter table if exists private.dispatch_log disable row level security;
alter table if exists private.driver_checks disable row level security;
alter table if exists private.driver_grants disable row level security;
alter table if exists private.on_demand_orders disable row level security;
alter table if exists private.promo_redemptions disable row level security;
alter table if exists private.payment_lifecycle_events disable row level security;
alter table if exists private.job_charge_refunds disable row level security;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'purge-old-shop-searches';
  end if;
end;
$$;

drop function if exists public.purge_old_shop_searches();
drop function if exists public.take_edge_rate_limit(text, integer, integer);
drop table if exists private.edge_rate_limits;
delete from public.app_settings where key = 'edge_rate_limit';

CREATE OR REPLACE FUNCTION public.account_deletion_block_reason(p_user uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_user is null then
    return 'We''ll finish returning your bags first';
  end if;

  if exists (
    select 1 from public.orders
    where user_id = p_user
      and (
        stage::text not in ('delivered', 'canceled')
        or (
          stage::text = 'delivered'
          and paid is distinct from true
          and payment_status in (
            'unpaid', 'method_saved', 'charging', 'failed', 'payment_needed', 'authentication_required'
          )
        )
      )
  ) or exists (
    select 1 from public.retail_orders
    where user_id = p_user
      and status not in ('delivered', 'canceled')
  ) or private.shop_order_open(p_user) then
    return 'We''ll finish returning your bags first';
  end if;

  return null;
end;
$function$;

comment on function public.account_deletion_block_reason(uuid) is
  'Service-role only. The active-order sentence, or null when account deletion may proceed.';

CREATE OR REPLACE FUNCTION public.anonymize_deleted_account(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- This member's own copies only. Driver rows that belong to someone else stay.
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

  -- Photo rows go away here. Bucket files are removed by the Storage API
  -- before this function runs; a SQL delete of storage.objects is rejected
  -- on hosted Supabase.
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
$function$;

comment on function public.anonymize_deleted_account(uuid) is
  'Service-role only. Deletes personal rows and anonymizes orders in one transaction. Refuses while an order is active. Does not delete order or payment rows.';

CREATE OR REPLACE FUNCTION public.delete_custody_storage_for_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- Direct removal of the login must not leave photo rows or street text.
  -- Bucket bytes stay; the Storage API is the only delete that hosted
  -- storage allows. This runs only when the auth row is actually deleted.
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
$function$;

revoke all on function public.account_deletion_block_reason(uuid) from public, anon, authenticated;
revoke all on function public.anonymize_deleted_account(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_block_reason(uuid) to service_role;
grant execute on function public.anonymize_deleted_account(uuid) to service_role;
