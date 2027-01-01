-- Local stores: favorites, swaps when something is out, and where the driver is.
--
-- Off (shop_plus.enabled) until someone turns it on. A swap is always the customer's
-- choice, item by item, and never costs them more than what they picked.
-- Safe to run again.

insert into public.app_settings (key, value) values ('shop_plus', '{"enabled": false}') on conflict (key) do nothing;

create or replace function public.shop_plus()
returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'shop_plus'), false) $$;
revoke all on function public.shop_plus() from public, anon;
grant execute on function public.shop_plus() to authenticated, service_role;

-- ── Favorites ──
create table if not exists public.shop_favorites (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  store_id uuid references public.stores (id) on delete cascade,
  product_id uuid references public.products (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint shop_favorites_one check (num_nonnulls(store_id, product_id) = 1)
);
create unique index if not exists shop_favorites_store on public.shop_favorites (user_id, store_id) where store_id is not null;
create unique index if not exists shop_favorites_product on public.shop_favorites (user_id, product_id) where product_id is not null;
alter table public.shop_favorites enable row level security;
revoke all on table public.shop_favorites from public, anon, authenticated;
grant select on table public.shop_favorites to authenticated;
drop policy if exists "own favorites" on public.shop_favorites;
create policy "own favorites" on public.shop_favorites for select to authenticated using (user_id = auth.uid());

create or replace function public.set_favorite(p_store uuid, p_product uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if num_nonnulls(p_store, p_product) <> 1 or p_on is null then raise exception 'One store or one product' using errcode = '22023'; end if;
  if not p_on then
    delete from public.shop_favorites where user_id = auth.uid() and (store_id = p_store or product_id = p_product);
    return;
  end if;
  if (select count(*) from public.shop_favorites where user_id = auth.uid()) >= 200 then
    raise exception 'That''s a lot of favorites. Take one off first.' using errcode = 'P0001', hint = 'limit';
  end if;
  -- Only something they can see in the shop.
  if p_store is not null and not public.store_is_live(p_store)
    or p_product is not null and not exists (select 1 from public.products p where p.id = p_product and p.status = 'live' and p.blocked_reason is null and public.store_is_live(p.store_id)) then
    raise exception 'That isn''t in the shop' using errcode = 'P0001', hint = 'gone';
  end if;
  insert into public.shop_favorites (user_id, store_id, product_id) values (auth.uid(), p_store, p_product) on conflict do nothing;
end;
$$;
revoke all on function public.set_favorite(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_favorite(uuid, uuid, boolean) to authenticated;

-- ── Swaps ──
alter table public.shop_order_items add column if not exists if_out text not null default 'refund';
alter table public.shop_order_items drop constraint if exists shop_order_items_if_out;
alter table public.shop_order_items add constraint shop_order_items_if_out check (if_out in ('refund', 'swap'));
comment on column public.shop_order_items.if_out is 'What the customer wants if the store is out: their money back, or something similar for the same price or less.';
-- A swap is an item of its own, so the total, the tax, refunds, and the store''s pay all work as they are.
alter table public.shop_order_items add column if not exists replaces uuid references public.shop_order_items (id) on delete cascade;
create unique index if not exists shop_order_items_one_swap on public.shop_order_items (replaces) where replaces is not null;

do $$
declare
  v_def text := pg_get_functiondef('public.open_shop_order(uuid, uuid, jsonb, integer, uuid, text)'::regprocedure);
  v_from constant text := 'insert into public.shop_order_items (order_id, store_id, product_id, name, price_cents, qty)
    select o.id, x.store_id, x.id, x.name, x.price_cents, i.qty from jsonb_to_recordset(p_items) i(product_id uuid, qty integer)';
  v_to constant text := 'insert into public.shop_order_items (order_id, store_id, product_id, name, price_cents, qty, if_out)
    select o.id, x.store_id, x.id, x.name, x.price_cents, i.qty, case when i.if_out = ''swap'' and public.shop_plus() then ''swap'' else ''refund'' end from jsonb_to_recordset(p_items) i(product_id uuid, qty integer, if_out text)';
begin
  if position(v_to in v_def) = 0 then
    if position(v_from in v_def) = 0 then raise exception 'open_shop_order has changed. Look at it before running this.'; end if;
    execute replace(v_def, v_from, v_to);
  end if;
end;
$$;

-- What the store could send instead: the closest names first, then the closest price. Only what they have enough of.
create or replace function public.swap_ideas(p_item uuid, p_search text default null)
returns table (id uuid, name text, price_cents integer, image_url text, stock integer)
language plpgsql stable security definer set search_path = public, extensions
as $$
#variable_conflict use_column
declare
  i public.shop_order_items;
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  select x.* into i from public.shop_order_items x where x.id = p_item;
  if i.id is null or not (public.runs_store(i.store_id) or public.is_admin()) then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  return query
  select p.id, p.name, p.price_cents, p.image_url, p.stock from public.products p
  where p.store_id = i.store_id and p.status = 'live' and p.blocked_reason is null and p.id is distinct from i.product_id
    and coalesce(p.stock, 1) > 0
    and (v_search is null or position(lower(v_search) in lower(p.name)) > 0)
  order by similarity(lower(p.name), lower(coalesce(v_search, i.name))) desc, abs(p.price_cents - i.price_cents), p.name limit 20;
end;
$$;
revoke all on function public.swap_ideas(uuid, text) from public, anon;
grant execute on function public.swap_ideas(uuid, text) to authenticated;

-- Each item can say what goes instead: {"id", "qty", "swap": {"product_id", "qty"}}. An older app sends none, and nothing changes for it.
create or replace function public.answer_shop_order(p_order uuid, p_store uuid, p_items jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders;
  t public.shop_order_stores;
  v_have integer;
begin
  if not public.runs_store(p_store) and not public.is_admin() then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Say what you have' using errcode = '22023';
  end if;
  select * into o from public.shop_orders where id = p_order for update;
  select * into t from public.shop_order_stores where order_id = p_order and store_id = p_store for update;
  if t.store_id is null or o.state = 'placing' then
    raise exception 'That order is gone' using errcode = '22023';
  end if;
  if o.state <> 'placed' or t.state <> 'waiting' then
    -- Sent twice, too late, or canceled. What's already written stands.
    return case when o.state in ('canceled', 'expired') then 'canceled' else t.state end;
  end if;
  if exists (select 1 from jsonb_to_recordset(p_items) x(id uuid, qty integer) left join public.shop_order_items i on i.id = x.id and i.order_id = p_order and i.store_id = p_store
             where i.id is null or x.qty is null or x.qty not between 0 and i.qty)
    or (select count(*) <> count(distinct x.id) from jsonb_to_recordset(p_items) x(id uuid)) then
    raise exception 'That doesn''t match the order' using errcode = '22023';
  end if;
  -- A swap only fills what's missing, only when the customer asked for one, and only from this store's own shelf.
  if exists (
    select 1 from jsonb_to_recordset(p_items) x(id uuid, qty integer, swap jsonb)
    join public.shop_order_items i on i.id = x.id
    left join public.products p on p.id = (x.swap ->> 'product_id')::uuid and p.store_id = p_store and p.status = 'live' and p.blocked_reason is null
    where jsonb_typeof(x.swap) = 'object' and (i.if_out <> 'swap' or p.id is null or p.id is not distinct from i.product_id
      or coalesce((x.swap ->> 'qty')::integer, 0) not between 1 and i.qty - x.qty or p.stock < (x.swap ->> 'qty')::integer)
  ) then
    raise exception 'That swap won''t work. Pick another one.' using errcode = 'P0001', hint = 'swap';
  end if;

  update public.shop_order_items i set confirmed_qty = coalesce((select x.qty from jsonb_to_recordset(p_items) x(id uuid, qty integer) where x.id = i.id), 0)
  where i.order_id = p_order and i.store_id = p_store;
  -- They pay whichever is less: what they picked, or what's coming.
  insert into public.shop_order_items (order_id, store_id, product_id, name, price_cents, qty, confirmed_qty, replaces)
  select p_order, p_store, p.id, p.name, least(p.price_cents, i.price_cents), (x.swap ->> 'qty')::integer, (x.swap ->> 'qty')::integer, i.id
  from jsonb_to_recordset(p_items) x(id uuid, swap jsonb) join public.shop_order_items i on i.id = x.id join public.products p on p.id = (x.swap ->> 'product_id')::uuid
  where jsonb_typeof(x.swap) = 'object';
  with sold as (
    update public.products p set stock = p.stock - s.n from (
      select i.product_id, sum(i.qty)::integer as n from public.shop_order_items i where i.order_id = p_order and i.store_id = p_store and i.replaces is not null and not i.counted group by 1
    ) s where p.id = s.product_id and p.stock >= s.n returning p.id
  )
  update public.shop_order_items i set counted = true from sold where i.product_id = sold.id and i.order_id = p_order and i.replaces is not null;

  select sum(i.confirmed_qty) into v_have from public.shop_order_items i where i.order_id = p_order and i.store_id = p_store;
  update public.shop_order_stores set state = case when v_have > 0 then 'confirmed' else 'declined' end, answered_at = now(), answered_by = auth.uid()
  where order_id = p_order and store_id = p_store returning * into t;
  perform private.close_shop_order(p_order);
  return t.state;
end;
$$;

create or replace function private.close_shop_order(p_order uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders;
  v_items integer;
  v_missing integer;
  v_swapped integer;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if o.state <> 'placed' or exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.state = 'waiting') then
    return;
  end if;
  select coalesce(sum(i.price_cents * i.confirmed_qty), 0), coalesce(sum(i.confirmed_qty) filter (where i.replaces is not null), 0),
    coalesce(sum(i.qty - i.confirmed_qty) filter (where i.replaces is null), 0) into v_items, v_swapped, v_missing from public.shop_order_items i where i.order_id = p_order;
  v_missing := v_missing - v_swapped;
  if v_items = 0 then
    update public.shop_orders set state = 'canceled', end_reason = 'stores', closed_at = now() where id = p_order;
    perform private.tell(o.user_id, 'Your order is canceled', 'The store doesn''t have what you picked. You weren''t charged.', '/shop/order/' || p_order, 'shop-none-' || p_order) where o.user_id is not null;
    return;
  end if;
  update public.shop_orders set state = 'confirmed', closed_at = now(), final_items_cents = v_items, final_tax_cents = round(v_items * o.tax_bps / 10000.0) where id = p_order;
  perform private.tell(o.user_id, 'Your order is confirmed',
    concat_ws(' ',
      case when v_swapped = 1 then 'The store swapped one item.' when v_swapped > 1 then 'The store swapped ' || v_swapped || ' items.' end,
      case when v_missing = 0 and v_swapped = 0 then 'Everything you picked is coming.' when v_missing = 0 then 'Open it to see what''s coming.' when v_missing = 1 then 'One item is out, so you won''t pay for it.' else v_missing || ' items are out, so you won''t pay for them.' end),
    '/shop/order/' || p_order, 'shop-confirmed-' || p_order) where o.user_id is not null;
end;
$$;

-- The store sees what the customer wants when something is out, and what it sent instead.
do $$
declare
  v_def text := pg_get_functiondef('public.store_orders(uuid)'::regprocedure);
  v_from constant text := '''confirmed_qty'', i.confirmed_qty)';
  v_to constant text := '''confirmed_qty'', i.confirmed_qty, ''if_out'', i.if_out, ''replaces'', i.replaces)';
begin
  if position(v_to in v_def) = 0 then
    if position(v_from in v_def) = 0 then raise exception 'store_orders has changed. Look at it before running this.'; end if;
    execute replace(v_def, v_from, v_to);
  end if;
end;
$$;

-- ── Where it is ──
-- The driver''s position shows only while this door is their next stop. Before that it would show
-- a stranger where someone else lives, so they get a count of the stops ahead instead.
create or replace function public.shop_tracking(p_order uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  o public.shop_orders;
  d public.stops;
  v_ahead integer;
  v_eta numeric;
  v_now integer := extract(hour from now() at time zone 'America/Los_Angeles') * 60 + extract(minute from now() at time zone 'America/Los_Angeles');
  v jsonb;
begin
  select * into o from public.shop_orders where id = p_order and user_id = auth.uid();
  if o.id is null then raise exception 'That order is gone' using errcode = 'P0002'; end if;
  if not public.shop_plus() or o.state <> 'confirmed' or o.delivery not in ('waiting', 'on_the_way') then return null; end if;
  select * into d from public.stops where shop_order_id = o.id and kind = 'retail_dropoff' and status in ('pending', 'enroute');
  if d.assigned_driver_id is null or d.accepted_at is null then return null; end if;
  if to_regclass('public.route_plans') is not null and to_regclass('public.route_plan_stops') is not null then
    -- An arrival time that has come and gone, or a plan from this morning, isn''t one.
    execute $q$ select s.eta_min + coalesce(s.wait_min, 0), (select count(*) from public.route_plan_stops b join public.stops x on x.id = b.stop_id
          where b.plan_id = p.id and b.seq < s.seq and x.status in ('pending', 'enroute'))
      from public.route_plan_stops s join public.route_plans p on p.id = s.plan_id
      where s.stop_id = $1 and p.driver_id = $2 and p.service_date = $3 and p.computed_at > now() - interval '45 minutes' and s.eta_min + coalesce(s.wait_min, 0) >= $4 - 10 $q$
    into v_eta, v_ahead using d.id, d.assigned_driver_id, d.service_date, v_now;
  end if;
  v_ahead := coalesce(v_ahead, (select count(*) from public.stops x where x.assigned_driver_id = d.assigned_driver_id and x.service_date = d.service_date and x.status in ('pending', 'enroute') and x.id <> d.id
    and (x.status = 'enroute' or x.seq < d.seq)));
  select jsonb_build_object('driver', split_part(btrim(coalesce(a.legal_name, p.full_name, 'Your driver')), ' ', 1),
      'vehicle', nullif(concat_ws(' ', a.vehicle_color, a.vehicle_make, a.vehicle_model), ''), 'plate', a.vehicle_plate,
      'picked_up', not exists (select 1 from public.stops k where k.shop_order_id = o.id and k.kind = 'retail_store_pickup' and k.status not in ('completed', 'exception')),
      'stops_ahead', case when d.status = 'enroute' then 0 else v_ahead end, 'eta_min', v_eta, 'door', case when o.lat is not null then jsonb_build_object('lat', o.lat, 'lng', o.lng) end,
      'at', case when (d.status = 'enroute' or v_ahead = 0) and l.driver_id is not null then jsonb_build_object('lat', l.lat, 'lng', l.lng) end)
    into v
  from public.profiles p left join public.driver_applications a on a.user_id = p.id and a.status = 'approved'
  left join public.driver_locations l on l.driver_id = p.id and l.seen_at > now() - interval '90 seconds'
  where p.id = d.assigned_driver_id;
  return v;
end;
$$;
revoke all on function public.shop_tracking(uuid) from public, anon;
grant execute on function public.shop_tracking(uuid) to authenticated;
