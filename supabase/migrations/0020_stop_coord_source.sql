-- Stop writing the mock WashHQ point when a stop has no coordinates.
--
-- 0005 is left as it was (it may already be applied). create_laundry_custody
-- and create_retail_stops used coalesce(..., 33.73) and coalesce(..., -117.87)
-- — the mock WashHQ point in the driver app — whenever an address or a
-- retailer_locations row was missing. Those values landed on stops only.
-- retailer_locations.lat/lng are not null and the seeded store rows are real
-- coordinates, not this pair. 0005 does not update addresses. Neither table
-- gets coord_source.
--
-- This file does not add or alter address columns. In particular it does not
-- touch zip, lat, lng, verified_source, geocoded_lat, geocoded_lng, or
-- mapbox_id (those are migration 0007 / PR #8). Stop snapshots copy
-- addresses.lat and addresses.lng — the confirmed pin — and set
-- coord_source to geocoder. The SQL never names the 0007 columns, so this
-- migration applies on 0006 alone. stops.zip is not a foreign key to
-- service_area_zips, which may not exist yet.
--
-- Existing fallback rows keep 33.73, -117.87 and are tagged legacy_default
-- so a distance job can find them. Nulling them is not done here: lat/lng
-- are already nullable, but wiping the only copy of "this row was invented"
-- would make the bad points harder to audit, and a reader that skips nulls
-- would silently drop them from the cleanup list.
--
-- Going forward, missing coordinates stay null and coord_source stays null.
-- The triggers that call these functions are unchanged; replacing the
-- functions is what stops the fallback.
--
-- create_laundry_custody follows 0009: the return stop is always the pickup
-- date plus one day. orders.rush is ignored. 0020 runs after 0009, so this
-- definition has to keep that rule or it would put rush returns back on the
-- pickup date. create_retail_stops is not changed by 0009.

-- ── Columns ────────────────────────────────────────────────
alter table public.stops
  add column if not exists coord_source text;

alter table public.stops
  drop constraint if exists stops_coord_source_check;

alter table public.stops
  add constraint stops_coord_source_check
  check (
    coord_source is null
    or coord_source in ('geocoder', 'retailer_location', 'admin', 'legacy_default')
  );

comment on column public.stops.coord_source is
  'Where lat/lng came from: geocoder (addresses.lat/lng, the confirmed pin), retailer_location (store pickup), admin (staff), or legacy_default (the 0005 fallback point 33.73, -117.87, kept on purpose). Null when the stop has no coordinates.';

alter table public.stops
  add column if not exists address_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'stops_address_id_fkey'
      and conrelid = 'public.stops'::regclass
  ) then
    alter table public.stops
      add constraint stops_address_id_fkey
      foreign key (address_id) references public.addresses (id) on delete set null;
  end if;
end $$;

comment on column public.stops.address_id is
  'Address copied onto the stop at creation. Null for store pickups and when the order had no address. Deleting the address nulls this column and leaves lat/lng in place.';

alter table public.stops
  add column if not exists zip text;

alter table public.stops
  drop constraint if exists stops_zip_five_digits;

alter table public.stops
  add constraint stops_zip_five_digits
  check (zip is null or zip ~ '^[0-9]{5}$');

comment on column public.stops.zip is
  'Five-digit ZIP copied from the address at stop creation. Not a foreign key to service_area_zips.';

create index if not exists stops_address_id_idx on public.stops (address_id);
create index if not exists stops_legacy_default_idx
  on public.stops (service_date)
  where coord_source = 'legacy_default';

alter table public.retail_orders
  add column if not exists address_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'retail_orders_address_id_fkey'
      and conrelid = 'public.retail_orders'::regclass
  ) then
    alter table public.retail_orders
      add constraint retail_orders_address_id_fkey
      foreign key (address_id) references public.addresses (id) on delete set null;
  end if;
end $$;

comment on column public.retail_orders.address_id is
  'Drop-off address for retail stop creation. When null, creation still uses the customer''s oldest address.';

create index if not exists retail_orders_address_id_idx on public.retail_orders (address_id);

