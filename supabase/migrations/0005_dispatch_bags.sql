-- Driver assignment, bag custody, and WashHQ / admin access.
--
-- A laundry order is two stops (pickup and return). A paid retail order is a
-- store pickup per retailer plus one drop-off. Drivers see and update only the
-- stops assigned to them. `orders.driver` stays a display snapshot; it is not
-- the assignment.
--
-- Each bag has a QR tag id (`public.bag_tag_id`) and a custody status. The
-- legal edges and the role checks match packages/utils/src/custody.ts. The
-- customer timeline reads `orders.stage`, which is rewritten from the slowest
-- bag on every order update so a client cannot skip ahead.
--
-- Role flags (is_driver, is_washhq, is_admin) are not self-serve. Set them
-- with the service role or the SQL editor. See DEPLOY.md.

-- ── Roles ──────────────────────────────────────────────────
alter table profiles add column if not exists is_admin boolean not null default false;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from profiles where id = auth.uid()), false)
$$;

create or replace function public.protect_profile_roles()
returns trigger
language plpgsql
set search_path = public as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if tg_op = 'INSERT' or not public.is_admin() then
      if tg_op = 'INSERT' then
        new.is_driver := false;
        new.is_washhq := false;
        new.is_admin := false;
      else
        new.is_driver := old.is_driver;
        new.is_washhq := old.is_washhq;
        new.is_admin := old.is_admin;
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_lock_roles on profiles;
create trigger profiles_lock_roles
  before insert or update on profiles
  for each row execute procedure public.protect_profile_roles();

-- ── Enums ──────────────────────────────────────────────────
create type stop_kind as enum (
  'laundry_pickup',
  'laundry_return',
  'retail_store_pickup',
  'retail_dropoff'
);

create type stop_status as enum ('pending', 'enroute', 'completed', 'exception');

create type stop_exception as enum ('no_show', 'wrong_bag_count', 'damaged');

create type bag_custody as enum (
  'tagged',
  'picked_up',
  'at_washhq',
  'counted',
  'washing',
  'ready',
  'out_for_delivery',
  'delivered'
);

-- ── Retailer counters (store pickup stops need a real address) ──
create table retailer_locations (
  retailer_id text primary key,
  name        text not null,
  line1       text not null,
  city        text not null,
  lat         double precision not null,
  lng         double precision not null
);

insert into retailer_locations (retailer_id, name, line1, city, lat, lng) values
  ('target', 'Target', '2201 E 17th St', 'Santa Ana', 33.7209, -117.8402),
  ('walmart', 'Walmart', '3600 W McFadden Ave', 'Santa Ana', 33.7355, -117.9050),
  ('costco', 'Costco', '2700 Park Ave', 'Tustin', 33.7365, -117.8230),
  ('homedepot', 'The Home Depot', '1717 E 17th St', 'Santa Ana', 33.7205, -117.8475),
  ('lowes', 'Lowe''s', '2300 N Tustin St', 'Orange', 33.7872, -117.8355),
  ('ulta', 'Ulta Beauty', '3333 Bristol St', 'Costa Mesa', 33.6905, -117.8860),
  ('kohls', 'Kohl''s', '2800 N Main St', 'Santa Ana', 33.7690, -117.8680),
  ('bestbuy', 'Best Buy', '3333 Bristol St', 'Costa Mesa', 33.6912, -117.8850),
  ('cvs', 'CVS', '1201 N Tustin Ave', 'Santa Ana', 33.7550, -117.8350);

-- ── Stops (the assignment) ─────────────────────────────────
create table stops (
  id                 uuid primary key default gen_random_uuid(),
  service_date       date not null,
  seq                int not null check (seq > 0),
  kind               stop_kind not null,
  status             stop_status not null default 'pending',
  assigned_driver_id uuid references profiles (id) on delete set null,
  order_id           uuid references orders (id) on delete cascade,
  retail_order_id    uuid references retail_orders (id) on delete cascade,
  retailer_id        text,
  customer_name      text not null default 'Customer',
  address_line       text not null,
  lat                double precision,
  lng                double precision,
  route_id           text references routes (id),
  expected_bag_count int,
  parcel_count       int,
  partner            text,
  notes              text,
  proof_photo_path   text,
  exception          stop_exception,
  exception_note     text,
  completed_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint stops_one_subject check (
    (kind in ('laundry_pickup', 'laundry_return') and order_id is not null and retail_order_id is null)
    or
    (kind in ('retail_store_pickup', 'retail_dropoff') and retail_order_id is not null and order_id is null)
  ),
  constraint stops_exception_status check (
    (status = 'exception' and exception is not null)
    or
    (status <> 'exception' and exception is null)
  )
);

