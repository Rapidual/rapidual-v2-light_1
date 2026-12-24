-- Store orders on a driver's route.
--
-- A paid order becomes stops: one at each store that has something, then the
-- customer's door. They go on the same routes as laundry, so a driver already
-- passing a store picks it up on the way. An admin assigns one stop and the rest
-- of that order follows. The app says who fits best, by the minutes it adds.
--
-- This is route work, assigned like a laundry pickup. It doesn't use "Pick up now"
-- offers, so it doesn't wait on Prop 22.
--
-- To let the server assign the best fit on its own:
--   update public.app_settings set value = '{"auto_assign": true}' where key = 'shop';

update public.app_settings set value = value || '{"auto_assign": false, "auto_assign_minutes": 40, "order_from": "09:00", "order_until": "17:00"}' || value where key = 'shop';

alter table public.shop_orders add column if not exists delivery text check (delivery in ('waiting', 'on_the_way', 'delivered', 'problem', 'closed'));
alter table public.shop_orders add column if not exists delivered_at timestamptz;
comment on column public.shop_orders.delivery is 'Where a paid order is. Null until it''s paid. Set only by the stops.';

alter table public.stops add column if not exists shop_order_id uuid references public.shop_orders (id) on delete cascade;
alter table public.stops add column if not exists store_id uuid references public.stores (id) on delete set null;
alter table public.stops drop constraint if exists stops_one_subject;
alter table public.stops drop constraint if exists stops_one_subject;
alter table public.stops add constraint stops_one_subject check (
  (kind in ('laundry_pickup', 'laundry_return') and order_id is not null and retail_order_id is null and shop_order_id is null)
  or (kind in ('retail_store_pickup', 'retail_dropoff') and order_id is null and num_nonnulls(retail_order_id, shop_order_id) = 1)
);
create unique index if not exists stops_shop_dropoff on public.stops (shop_order_id) where kind = 'retail_dropoff' and shop_order_id is not null;
create unique index if not exists stops_shop_pickup on public.stops (shop_order_id, store_id) where kind = 'retail_store_pickup' and shop_order_id is not null;

create or replace function private.shop_code(p_order uuid)
returns text
language sql
immutable
as $$ select upper(left(replace(p_order::text, '-', ''), 6)) $$;

-- ── Who fits best ──────────────────────────────────────────
/*
 * Everyone working today, and the minutes this order adds to what they're already
 * doing. It tries the whole errand, stores then door, in every gap of each route and
 * keeps the cheapest. Miles are estimates from the straight line, as in dispatch, and
 * are never shown to a customer. Null minutes means we don't know where they are.
 */