-- Five-digit snapshot. ZIP+4 keeps the first five so a 92701-1234 address
-- still produces a stop. Anything else becomes null and does not block creation.
create or replace function public.stop_zip5(p_zip text)
returns text
language sql
immutable
as $$
  select case
    when btrim(p_zip) ~ '^[0-9]{5}$' then btrim(p_zip)
    when btrim(p_zip) ~ '^[0-9]{5}-[0-9]{4}$' then left(btrim(p_zip), 5)
    else null
  end
$$;

-- ── Laundry stops ──────────────────────────────────────────
create or replace function public.create_laundry_custody(p_order uuid) returns void
language plpgsql
security definer
set search_path = public as $$
declare
  v_order orders;
  v_line text;
  v_lat double precision;
  v_lng double precision;
  v_source text;
  v_address_id uuid;
  v_zip text;
  v_name text;
  v_date date;
  v_return date;
  v_count int;
  v_custody bag_custody;
  v_pickup stop_status;
  v_return_status stop_status;
  i int;
begin
  select * into v_order from orders where id = p_order;
  if v_order.id is null then
    return;
  end if;
  if exists (select 1 from bags b where b.order_id = p_order) then
    return;
  end if;

  v_count := greatest(1, least(40, coalesce(v_order.estimated_bag_count, v_order.bag_count, 1)));
  v_custody := public.custody_for_stage(v_order.stage);

  for i in 1..v_count loop
    insert into bags (order_id, tag_id, seq, custody)
    values (p_order, public.bag_tag_id(p_order, i), i, v_custody);
  end loop;

  if exists (select 1 from stops s where s.order_id = p_order) then
    return;
  end if;

  -- Confirmed pin. Do not read geocoded_lat/geocoded_lng (0007); they may not exist.
  select a.id, a.line1, a.lat, a.lng, public.stop_zip5(a.zip)
    into v_address_id, v_line, v_lat, v_lng, v_zip
  from addresses a
  where a.id = v_order.address_id;

  select coalesce(p.full_name, 'Customer') into v_name
  from profiles p where p.id = v_order.user_id;
  v_name := coalesce(v_name, 'Customer');
  v_line := coalesce(v_line, 'Pickup address');

  -- A half-pair is not a point. Missing coordinates stay null.
  if v_lat is null or v_lng is null then
    v_lat := null;
    v_lng := null;
    v_source := null;
  else
    v_source := 'geocoder';
  end if;

  v_date := (v_order.scheduled_for at time zone 'America/Los_Angeles')::date;
  -- 0009: always the next day, including when orders.rush is true.
  v_return := v_date + 1;

  v_pickup := case v_order.stage
    when 'driver_enroute_pickup' then 'enroute'::stop_status
    when 'scheduled' then 'pending'::stop_status
    else 'completed'::stop_status
  end;
  v_return_status := case v_order.stage
    when 'driver_enroute_delivery' then 'enroute'::stop_status
    when 'delivered' then 'completed'::stop_status
    else 'pending'::stop_status
  end;

  insert into stops (
    service_date, seq, kind, status, order_id, customer_name, address_line,
    lat, lng, coord_source, address_id, zip,
    expected_bag_count, route_id, completed_at
  ) values (
    v_date, 1, 'laundry_pickup', v_pickup, p_order, v_name, v_line,
    v_lat, v_lng, v_source, v_address_id, v_zip,
    v_count, v_order.route_id,
    case when v_pickup = 'completed' then now() else null end
  ), (
    v_return, 1, 'laundry_return', v_return_status, p_order, v_name, v_line,
    v_lat, v_lng, v_source, v_address_id, v_zip,
    v_count, v_order.route_id,
    case when v_return_status = 'completed' then now() else null end
  );
end;
$$;

-- ── Retail stops ───────────────────────────────────────────
create or replace function public.create_retail_stops(p_retail uuid) returns void
language plpgsql
security definer
set search_path = public as $$
declare
  v_order retail_orders;
  v_date date;
  v_cust text;
  v_addr text;
  v_alat double precision;
  v_alng double precision;
  v_source text;
  v_address_id uuid;
  v_zip text;
  v_total int;
  rec record;