create unique index stops_laundry_kind_uidx on stops (order_id, kind) where order_id is not null;
create unique index stops_retail_dropoff_uidx on stops (retail_order_id) where kind = 'retail_dropoff';
create unique index stops_retail_store_uidx on stops (retail_order_id, retailer_id) where kind = 'retail_store_pickup';
create unique index stops_driver_day_seq_uidx on stops (assigned_driver_id, service_date, seq) where assigned_driver_id is not null;
create index stops_driver_day_idx on stops (assigned_driver_id, service_date);
create index stops_service_date_idx on stops (service_date, seq);

-- ── Bags ───────────────────────────────────────────────────
create table bags (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references orders (id) on delete cascade,
  tag_id     text not null unique,
  seq        int not null check (seq > 0),
  custody    bag_custody not null default 'tagged',
  custody_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (order_id, seq)
);
create index bags_order_idx on bags (order_id);

create table bag_events (
  id          uuid primary key default gen_random_uuid(),
  bag_id      uuid not null references bags (id) on delete cascade,
  from_status bag_custody,
  to_status   bag_custody not null,
  actor_id    uuid references profiles (id) on delete set null,
  note        text,
  created_at  timestamptz not null default now()
);
create index bag_events_bag_idx on bag_events (bag_id, created_at);

create table stop_scans (
  id         uuid primary key default gen_random_uuid(),
  stop_id    uuid not null references stops (id) on delete cascade,
  bag_id     uuid references bags (id) on delete cascade,
  tag_id     text not null,
  scanned_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (stop_id, tag_id)
);
create index stop_scans_stop_idx on stop_scans (stop_id);

-- ── Tag ids and stage math (kept in sync with custody.ts) ──
create or replace function public.bag_tag_id(p_order uuid, p_seq int) returns text
language sql immutable as $$
  select 'RPL-' || upper(substr(replace(p_order::text, '-', ''), 1, 8)) || '-B' || p_seq::text
$$;

create or replace function public.bag_custody_rank(p_custody bag_custody) returns int
language sql immutable as $$
  select case p_custody
    when 'tagged' then 0
    when 'picked_up' then 1
    when 'at_washhq' then 2
    when 'counted' then 3
    when 'washing' then 4
    when 'ready' then 5
    when 'out_for_delivery' then 6
    when 'delivered' then 7
  end
$$;

create or replace function public.custody_for_stage(p_stage order_stage) returns bag_custody
language sql immutable as $$
  select case p_stage
    when 'scheduled' then 'tagged'
    when 'driver_enroute_pickup' then 'tagged'
    when 'picked_up' then 'picked_up'
    when 'at_washhq' then 'at_washhq'
    when 'washing' then 'washing'
    when 'folding' then 'ready'
    when 'quality_check' then 'ready'
    when 'driver_enroute_delivery' then 'out_for_delivery'
    when 'delivered' then 'delivered'
  end::bag_custody
$$;

create or replace function public.oc_today() returns date
language sql stable as $$
  select (now() at time zone 'America/Los_Angeles')::date
$$;

create or replace function public.safe_uuid(p_text text) returns uuid
language plpgsql immutable as $$
begin
  return p_text::uuid;
exception when others then
  return null;
end;
$$;

create or replace function public.driver_assigned_to_order(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from stops s
    where s.order_id = p_order and s.assigned_driver_id = auth.uid()
  )
$$;

create or replace function public.driver_assigned_to_retail(p_retail uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from stops s
    where s.retail_order_id = p_retail and s.assigned_driver_id = auth.uid()
  )
$$;