create or replace function private.rank_shop_drivers(p_order uuid)
returns table (driver_id uuid, online boolean, stops_left integer, added_minutes integer)
language sql
stable
security definer
set search_path = public
as $$
  with o as (select x.id, x.lat, x.lng from public.shop_orders x where x.id = p_order and x.lat is not null),
  errand as (
    -- Farthest store first, ending at the door.
    select s.lat, s.lng, row_number() over (order by private.drive_miles(s.lat, s.lng, o.lat, o.lng) desc, s.id) as n
    from o join public.shop_order_stores t on t.order_id = o.id and t.state = 'confirmed' join public.stores s on s.id = t.store_id
    union all select o.lat, o.lng, 1000 from o
  ),
  chain as (
    -- drive_miles() reads a missing end as half the Earth away, so the last place is left out.
    select sum(private.drive_miles(e.lat, e.lng, e.next_lat, e.next_lng)) filter (where e.next_lat is not null) as miles, count(*) as stops,
      (array_agg(e.lat order by e.n))[1] as first_lat, (array_agg(e.lng order by e.n))[1] as first_lng
    from (select x.*, lead(x.lat) over (order by x.n) as next_lat, lead(x.lng) over (order by x.n) as next_lng from errand x) e
  ),
  day as (select (now() at time zone 'America/Los_Angeles')::date as d),
  working as (
    select p.id, exists (select 1 from public.driver_shifts s where s.driver_id = p.id and s.ended_at is null) as online
    from public.profiles p where p.is_driver
  ),
  points as (
    select l.driver_id, 0 as n, l.lat, l.lng from public.driver_locations l where l.seen_at > now() - interval '15 minutes'
    union all
    select s.assigned_driver_id, s.seq, s.lat, s.lng from public.stops s, day
    where s.assigned_driver_id is not null and s.service_date = day.d and s.status in ('pending', 'enroute') and s.lat is not null and s.shop_order_id is distinct from p_order
  ),
  gaps as (
    select p.driver_id, p.lat, p.lng, lead(p.lat) over w as next_lat, lead(p.lng) over w as next_lng from points p window w as (partition by p.driver_id order by p.n)
  ),
  best as (
    select g.driver_id, min(private.drive_miles(g.lat, g.lng, c.first_lat, c.first_lng) + coalesce(c.miles, 0)
      + case when g.next_lat is null then 0 else private.drive_miles(o.lat, o.lng, g.next_lat, g.next_lng) - private.drive_miles(g.lat, g.lng, g.next_lat, g.next_lng) end) as miles
    from gaps g cross join chain c cross join o group by g.driver_id
  )
  select w.id, w.online, coalesce(r.left_today, 0)::integer,
    -- Four minutes at each place, on top of the driving.
    case when b.miles is not null then ceil(private.drive_minutes(greatest(b.miles, 0)) + 4 * c.stops)::integer end
  from working w cross join chain c
  left join best b on b.driver_id = w.id
  left join lateral (select count(*) as left_today from public.stops s, day where s.assigned_driver_id = w.id and s.service_date = day.d and s.status in ('pending', 'enroute')) r on true
  where w.online or r.left_today > 0
  order by w.online desc, 4 nulls last, 3, 1;
$$;
create or replace function public.suggest_drivers(p_order uuid)
returns table (driver_id uuid, online boolean, stops_left integer, added_minutes integer)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return query select * from private.rank_shop_drivers(p_order);
end;
$$;

-- ── From paid to stops ─────────────────────────────────────
create or replace function private.next_seq_on(p_driver uuid, p_day date)
returns integer
language sql
stable
security definer
set search_path = public
as $$ select coalesce(max(s.seq), 0) + 1 from public.stops s where s.assigned_driver_id = p_driver and s.service_date = p_day $$;