begin
  select * into v_order from retail_orders where id = p_retail;
  if v_order.id is null or v_order.status <> 'paid' then
    return;
  end if;
  if exists (select 1 from stops s where s.retail_order_id = p_retail) then
    return;
  end if;

  v_date := (coalesce(v_order.created_at, now()) at time zone 'America/Los_Angeles')::date;
  select coalesce(sum(qty), 1) into v_total from retail_order_items where retail_order_id = p_retail;

  select coalesce(p.full_name, 'Customer') into v_cust
  from profiles p where p.id = v_order.user_id;
  v_cust := coalesce(v_cust, 'Customer');

  -- Prefer the order's address. Oldest-by-created_at is only the fallback
  -- when address_id is null. A non-null id that is missing or belongs to
  -- someone else does not silently switch houses.
  if v_order.address_id is not null then
    -- Confirmed pin (addresses.lat/lng). 0007 geocoded_* columns are not read.
    select a.id, a.line1, a.lat, a.lng, public.stop_zip5(a.zip)
      into v_address_id, v_addr, v_alat, v_alng, v_zip
    from addresses a
    where a.id = v_order.address_id
      and a.user_id = v_order.user_id;
  else
    select a.id, a.line1, a.lat, a.lng, public.stop_zip5(a.zip)
      into v_address_id, v_addr, v_alat, v_alng, v_zip
    from addresses a
    where a.user_id = v_order.user_id
    order by a.created_at asc, a.id asc
    limit 1;
  end if;

  if v_alat is null or v_alng is null then
    v_alat := null;
    v_alng := null;
    v_source := null;
  else
    v_source := 'geocoder';
  end if;

  for rec in
    select i.retailer_id, sum(i.qty)::int as qty
    from retail_order_items i
    where i.retail_order_id = p_retail
    group by i.retailer_id
  loop
    insert into stops (
      service_date, seq, kind, status, retail_order_id, retailer_id, customer_name,
      address_line, lat, lng, coord_source, parcel_count, partner, route_id
    )
    select
      v_date,
      1,
      'retail_store_pickup',
      'pending',
      p_retail,
      rec.retailer_id,
      coalesce(l.name, initcap(replace(rec.retailer_id, '_', ' '))),
      coalesce(l.line1 || ', ' || l.city, 'Retail store'),
      case when l.lat is not null and l.lng is not null then l.lat else null end,
      case when l.lat is not null and l.lng is not null then l.lng else null end,
      case when l.lat is not null and l.lng is not null then 'retailer_location' else null end,
      rec.qty,
      coalesce(l.name, rec.retailer_id),
      v_order.route_id
    from (select 1) filler
    left join retailer_locations l on l.retailer_id = rec.retailer_id;
  end loop;

  insert into stops (
    service_date, seq, kind, status, retail_order_id, customer_name,
    address_line, lat, lng, coord_source, address_id, zip,
    parcel_count, partner, route_id
  ) values (
    v_date,
    2,
    'retail_dropoff',
    'pending',
    p_retail,
    coalesce(v_cust, 'Customer'),
    coalesce(v_addr, 'Delivery address'),
    v_alat,
    v_alng,
    v_source,
    v_address_id,
    v_zip,
    greatest(coalesce(v_total, 1), 1),
    'Retail',
    v_order.route_id
  );
end;
$$;

-- Drivers can update their own stops. The new columns are assignment data.
create or replace function public.protect_stop_coord_snapshot()
returns trigger
language plpgsql
set search_path = public as $$
begin
  if tg_op = 'UPDATE'
     and coalesce(auth.role(), '') in ('authenticated', 'anon')
     and not public.is_admin()
     and (
       new.coord_source is distinct from old.coord_source
       or new.address_id is distinct from old.address_id
       or new.zip is distinct from old.zip
     )
  then
    raise exception 'Only an admin can change stop coordinates';
  end if;
  return new;
end;
$$;

drop trigger if exists stops_protect_coord_snapshot on public.stops;
create trigger stops_protect_coord_snapshot
  before update on public.stops
  for each row execute procedure public.protect_stop_coord_snapshot();

