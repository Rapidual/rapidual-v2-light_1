-- Launch security: row access, account deletion, search retention, and Edge Function rate limits.
--
-- Founder ops holds 0102 and retailer onboarding holds 0103. This file is 0104. Main already has 0101 and 0105.
-- It does not edit those files, and it does not change closed dates (0045).
--
-- * A customer can read the stops for their own store order. Drivers still see only stops assigned to them.
-- * Deletion waits while a store delivery or an on-demand pickup is still open, with the same sentence as laundry.
-- * Deletion clears the street, the pin, the notes, and the name copied onto a store drop-off, and it unlinks the store order and the job.
-- * Shop searches older than 60 days are deleted every night, not only when that same person searches again.
-- * Public Edge Functions share one counter. The switch edge_rate_limit can turn the counter off. It starts on.
--
-- Rollback: supabase/rollbacks/0104_launch_security.sql

-- ── Store-order stops ──────────────────────────────────────
-- "read stops" (0005) covers laundry and the old cart. A store order's customer
-- could not read their own drop-off. The store still reads orders through store_orders(),
-- which does not return who ordered or where it goes.
drop policy if exists "customer reads own shop stops" on public.stops;
create policy "customer reads own shop stops" on public.stops
  for select to authenticated
  using (
    shop_order_id is not null
    and exists (
      select 1 from public.shop_orders o
      where o.id = stops.shop_order_id and o.user_id = auth.uid()
    )
  );

-- Server-only tables that had no row security. No client role is granted on them.
alter table if exists private.bag_codes enable row level security;
alter table if exists private.cart_sweep_run enable row level security;
alter table if exists private.dispatch_log enable row level security;
alter table if exists private.driver_checks enable row level security;
alter table if exists private.driver_grants enable row level security;
alter table if exists private.on_demand_orders enable row level security;
alter table if exists private.promo_redemptions enable row level security;
alter table if exists private.payment_lifecycle_events enable row level security;
alter table if exists private.job_charge_refunds enable row level security;

-- ── Deletion waits for an open store delivery or pickup ───
create or replace function public.account_deletion_block_reason(p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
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
  ) or private.shop_order_open(p_user) or exists (
    select 1 from public.shop_orders
    where user_id = p_user
      and state in ('placing', 'placed', 'confirmed')
      and coalesce(delivery, '') not in ('delivered', 'closed')
  ) or exists (
    select 1 from public.jobs
    where user_id = p_user
      and mode = 'on_demand'
      and state::text not in ('delivered', 'canceled', 'expired')
  ) then
    return 'We''ll finish returning your bags first';
  end if;

  return null;
end;
$$;

-- ── Clear what deletion used to leave behind ───────────────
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

-- ── Shop searches, 60 days ─────────────────────────────────
create or replace function public.purge_old_shop_searches()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  delete from private.shop_searches
  where day < (now() at time zone 'America/Los_Angeles')::date - 60;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.purge_old_shop_searches() from public, anon, authenticated;
grant execute on function public.purge_old_shop_searches() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'purge-old-shop-searches';
    perform cron.schedule('purge-old-shop-searches', '20 8 * * *', 'select public.purge_old_shop_searches()');
  end if;
end;
$$;

-- ── Edge Function rate limits ──────────────────────────────
insert into public.app_settings (key, value)
values ('edge_rate_limit', '{"enabled": true}')
on conflict (key) do nothing;

create table if not exists private.edge_rate_limits (
  bucket text primary key check (length(bucket) between 3 and 200),
  window_started_at timestamptz not null,
  hits integer not null check (hits >= 0)
);
alter table private.edge_rate_limits enable row level security;
revoke all on table private.edge_rate_limits from public, anon, authenticated;

create or replace function public.take_edge_rate_limit(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_enabled boolean;
  v_hits integer;
  v_started timestamptz;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if p_bucket is null or length(p_bucket) < 3 or length(p_bucket) > 200 then
    raise exception 'Bad bucket' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'Bad limit' using errcode = '22023';
  end if;

  select coalesce((value ->> 'enabled')::boolean, true) into v_enabled
  from public.app_settings where key = 'edge_rate_limit';
  if v_enabled is false then
    return true;
  end if;

  insert into private.edge_rate_limits (bucket, window_started_at, hits)
  values (p_bucket, now(), 1)
  on conflict (bucket) do update
    set hits = case
          when private.edge_rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then 1
          else private.edge_rate_limits.hits + 1
        end,
        window_started_at = case
          when private.edge_rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then now()
          else private.edge_rate_limits.window_started_at
        end
  returning hits, window_started_at into v_hits, v_started;

  delete from private.edge_rate_limits
  where window_started_at < now() - interval '1 day';

  return v_hits <= p_limit;
end;
$$;

revoke all on function public.take_edge_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.take_edge_rate_limit(text, integer, integer) to service_role;

revoke all on function public.account_deletion_block_reason(uuid) from public, anon, authenticated;
revoke all on function public.anonymize_deleted_account(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_block_reason(uuid) to service_role;
grant execute on function public.anonymize_deleted_account(uuid) to service_role;