create or replace function private.make_shop_stops(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  v_day date := (now() at time zone 'America/Los_Angeles')::date;
  v_code text := private.shop_code(p_order);
  v_stores integer;
  d record;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if o.state <> 'confirmed' or exists (select 1 from public.stops s where s.shop_order_id = p_order) then
    return;
  end if;
  insert into public.stops (service_date, seq, kind, shop_order_id, store_id, customer_name, partner, address_line, lat, lng, coord_source, zip, parcel_count, notes)
  select v_day, 1, 'retail_store_pickup', p_order, s.id, t.store_name, t.store_name, s.line1 || ', ' || s.city, s.lat, s.lng, 'geocoder', s.zip, 1, 'The bag says ' || v_code
  from public.shop_order_stores t join public.stores s on s.id = t.store_id where t.order_id = p_order and t.state = 'confirmed';
  get diagnostics v_stores = row_count;
  insert into public.stops (service_date, seq, kind, shop_order_id, customer_name, partner, address_line, lat, lng, coord_source, zip, parcel_count, notes)
  values (v_day, 2, 'retail_dropoff', p_order, coalesce((select p.full_name from public.profiles p where p.id = o.user_id), 'Customer'), 'Local stores',
    concat_ws(', ', nullif(concat_ws(' ', o.line1, o.line2), ''), o.city), o.lat, o.lng, case when o.lat is not null then 'geocoder' end, o.zip, v_stores,
    concat_ws(E'\n', case when v_stores = 1 then 'The bag says ' else v_stores || ' bags. Each says ' end || v_code, o.instructions));
  update public.shop_orders set delivery = 'waiting' where id = p_order;

  if coalesce((private.shop_setting('auto_assign'))::boolean, false) then
    select r.driver_id into d from private.rank_shop_drivers(p_order) r where r.online and r.added_minutes <= private.shop_int('auto_assign_minutes') limit 1;
    if d.driver_id is not null then
      update public.stops s set assigned_driver_id = d.driver_id, seq = private.next_seq_on(d.driver_id, s.service_date)
      where s.id = (select x.id from public.stops x where x.shop_order_id = p_order and x.kind = 'retail_store_pickup' order by x.id limit 1);
      return;
    end if;
  end if;
  perform private.tell(p.id, 'A store order needs a driver', v_code || ' is packed and paid.', '/dispatch', 'shop-driver-' || p_order || '-' || p.id) from public.profiles p where p.is_admin;
end;
$$;

create or replace function private.shop_paid()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.make_shop_stops(new.order_id);
  return null;
end;
$$;
drop trigger if exists shop_payments_paid on private.shop_payments;
create trigger shop_payments_paid after update of status on private.shop_payments for each row
  when (new.status = 'captured' and old.status <> 'captured') execute function private.shop_paid();

/* One order rides with one driver: move a stop, and the rest of its order comes too, stores before the door. */
create or replace function private.keep_shop_order_together()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  -- Moving the others fires this again. By then there's nothing left to move.
  for r in select s.id from public.stops s where s.shop_order_id = new.shop_order_id and s.id <> new.id and s.status = 'pending'
      and (s.assigned_driver_id is distinct from new.assigned_driver_id or s.service_date <> new.service_date)
    order by (s.kind = 'retail_dropoff'), s.id
  loop
    update public.stops set assigned_driver_id = new.assigned_driver_id, service_date = new.service_date,
      seq = case when new.assigned_driver_id is null then seq else private.next_seq_on(new.assigned_driver_id, new.service_date) end
    where id = r.id;
  end loop;
  -- The door was the one that was moved, so it's ahead of the stores. Put it last.
  if new.kind = 'retail_dropoff' and new.status = 'pending' and new.assigned_driver_id is not null
    and exists (select 1 from public.stops s where s.shop_order_id = new.shop_order_id and s.kind = 'retail_store_pickup' and s.status = 'pending' and s.assigned_driver_id = new.assigned_driver_id and s.seq > new.seq) then
    update public.stops set seq = private.next_seq_on(new.assigned_driver_id, new.service_date) where id = new.id;
  end if;
  return null;
end;
$$;
drop trigger if exists stops_shop_together on public.stops;
create trigger stops_shop_together after update of assigned_driver_id, service_date on public.stops for each row
  when (new.shop_order_id is not null and (new.assigned_driver_id is distinct from old.assigned_driver_id or new.service_date <> old.service_date)) execute function private.keep_shop_order_together();

/* The order follows its stops. */
create or replace function private.shop_before_door()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.stops s where s.shop_order_id = new.shop_order_id and s.kind = 'retail_store_pickup' and s.status in ('pending', 'enroute')) then
    raise exception 'Pick up from the stores first' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists stops_shop_before_door on public.stops;
create trigger stops_shop_before_door before update of status on public.stops for each row
  when (new.shop_order_id is not null and new.kind = 'retail_dropoff' and new.status = 'completed' and old.status <> 'completed') execute function private.shop_before_door();

create or replace function private.shop_follow_stops()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
begin
  select * into o from public.shop_orders where id = new.shop_order_id for update;
  if new.status = 'exception' then
    update public.shop_orders set delivery = 'problem' where id = o.id and delivery <> 'delivered';
    perform private.tell(p.id, 'A store order has a problem', private.shop_code(o.id) || case when new.kind = 'retail_dropoff' then ' couldn''t be delivered.' else ' couldn''t be picked up from ' || new.customer_name || '.' end,
      '/dispatch', 'shop-problem-' || new.id || '-' || p.id) from public.profiles p where p.is_admin;
  elsif new.status = 'completed' and new.kind = 'retail_dropoff' then
    update public.shop_orders set delivery = 'delivered', delivered_at = now() where id = o.id;
    perform private.tell(o.user_id, 'Your order is here', 'It''s at your door.', '/shop/order/' || o.id, 'shop-delivered-' || o.id) where o.user_id is not null;
  elsif new.status = 'completed' and o.delivery = 'waiting'
    and not exists (select 1 from public.stops s where s.shop_order_id = o.id and s.kind = 'retail_store_pickup' and s.status in ('pending', 'enroute')) then
    update public.shop_orders set delivery = 'on_the_way' where id = o.id;
    perform private.tell(o.user_id, 'Your order is on its way', 'The driver has it.', '/shop/order/' || o.id, 'shop-onway-' || o.id) where o.user_id is not null;
  end if;
  return null;