-- ── Backfill ───────────────────────────────────────────────
-- Idempotent. Only fills coord_source when it is still null, and only fills
-- the address snapshot when address_id is still null. Does not clear lat/lng.
-- User triggers are disabled so updated_at and the order driver snapshot stay put.
create or replace function public.backfill_stop_coord_source()
returns void
language plpgsql
security definer
set search_path = public as $$
begin
  alter table public.stops disable trigger user;

  update public.stops
  set coord_source = 'legacy_default'
  where coord_source is null
    and lat = 33.73::double precision
    and lng = (-117.87)::double precision;

  update public.stops
  set coord_source = 'retailer_location'
  where coord_source is null
    and kind = 'retail_store_pickup'
    and lat is not null
    and lng is not null;

  update public.stops
  set coord_source = 'geocoder'
  where coord_source is null
    and kind in ('laundry_pickup', 'laundry_return', 'retail_dropoff')
    and lat is not null
    and lng is not null;

  update public.stops s
  set
    address_id = o.address_id,
    zip = public.stop_zip5(a.zip)
  from public.orders o
  join public.addresses a on a.id = o.address_id
  where s.order_id = o.id
    and s.kind in ('laundry_pickup', 'laundry_return')
    and s.address_id is null;

  update public.stops s
  set
    address_id = chosen.id,
    zip = public.stop_zip5(chosen.zip)
  from public.retail_orders ro
  join lateral (
    select a.id, a.zip
    from public.addresses a
    where a.user_id = ro.user_id
      and (
        (ro.address_id is not null and a.id = ro.address_id)
        or ro.address_id is null
      )
    order by
      case when a.id = ro.address_id then 0 else 1 end,
      a.created_at asc,
      a.id asc
    limit 1
  ) chosen on true
  where s.retail_order_id = ro.id
    and s.kind = 'retail_dropoff'
    and s.address_id is null
    and (ro.address_id is null or chosen.id = ro.address_id);

  alter table public.stops enable trigger user;
end;
$$;

-- Keep the 0009 client lock on tip_status. The hosted 0012 is the pg_net
-- schema fix and does not replace this trigger. An older earnings migration
-- with the same number did, and dropped the lock. Service-role writes are unchanged.
create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.paid := false;
    new.amount_cents := null;
    new.stripe_payment_intent_id := null;
    new.stripe_payment_method_id := null;
    new.stripe_tip_payment_intent_id := null;
    new.pending_tip_cents := 0;
    new.tip_cents := 0;
    new.payment_status := 'unpaid';
    new.counted_at := null;
    new.payment_failed_at := null;
    new.charge_retry_count := 0;
    new.charge_last_attempt_at := null;
    new.laundry_charge_token := null;
    new.laundry_charge_locked_at := null;
    new.tip_status := 'none';
    new.tip_charged_at := null;
    return new;
  end if;

  new.paid := old.paid;
  new.amount_cents := old.amount_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.stripe_payment_method_id := old.stripe_payment_method_id;
  new.stripe_tip_payment_intent_id := old.stripe_tip_payment_intent_id;
  new.pending_tip_cents := old.pending_tip_cents;
  new.tip_cents := old.tip_cents;
  new.payment_status := old.payment_status;
  new.counted_at := old.counted_at;
  new.payment_failed_at := old.payment_failed_at;
  new.charge_retry_count := old.charge_retry_count;
  new.charge_last_attempt_at := old.charge_last_attempt_at;
  new.laundry_charge_token := old.laundry_charge_token;
  new.laundry_charge_locked_at := old.laundry_charge_locked_at;
  new.tip_status := old.tip_status;
  new.tip_charged_at := old.tip_charged_at;
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

select public.backfill_stop_coord_source();

-- 0009 schedules this only when pg_cron is already installed. 0010 creates the
-- extension afterwards, so the laundry retry would never be registered.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and not exists (select 1 from cron.job where jobname = 'laundry-charge-retries') then
    perform cron.schedule(
      'laundry-charge-retries',
      '*/15 * * * *',
      'select public.run_laundry_charge_retries()'
    );
  end if;
exception
  when undefined_table or undefined_function or insufficient_privilege then
    null;
end $$;

revoke all on function public.stop_zip5(text) from public, anon, authenticated;
revoke all on function public.backfill_stop_coord_source() from public, anon, authenticated;
-- Owner execute is not implicit once PUBLIC is revoked. Keep the migration
-- role, postgres, and service_role able to run the snapshot helper.
do $$
begin
  execute format('grant execute on function public.stop_zip5(text) to %I', current_user);
  execute format('grant execute on function public.backfill_stop_coord_source() to %I', current_user);
end $$;
grant execute on function public.stop_zip5(text) to postgres, service_role;
grant execute on function public.backfill_stop_coord_source() to postgres, service_role;