create or replace function public.can_see_laundry_order(p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select
    public.is_admin()
    or public.is_washhq()
    or exists (select 1 from orders o where o.id = p_order and o.user_id = auth.uid())
    or public.driver_assigned_to_order(p_order)
$$;

create or replace function public.derived_order_stage(p_order uuid) returns order_stage
language plpgsql stable security definer set search_path = public as $$
declare
  slowest bag_custody;
  pickup_enroute boolean;
  return_enroute boolean;
begin
  -- Direct RPC calls cannot read another customer's stage. Trigger and
  -- service-role writes have no authenticated JWT, or can already see the row.
  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and not public.can_see_laundry_order(p_order)
  then
    raise exception 'Forbidden';
  end if;

  select b.custody into slowest
  from bags b
  where b.order_id = p_order
  order by public.bag_custody_rank(b.custody) asc
  limit 1;

  if slowest is null then
    return 'scheduled';
  end if;

  select exists (
    select 1 from stops s
    where s.order_id = p_order and s.kind = 'laundry_pickup' and s.status = 'enroute'
  ) into pickup_enroute;

  select exists (
    select 1 from stops s
    where s.order_id = p_order and s.kind = 'laundry_return' and s.status = 'enroute'
  ) into return_enroute;

  if slowest = 'tagged' and pickup_enroute then
    return 'driver_enroute_pickup';
  end if;
  if slowest = 'ready' and return_enroute then
    return 'driver_enroute_delivery';
  end if;

  return case slowest
    when 'tagged' then 'scheduled'
    when 'picked_up' then 'picked_up'
    when 'at_washhq' then 'at_washhq'
    when 'counted' then 'at_washhq'
    when 'washing' then 'washing'
    when 'ready' then 'quality_check'
    when 'out_for_delivery' then 'driver_enroute_delivery'
    when 'delivered' then 'delivered'
  end;
end;
$$;

create or replace function public.bag_transition_block_reason(
  p_from bag_custody,
  p_to bag_custody,
  p_order uuid
) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  pickup boolean;
  ret boolean;
begin
  if p_from is not distinct from p_to then
    return null;
  end if;

  if not (
    (p_from = 'tagged' and p_to = 'picked_up')
    or (p_from = 'picked_up' and p_to = 'at_washhq')
    or (p_from = 'at_washhq' and p_to = 'counted')
    or (p_from = 'counted' and p_to = 'washing')
    or (p_from = 'washing' and p_to = 'ready')
    or (p_from = 'ready' and p_to = 'out_for_delivery')
    or (p_from = 'out_for_delivery' and p_to = 'delivered')
  ) then
    return format('Cannot move a bag from %s to %s', p_from, p_to);
  end if;

  if coalesce(auth.role(), '') not in ('authenticated', 'anon') or public.is_admin() then
    return null;
  end if;

  if (p_from = 'picked_up' and p_to = 'at_washhq')
     or (p_from = 'at_washhq' and p_to = 'counted')
     or (p_from = 'counted' and p_to = 'washing')
     or (p_from = 'washing' and p_to = 'ready')
  then
    if public.is_washhq() then
      return null;
    end if;
    return 'Only WashHQ can move a bag through the plant';
  end if;

  select exists (
    select 1 from stops s
    where s.order_id = p_order and s.kind = 'laundry_pickup' and s.assigned_driver_id = auth.uid()
  ) into pickup;

  select exists (
    select 1 from stops s
    where s.order_id = p_order and s.kind = 'laundry_return' and s.assigned_driver_id = auth.uid()
  ) into ret;

  if p_from = 'tagged' and p_to = 'picked_up' then
    if public.is_driver() and pickup then
      return null;
    end if;
    return 'Only the assigned pickup driver can scan this bag';
  end if;

  if public.is_driver() and ret then
    return null;
  end if;
  return 'Only the assigned return driver can scan this bag';
end;
$$;

-- ── Order stage is derived; clients cannot skip or rewrite money ──
create or replace function public.guard_order_client_writes()
returns trigger
language plpgsql
security definer
set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if coalesce(auth.role(), '') in ('authenticated', 'anon')
       and not public.is_admin()
       and old.stage <> 'scheduled'
    then
      raise exception 'Only a scheduled order can be canceled';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(auth.role(), '') in ('authenticated', 'anon') then
      new.stage := 'scheduled';
    end if;
    return new;
  end if;

  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    new.user_id := old.user_id;
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
    new.estimated_bag_count := old.estimated_bag_count;
    -- Customers can still reschedule. Drivers and WashHQ cannot rewrite the order.
    if not public.is_admin()
       and not exists (select 1 from orders o where o.id = new.id and o.user_id = auth.uid())
    then
      new.preferences := old.preferences;
      new.scheduled_for := old.scheduled_for;
      new.address_id := old.address_id;
      new.route_id := old.route_id;
      new.rush := old.rush;
      new.promo_code := old.promo_code;
    end if;
  end if;

  if exists (select 1 from bags b where b.order_id = new.id) then
    new.stage := public.derived_order_stage(new.id);
  elsif coalesce(auth.role(), '') in ('authenticated', 'anon') then
    new.stage := old.stage;
  end if;

  return new;
end;
$$;

drop trigger if exists orders_client_guard on orders;
create trigger orders_client_guard
  before insert or update or delete on orders
  for each row execute procedure public.guard_order_client_writes();

-- ── Bags: one-step custody, then refresh the order stage ──
create or replace function public.enforce_bag_custody()
returns trigger
language plpgsql
security definer
set search_path = public as $$
declare
  reason text;
begin
  if tg_op = 'INSERT' then
    if new.custody is distinct from 'tagged'
       and coalesce(auth.role(), '') in ('authenticated', 'anon')
       and not public.is_admin()
       and not public.is_washhq()
    then
      raise exception 'New bags start as tagged';
    end if;
    return new;
  end if;

  new.order_id := old.order_id;
  new.tag_id := old.tag_id;
  new.seq := old.seq;

  if new.custody is not distinct from old.custody then
    return new;
  end if;

  reason := public.bag_transition_block_reason(old.custody, new.custody, new.order_id);
  if reason is not null then
    raise exception '%', reason;
  end if;

  new.custody_at := now();
  insert into bag_events (bag_id, from_status, to_status, actor_id)
  values (new.id, old.custody, new.custody, auth.uid());
  return new;
end;
$$;

create or replace function public.sync_order_after_bag()
returns trigger
language plpgsql
security definer
set search_path = public as $$
begin
  update orders set updated_at = now() where id = coalesce(new.order_id, old.order_id);
  return coalesce(new, old);
end;
$$;

drop trigger if exists bags_enforce_custody on bags;
create trigger bags_enforce_custody
  before insert or update on bags
  for each row execute procedure public.enforce_bag_custody();

drop trigger if exists bags_sync_order on bags;
create trigger bags_sync_order
  after insert or update or delete on bags
  for each row execute procedure public.sync_order_after_bag();

-- ── Stops ──────────────────────────────────────────────────
create or replace function public.enforce_stop_update()
returns trigger
language plpgsql
security definer
set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'exception' and new.exception is null then
      raise exception 'Choose an exception';
    end if;
    return new;
  end if;

  new.updated_at := now();

  if coalesce(auth.role(), '') in ('authenticated', 'anon') and not public.is_admin() then
    if new.assigned_driver_id is distinct from old.assigned_driver_id
       or new.seq is distinct from old.seq
       or new.kind is distinct from old.kind
       or new.order_id is distinct from old.order_id
       or new.retail_order_id is distinct from old.retail_order_id
       or new.retailer_id is distinct from old.retailer_id
       or new.service_date is distinct from old.service_date
       or new.address_line is distinct from old.address_line
       or new.lat is distinct from old.lat
       or new.lng is distinct from old.lng
       or new.customer_name is distinct from old.customer_name
       or new.route_id is distinct from old.route_id
       or new.expected_bag_count is distinct from old.expected_bag_count
       or new.parcel_count is distinct from old.parcel_count
       or new.partner is distinct from old.partner
    then
      raise exception 'Only an admin can change stop assignment';
    end if;
  end if;

  if old.status in ('completed', 'exception')
     and coalesce(auth.role(), '') in ('authenticated', 'anon')
     and (
       new.status is distinct from old.status
       or new.exception is distinct from old.exception
     )
  then
    raise exception 'This stop is already finished';
  end if;

  if new.status is distinct from old.status
     and coalesce(auth.role(), '') in ('authenticated', 'anon')
  then
    if not (
      (old.status = 'pending' and new.status in ('enroute', 'completed', 'exception'))
      or (old.status = 'enroute' and new.status in ('completed', 'exception'))
    ) then
      raise exception 'Cannot move a stop from % to %', old.status, new.status;
    end if;
  end if;

  if new.status = 'exception' and new.exception is null then
    raise exception 'Choose an exception';
  end if;
  if new.status <> 'exception' then
    new.exception := null;
    new.exception_note := null;
  end if;

  if new.status = 'completed' and new.status is distinct from old.status then
    if new.kind = 'laundry_pickup' then
      if not exists (select 1 from bags b where b.order_id = new.order_id) then
        raise exception 'This order has no bag tags';
      end if;
      if exists (
        select 1 from bags b
        where b.order_id = new.order_id and public.bag_custody_rank(b.custody) < 1
      ) then
        raise exception 'Scan every bag, or mark an exception if the count is wrong';
      end if;
    elsif new.kind = 'laundry_return' then
      if not exists (select 1 from bags b where b.order_id = new.order_id) then
        raise exception 'This order has no bag tags';
      end if;
      if exists (
        select 1 from bags b
        where b.order_id = new.order_id and public.bag_custody_rank(b.custody) < 6
      ) then
        raise exception 'Scan every bag, or mark an exception if the count is wrong';
      end if;
    elsif new.kind = 'retail_dropoff' then
      if exists (
        select 1 from stops s
        where s.retail_order_id = new.retail_order_id
          and s.kind = 'retail_store_pickup'
          and s.status not in ('completed', 'exception')
          and s.id <> new.id
      ) then
        raise exception 'Pick up the store parcels before the drop-off';
      end if;
    end if;
    new.completed_at := now();
  elsif new.status = 'exception' and new.status is distinct from old.status then
    new.completed_at := now();
  end if;

  return new;
end;
$$;

create or replace function public.after_stop_update()
returns trigger
language plpgsql
security definer
set search_path = public as $$
begin
  if new.kind = 'laundry_pickup'
     and new.order_id is not null
     and new.assigned_driver_id is not null
     and new.assigned_driver_id is distinct from old.assigned_driver_id
  then
    update orders
      set driver = jsonb_build_object(
        'id', new.assigned_driver_id,
        'name', coalesce((select full_name from profiles where id = new.assigned_driver_id), 'Your driver'),
        'vehicle', 'Route car',
        'lat', coalesce(new.lat, 0),
        'lng', coalesce(new.lng, 0),
        'etaMinutes', 0
      )
      where id = new.order_id;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'completed' and new.kind = 'laundry_return' then
    update bags
      set custody = 'delivered', custody_at = now()
      where order_id = new.order_id and custody = 'out_for_delivery';
  end if;

  if new.status = 'completed' and new.kind = 'retail_store_pickup' then
    update retail_orders
      set status = 'out_for_delivery'
      where id = new.retail_order_id and status = 'paid';
  end if;

  if new.status = 'completed' and new.kind = 'retail_dropoff' then
    update retail_orders
      set status = 'delivered'
      where id = new.retail_order_id and status in ('paid', 'out_for_delivery');
  end if;

  if new.order_id is not null then
    update orders set updated_at = now() where id = new.order_id;
  end if;

  return new;
end;
$$;

drop trigger if exists stops_enforce on stops;
create trigger stops_enforce
  before insert or update on stops
  for each row execute procedure public.enforce_stop_update();

drop trigger if exists stops_after on stops;
create trigger stops_after
  after update on stops
  for each row execute procedure public.after_stop_update();

-- ── Scans move the bag, then the stop can be completed ──
create or replace function public.on_stop_scan()
returns trigger
language plpgsql
security definer
set search_path = public as $$
declare
  v_stop stops;
  v_bag bags;
  v_next bag_custody;
begin
  select * into v_stop from stops where id = new.stop_id;
  if v_stop.id is null then
    raise exception 'Stop not found';
  end if;
  if v_stop.status in ('completed', 'exception') then
    raise exception 'This stop is already finished';
  end if;
  if v_stop.kind not in ('laundry_pickup', 'laundry_return') then
    raise exception 'This stop has no laundry bags to scan';
  end if;
  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and not public.is_admin()
     and v_stop.assigned_driver_id is distinct from auth.uid()
  then
    raise exception 'This stop is not assigned to you';
  end if;

  select * into v_bag from bags where upper(tag_id) = upper(btrim(new.tag_id));
  if v_bag.id is null or v_bag.order_id is distinct from v_stop.order_id then
    raise exception 'That bag is not on this order';
  end if;

  new.bag_id := v_bag.id;
  new.tag_id := v_bag.tag_id;
  if new.scanned_by is null then
    new.scanned_by := auth.uid();
  end if;

  if v_stop.kind = 'laundry_pickup' then
    if v_bag.custody = 'picked_up' then
      return new;
    end if;
    if v_bag.custody <> 'tagged' then
      raise exception 'Bag % is % and cannot be scanned here', v_bag.tag_id, v_bag.custody;
    end if;
    v_next := 'picked_up';
  else
    if v_bag.custody = 'out_for_delivery' then
      return new;
    end if;
    if v_bag.custody <> 'ready' then
      raise exception 'Bag % is % and cannot be scanned here', v_bag.tag_id, v_bag.custody;
    end if;
    v_next := 'out_for_delivery';
  end if;

  update bags set custody = v_next where id = v_bag.id;

  if v_stop.status = 'pending' then
    update stops set status = 'enroute' where id = v_stop.id;
  end if;

  return new;
end;
$$;

drop trigger if exists stop_scans_apply on stop_scans;
create trigger stop_scans_apply
  before insert on stop_scans
  for each row execute procedure public.on_stop_scan();

-- ── Create bags + stops when an order is scheduled or paid ──
create or replace function public.create_laundry_custody(p_order uuid) returns void
language plpgsql
security definer
set search_path = public as $$
declare
  v_order orders;
  v_line text;
  v_lat double precision;
  v_lng double precision;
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

  select a.line1, a.lat, a.lng into v_line, v_lat, v_lng
  from addresses a where a.id = v_order.address_id;

  select coalesce(p.full_name, 'Customer') into v_name
  from profiles p where p.id = v_order.user_id;
  v_name := coalesce(v_name, 'Customer');
  v_line := coalesce(v_line, 'Pickup address');
  v_lat := coalesce(v_lat, 33.73);
  v_lng := coalesce(v_lng, -117.87);
  v_date := (v_order.scheduled_for at time zone 'America/Los_Angeles')::date;
  v_return := case when v_order.rush then v_date else v_date + 1 end;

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
    service_date, seq, kind, status, order_id, customer_name, address_line, lat, lng,
    expected_bag_count, route_id, completed_at
  ) values (
    v_date, 1, 'laundry_pickup', v_pickup, p_order, v_name, v_line, v_lat, v_lng,
    v_count, v_order.route_id,
    case when v_pickup = 'completed' then now() else null end
  ), (
    v_return, 1, 'laundry_return', v_return_status, p_order, v_name, v_line, v_lat, v_lng,
    v_count, v_order.route_id,
    case when v_return_status = 'completed' then now() else null end
  );