end;
$$;
drop trigger if exists stops_shop_follow on public.stops;
create trigger stops_shop_follow after update of status on public.stops for each row
  when (new.shop_order_id is not null and new.status is distinct from old.status and new.status in ('completed', 'exception')) execute function private.shop_follow_stops();

/* An admin settled it by hand, usually with a refund or a second try. */
create or replace function public.resolve_shop_delivery(p_order uuid, p_again boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text := current_setting('request.jwt.claim.role', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  select * into o from public.shop_orders where id = p_order for update;
  if o.delivery is distinct from 'problem' then
    raise exception 'That order has no problem to settle' using errcode = 'P0001', hint = 'state';
  end if;
  -- A finished stop can't be reopened by a person. The server does it for this one.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
  if p_again then
    -- Whatever wasn't finished goes back on the list, without a driver.
    update public.stops set status = 'pending', assigned_driver_id = null, completed_at = null, service_date = greatest(service_date, (now() at time zone 'America/Los_Angeles')::date)
    where shop_order_id = p_order and status = 'exception';
    update public.shop_orders set delivery = case when exists (select 1 from public.stops s where s.shop_order_id = p_order and s.kind = 'retail_store_pickup' and s.status in ('pending', 'enroute')) then 'waiting' else 'on_the_way' end where id = p_order;
  else
    delete from public.stops where shop_order_id = p_order and status in ('pending', 'enroute');
    -- Not "delivered". Nobody says that but the driver.
    update public.shop_orders set delivery = 'closed' where id = p_order;
  end if;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true), set_config('request.jwt.claim.role', coalesce(v_role, ''), true), set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
end;
$$;

-- ── Ordering hours, and days we drive ──────────────────────
do $$
declare
  v_src text;
  v_new text;
begin
  select pg_get_functiondef('private.price_shop_order(uuid, uuid, jsonb)'::regprocedure) into v_src;
  -- Already done by an earlier run.
  if position('order_until' in v_src) > 0 then
    return;
  end if;
  v_new := replace(v_src, 'when public.closed_date_name((now() at time zone ''America/Los_Angeles'')::date) is not null then ''closed''',
    'when not public.is_service_day((now() at time zone ''America/Los_Angeles'')::date) then ''closed''
    when (now() at time zone ''America/Los_Angeles'')::time < (private.shop_setting(''order_from'') #>> ''{}'')::time or (now() at time zone ''America/Los_Angeles'')::time >= (private.shop_setting(''order_until'') #>> ''{}'')::time then ''hours''');
  if v_new = v_src then
    raise exception 'price_shop_order() is not the version this migration knows';
  end if;
  v_src := v_new;
  v_new := replace(v_src, '''confirm_minutes'', private.shop_int(''confirm_minutes''))', '''confirm_minutes'', private.shop_int(''confirm_minutes''), ''order_from'', private.shop_setting(''order_from''), ''order_until'', private.shop_setting(''order_until''))');
  if v_new = v_src then
    raise exception 'price_shop_order() is not the version this migration knows';
  end if;
  execute v_new;
end;
$$;

/* The same as in 0064, and whether the driver has it. */
drop function if exists public.store_orders(uuid);
create or replace function public.store_orders(p_store uuid)
returns table (order_id uuid, state text, order_state text, confirm_by timestamptz, placed_at timestamptz, items jsonb, picked_up_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.runs_store(p_store) and not public.is_admin() then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  return query
  select o.id, t.state, o.state, o.confirm_by, o.placed_at,
    (select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'price_cents', i.price_cents, 'qty', i.qty, 'confirmed_qty', i.confirmed_qty) order by i.name, i.id)
     from public.shop_order_items i where i.order_id = o.id and i.store_id = p_store),
    (select s.completed_at from public.stops s where s.shop_order_id = o.id and s.store_id = p_store and s.kind = 'retail_store_pickup' and s.status = 'completed')
  from public.shop_order_stores t join public.shop_orders o on o.id = t.order_id
  where t.store_id = p_store and o.placed_at is not null
  order by (t.state = 'waiting' and o.state = 'placed') desc, o.placed_at desc limit 100;
end;
$$;

/* The admin's list, with where each one is. */
drop function if exists public.admin_shop_orders(integer);
create or replace function public.admin_shop_orders(p_limit integer default 50)
returns table (order_id uuid, state text, placed_at timestamptz, customer text, phone text, line1 text, city text, paid_cents integer, refunded_cents integer, stores jsonb, delivery text, driver text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return query
  select o.id, o.state, o.placed_at, u.full_name, u.phone, o.line1, o.city, pay.captured_cents,
    coalesce((select sum(r.cents)::integer from private.shop_refunds r where r.order_id = o.id and r.status <> 'failed'), 0),
    (select jsonb_agg(jsonb_build_object('id', t.store_id, 'name', t.store_name, 'state', t.state, 'phone', s.phone, 'items',
        (select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'price_cents', i.price_cents, 'qty', i.qty, 'confirmed_qty', i.confirmed_qty, 'refunded_qty', i.refunded_qty) order by i.name, i.id)
         from public.shop_order_items i where i.order_id = o.id and i.store_id = t.store_id)) order by t.store_name)
     from public.shop_order_stores t join public.stores s on s.id = t.store_id where t.order_id = o.id),
    o.delivery, (select d.full_name from public.stops x join public.profiles d on d.id = x.assigned_driver_id where x.shop_order_id = o.id and x.kind = 'retail_dropoff')
  from public.shop_orders o join private.shop_payments pay on pay.order_id = o.id left join public.profiles u on u.id = o.user_id
  where o.placed_at is not null order by (o.delivery = 'problem') desc nulls last, o.placed_at desc limit least(greatest(p_limit, 1), 200);
end;
$$;

-- ── Leaving ────────────────────────────────────────────────
/* The same as in 0064, and not while something is still coming. */
create or replace function private.shop_order_open(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.shop_orders o join private.shop_payments p on p.order_id = o.id
    where o.user_id = p_user and (o.state = 'placed' or (o.state = 'confirmed' and p.status <> 'captured') or p.status = 'held' or o.delivery in ('waiting', 'on_the_way')
      or exists (select 1 from private.shop_refunds r where r.order_id = o.id and r.status = 'new'))
  );
$$;
create or replace function private.forget_shop_address()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.line1 := null; new.line2 := null; new.city := null; new.lat := null; new.lng := null; new.instructions := null;
  update public.stops set customer_name = 'Customer', address_line = 'Removed', lat = null, lng = null, coord_source = null, notes = null, proof_photo_path = null
  where shop_order_id = new.id and kind = 'retail_dropoff';
  return new;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.shop_code(uuid)', 'private.rank_shop_drivers(uuid)', 'private.next_seq_on(uuid, date)', 'private.make_shop_stops(uuid)', 'private.shop_paid()', 'private.keep_shop_order_together()', 'private.shop_before_door()',
    'private.shop_follow_stops()', 'public.suggest_drivers(uuid)', 'public.resolve_shop_delivery(uuid, boolean)', 'public.store_orders(uuid)', 'public.admin_shop_orders(integer)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['suggest_drivers(uuid)', 'resolve_shop_delivery(uuid, boolean)', 'store_orders(uuid)', 'admin_shop_orders(integer)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

-- Anything already paid gets its stops now. Nothing is, until the shop opens.
select private.make_shop_stops(p.order_id) from private.shop_payments p where p.status = 'captured' and not exists (select 1 from public.stops t where t.shop_order_id = p.order_id);