end;
$$;

create or replace function public.provision_laundry_order()
returns trigger
language plpgsql
security definer
set search_path = public as $$
begin
  perform public.create_laundry_custody(new.id);
  return new;
end;
$$;

drop trigger if exists orders_provision_custody on orders;
create trigger orders_provision_custody
  after insert on orders
  for each row execute procedure public.provision_laundry_order();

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

  select a.line1, a.lat, a.lng, coalesce(p.full_name, 'Customer')
    into v_addr, v_alat, v_alng, v_cust
  from profiles p
  left join lateral (
    select line1, lat, lng from addresses where user_id = p.id order by created_at asc limit 1
  ) a on true
  where p.id = v_order.user_id;

  for rec in
    select i.retailer_id, sum(i.qty)::int as qty
    from retail_order_items i
    where i.retail_order_id = p_retail
    group by i.retailer_id
  loop
    insert into stops (
      service_date, seq, kind, status, retail_order_id, retailer_id, customer_name,
      address_line, lat, lng, parcel_count, partner, route_id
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
      coalesce(l.lat, 33.73),
      coalesce(l.lng, -117.87),
      rec.qty,
      coalesce(l.name, rec.retailer_id),
      v_order.route_id
    from (select 1) filler
    left join retailer_locations l on l.retailer_id = rec.retailer_id;
  end loop;

  insert into stops (
    service_date, seq, kind, status, retail_order_id, customer_name,
    address_line, lat, lng, parcel_count, partner, route_id
  ) values (
    v_date,
    2,
    'retail_dropoff',
    'pending',
    p_retail,
    coalesce(v_cust, 'Customer'),
    coalesce(v_addr, 'Delivery address'),
    coalesce(v_alat, 33.73),
    coalesce(v_alng, -117.87),
    greatest(coalesce(v_total, 1), 1),
    'Retail',
    v_order.route_id
  );
end;
$$;

create or replace function public.provision_retail_stops()
returns trigger
language plpgsql
security definer
set search_path = public as $$
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    perform public.create_retail_stops(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists retail_orders_provision_stops on retail_orders;
create trigger retail_orders_provision_stops
  after insert or update of status on retail_orders
  for each row execute procedure public.provision_retail_stops();

-- Staff can add tags when the counted number is higher than the tags issued
-- at schedule time. Customers can only add tagged bags for their own order.
create or replace function public.ensure_bag_count(p_order uuid, p_count int)
returns setof bags
language plpgsql
security definer
set search_path = public as $$
declare
  v_owner uuid;
  v_have int;
  v_custody bag_custody;
  v_slowest bag_custody;
  i int;
begin
  if p_count < 1 or p_count > 40 then
    raise exception 'bag count must be 1..40';
  end if;

  select user_id into v_owner from orders where id = p_order;
  if v_owner is null then
    raise exception 'Order not found';
  end if;

  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and not public.is_admin()
     and not public.is_washhq()
     and v_owner is distinct from auth.uid()
  then
    raise exception 'Forbidden';
  end if;

  select count(*) into v_have from bags where order_id = p_order;
  if p_count < v_have then
    raise exception 'Cannot remove bag tags';
  end if;

  v_custody := 'tagged';
  if public.is_admin() or public.is_washhq() or coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    select b.custody into v_slowest
    from bags b
    where b.order_id = p_order
    order by public.bag_custody_rank(b.custody) asc
    limit 1;
    if v_slowest is not null and public.bag_custody_rank(v_slowest) <= public.bag_custody_rank('at_washhq') then
      v_custody := v_slowest;
    elsif v_slowest is not null then
      v_custody := 'at_washhq';
    end if;
  end if;

  for i in (v_have + 1)..p_count loop
    insert into bags (order_id, tag_id, seq, custody)
    values (p_order, public.bag_tag_id(p_order, i), i, v_custody);
  end loop;

  return query select * from bags where order_id = p_order order by seq;
end;
$$;

grant execute on function public.ensure_bag_count(uuid, int) to authenticated, service_role;

-- ── Row level security ─────────────────────────────────────
alter table stops enable row level security;
alter table bags enable row level security;
alter table bag_events enable row level security;
alter table stop_scans enable row level security;
alter table retailer_locations enable row level security;

-- Drivers no longer see every order. Assignment is the gate.
drop policy if exists "drivers read orders" on orders;
drop policy if exists "drivers update stage" on orders;
drop policy if exists "drivers read addresses" on addresses;
drop policy if exists "drivers read retail" on retail_orders;
drop policy if exists "drivers update retail" on retail_orders;
drop policy if exists "drivers read retail items" on retail_order_items;
drop policy if exists "chat read" on chat_messages;
drop policy if exists "chat write" on chat_messages;

create policy "assigned driver reads orders" on orders
  for select using (public.driver_assigned_to_order(id));
create policy "assigned driver updates orders" on orders
  for update using (public.driver_assigned_to_order(id))
  with check (public.driver_assigned_to_order(id));
create policy "washhq reads orders" on orders
  for select using (public.is_washhq());
create policy "admin reads orders" on orders
  for select using (public.is_admin());
create policy "admin updates orders" on orders
  for update using (public.is_admin()) with check (public.is_admin());

create policy "assigned driver reads addresses" on addresses
  for select using (
    public.is_admin()
    or exists (
      select 1 from orders o
      where o.address_id = addresses.id and public.driver_assigned_to_order(o.id)
    )
    or exists (
      select 1 from retail_orders r
      where r.user_id = addresses.user_id and public.driver_assigned_to_retail(r.id)
    )
  );

create policy "assigned driver reads retail" on retail_orders
  for select using (public.driver_assigned_to_retail(id) or public.is_admin());
create policy "assigned driver updates retail" on retail_orders
  for update using (public.driver_assigned_to_retail(id) or public.is_admin())
  with check (public.driver_assigned_to_retail(id) or public.is_admin());
create policy "assigned driver reads retail items" on retail_order_items
  for select using (
    public.is_admin()
    or exists (
      select 1 from retail_orders r
      where r.id = retail_order_id and public.driver_assigned_to_retail(r.id)
    )
  );

create policy "chat read" on chat_messages for select using (
  exists (select 1 from orders o where o.id = order_id and o.user_id = auth.uid())
  or public.driver_assigned_to_order(order_id)
  or public.is_admin()
);
create policy "chat write" on chat_messages for insert with check (
  sender_id = auth.uid() and (
    exists (select 1 from orders o where o.id = order_id and o.user_id = auth.uid())
    or public.driver_assigned_to_order(order_id)
    or public.is_admin()
  )
);

create policy "admin reads profiles" on profiles
  for select using (public.is_admin());

create policy "read retailer locations" on retailer_locations
  for select to authenticated using (true);
create policy "admin writes retailer locations" on retailer_locations
  for all using (public.is_admin()) with check (public.is_admin());

create policy "read stops" on stops for select using (
  public.is_admin()
  or assigned_driver_id = auth.uid()
  or (public.is_washhq() and order_id is not null)
  or (order_id is not null and exists (
    select 1 from orders o where o.id = stops.order_id and o.user_id = auth.uid()
  ))
  or (retail_order_id is not null and exists (
    select 1 from retail_orders r where r.id = stops.retail_order_id and r.user_id = auth.uid()
  ))
);
create policy "admin writes stops" on stops
  for all using (public.is_admin()) with check (public.is_admin());
create policy "driver updates own stops" on stops
  for update using (assigned_driver_id = auth.uid())
  with check (assigned_driver_id = auth.uid());

create policy "read bags" on bags for select using (
  public.can_see_laundry_order(order_id)
);
create policy "staff updates bags" on bags
  for update using (public.is_washhq() or public.is_admin() or public.driver_assigned_to_order(order_id))
  with check (public.is_washhq() or public.is_admin() or public.driver_assigned_to_order(order_id));
create policy "staff inserts bags" on bags
  for insert with check (
    public.is_washhq()
    or public.is_admin()
    or exists (select 1 from orders o where o.id = order_id and o.user_id = auth.uid())
  );

create policy "read bag events" on bag_events for select using (
  exists (select 1 from bags b where b.id = bag_id and public.can_see_laundry_order(b.order_id))
);

create policy "read stop scans" on stop_scans for select using (
  public.is_admin()
  or exists (
    select 1 from stops s
    where s.id = stop_id and (
      s.assigned_driver_id = auth.uid()
      or (s.order_id is not null and exists (
        select 1 from orders o where o.id = s.order_id and o.user_id = auth.uid()
      ))
      or (public.is_washhq() and s.order_id is not null)
    )
  )
);
create policy "insert stop scans" on stop_scans for insert with check (
  public.is_admin()
  or exists (
    select 1 from stops s
    where s.id = stop_id and s.assigned_driver_id = auth.uid()
  )
);

create policy "staff reads custody photos" on custody_photos for select using (
  public.is_admin()
  or public.is_washhq()
  or public.driver_assigned_to_order(order_id)
);
create policy "staff inserts custody photos" on custody_photos for insert with check (
  (public.is_admin() or public.is_washhq() or public.driver_assigned_to_order(order_id))
  and captured_by in ('driver', 'washhq', 'customer')
);

create policy "order owner reads custody files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'custody-photos'
    and public.safe_uuid((storage.foldername(name))[2]) is not null
    and exists (
      select 1 from orders o
      where o.id = public.safe_uuid((storage.foldername(name))[2])
        and (
          o.user_id = auth.uid()
          or public.driver_assigned_to_order(o.id)
          or public.is_washhq()
          or public.is_admin()
        )
    )
  );

-- ── Realtime: bag and stop changes drive the timeline ─────
alter publication supabase_realtime add table bags;
alter publication supabase_realtime add table stops;

-- ── Existing rows (no-op on a fresh database) ─────────────
select public.create_laundry_custody(id) from orders;

select public.create_retail_stops(id) from retail_orders where status = 'paid';
