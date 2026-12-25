-- Marketplace checkout: hold the money, let each store say what it has, charge for that.
--
-- A shopper pays one total for items from several nearby stores. The card is held
-- when they order. Each store then answers for its own items. Once all have answered,
-- or run out of time, the charge is for what's really coming, and never more than the hold.
--
-- This isn't the old cart. retail_orders and carts stay as they were.
--
-- Off until all of this is true:
--   1. A store is live, and "marketplace_open" is on.
--   2. An accountant has given the sales tax rate for each delivery ZIP. There is no
--      default. A ZIP with no rate can't check out:
--      update public.app_settings set value = jsonb_set(value, '{tax_bps,92660}', '<rate x 100>') where key = 'shop';
--   3. Drivers can be sent to a store. That's a later slice.
--   4. "enabled" is true. Until then only the people in "testers" can order.

insert into public.app_settings (key, value) values ('shop', jsonb_build_object(
  'enabled', false, 'testers', '[]'::jsonb,
  'delivery_cents', 599, 'minimum_cents', 2500, 'confirm_minutes', 30, 'max_miles', 5, 'max_stores', 4,
  -- ZIP to rate, in hundredths of a percent. Empty on purpose.
  'tax_bps', '{}'::jsonb
)) on conflict (key) do nothing;

create table if not exists public.shop_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  client_request_id uuid not null,
  -- placing: the card isn't held yet. placed: stores are answering. confirmed: this is what's coming.
  state text not null default 'placing' check (state in ('placing', 'placed', 'confirmed', 'canceled', 'expired')),
  end_reason text check (end_reason in ('customer', 'stores', 'payment', 'unpaid')),
  line1 text, line2 text, city text, zip text not null, lat double precision, lng double precision,
  instructions text check (length(instructions) <= 300),
  items_cents integer not null check (items_cents > 0),
  delivery_cents integer not null check (delivery_cents >= 0),
  tax_bps integer not null check (tax_bps between 0 and 2000),
  tax_cents integer not null check (tax_cents >= 0),
  -- What's owed once the stores have answered.
  final_items_cents integer check (final_items_cents >= 0),
  final_tax_cents integer check (final_tax_cents >= 0),
  confirm_by timestamptz,
  placed_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, client_request_id),
  check (coalesce(final_items_cents, 0) <= items_cents and coalesce(final_tax_cents, 0) <= tax_cents)
);
create index if not exists shop_orders_user on public.shop_orders (user_id, created_at desc);
create index if not exists shop_orders_waiting on public.shop_orders (confirm_by) where state = 'placed';

create table if not exists public.shop_order_stores (
  order_id uuid not null references public.shop_orders (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete restrict,
  store_name text not null,
  state text not null default 'waiting' check (state in ('waiting', 'confirmed', 'declined', 'missed')),
  answered_at timestamptz,
  answered_by uuid references auth.users (id) on delete set null,
  primary key (order_id, store_id)
);
create index if not exists shop_order_stores_store on public.shop_order_stores (store_id, state);

create table if not exists public.shop_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  store_id uuid not null,
  product_id uuid references public.products (id) on delete set null,
  name text not null,
  price_cents integer not null check (price_cents > 0),
  qty integer not null check (qty between 1 and 20),
  confirmed_qty integer check (confirmed_qty between 0 and qty),
  refunded_qty integer not null default 0,
  -- Taken off the store's count when the card was held.
  counted boolean not null default false,
  foreign key (order_id, store_id) references public.shop_order_stores (order_id, store_id) on delete cascade,
  check (refunded_qty between 0 and coalesce(confirmed_qty, 0))
);
create index if not exists shop_order_items_order on public.shop_order_items (order_id, store_id);
create index if not exists shop_order_items_product on public.shop_order_items (product_id);

/* One hold for each order, and what became of it. Stripe ids stay out of the shopper's reach. */
create table if not exists private.shop_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.shop_orders (id) on delete restrict,
  status text not null default 'new' check (status in ('new', 'held', 'captured', 'released')),
  held_cents integer not null check (held_cents > 0),
  captured_cents integer not null default 0 check (captured_cents between 0 and held_cents),
  stripe_payment_intent_id text unique,
  failure text check (length(failure) <= 200),
  leased_until timestamptz,
  updated_at timestamptz not null default now(),
  check ((status = 'captured') = (captured_cents > 0))
);
create index if not exists shop_payments_open on private.shop_payments (updated_at) where status in ('new', 'held');
create table if not exists private.shop_refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.shop_orders (id) on delete restrict,
  cents integer not null check (cents > 0),
  note text not null check (length(note) between 2 and 300),
  made_by uuid references auth.users (id) on delete set null,
  status text not null default 'new' check (status in ('new', 'pending', 'succeeded', 'failed')),
  attempt integer not null default 1,
  stripe_refund_id text unique,
  failure text check (length(failure) <= 200),
  leased_until timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists shop_refunds_order on private.shop_refunds (order_id);
create index if not exists shop_refunds_open on private.shop_refunds (created_at) where status = 'new';

alter table public.shop_orders enable row level security;
alter table public.shop_order_stores enable row level security;
alter table public.shop_order_items enable row level security;
alter table private.shop_payments enable row level security;
alter table private.shop_refunds enable row level security;
revoke all on table public.shop_orders, public.shop_order_stores, public.shop_order_items, private.shop_payments, private.shop_refunds from public, anon, authenticated;
grant select on table public.shop_orders, public.shop_order_stores, public.shop_order_items to authenticated, service_role;
drop policy if exists "own order or admin" on public.shop_orders;
create policy "own order or admin" on public.shop_orders for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "own order stores or admin" on public.shop_order_stores;
create policy "own order stores or admin" on public.shop_order_stores for select to authenticated
  using (public.is_admin() or exists (select 1 from public.shop_orders o where o.id = order_id and o.user_id = auth.uid()));
drop policy if exists "own order items or admin" on public.shop_order_items;
create policy "own order items or admin" on public.shop_order_items for select to authenticated
  using (public.is_admin() or exists (select 1 from public.shop_orders o where o.id = order_id and o.user_id = auth.uid()));
comment on table public.shop_orders is 'Written only by server functions. A store never sees who ordered or where it goes.';

create or replace function private.shop_setting(p_key text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$ select s.value -> p_key from public.app_settings s where s.key = 'shop' $$;
create or replace function private.shop_int(p_key text)
returns integer
language sql
stable
security definer
set search_path = public
as $$ select (private.shop_setting(p_key) #>> '{}')::integer $$;

/* What's owed for an order as it stands: held before the stores answer, final after. */
create or replace function private.shop_due(o public.shop_orders)
returns integer
language sql
immutable
as $$
  select case
    when o.state in ('placing', 'placed') then o.items_cents + o.tax_cents + o.delivery_cents
    when o.state = 'confirmed' then o.final_items_cents + o.final_tax_cents + o.delivery_cents
    else 0 end;
$$;

-- ── The price ──────────────────────────────────────────────
/*
 * What this cart costs right now, from the stores' own prices. "problem" is null when
 * it can be ordered. p_items: [{"product_id": "...", "qty": 2}].
 */
create or replace function private.price_shop_order(p_user uuid, p_address uuid, p_items jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  a public.addresses;
  v_items integer;
  v_wanted integer;
  v_found integer;
  v_short text;
  v_shut text;
  v_stores integer;
  v_far boolean;
  v_bps integer;
  v_tax integer;
  v_delivery integer := private.shop_int('delivery_cents');
  v_on boolean := coalesce((private.shop_setting('enabled'))::boolean, false) or coalesce(private.shop_setting('testers') ? p_user::text, false);
  v_soon timestamptz := now() + make_interval(mins => private.shop_int('confirm_minutes'));
  v_problem text;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'Send 1 to 50 items' using errcode = '22023', hint = 'items';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_items) i(product_id uuid, qty integer) where i.product_id is null or i.qty is null or i.qty not between 1 and 20)
    or (select count(*) <> count(distinct i.product_id) from jsonb_to_recordset(p_items) i(product_id uuid)) then
    raise exception 'That cart isn''t valid' using errcode = '22023', hint = 'items';
  end if;
  select * into a from public.addresses x where x.id = p_address and x.user_id = p_user;
  if a.id is null then
    raise exception 'Address not found' using errcode = '42501';
  end if;

  select jsonb_array_length(p_items), count(x.id)::integer, coalesce(sum(x.price_cents * i.qty), 0)::integer,
    min(x.name) filter (where x.stock < i.qty),
    min(s.name) filter (where not public.store_open_at(s.id) or not public.store_open_at(s.id, v_soon)),
    count(distinct s.id)::integer
  into v_wanted, v_found, v_items, v_short, v_shut, v_stores
  from jsonb_to_recordset(p_items) i(product_id uuid, qty integer)
  join public.products x on x.id = i.product_id and x.status = 'live' and x.blocked_reason is null
  join public.stores s on s.id = x.store_id and public.store_is_live(s.id);
  -- A flat map is close enough at this size: 69 miles to a degree, less for longitude.
  select coalesce(bool_or(sqrt(((s.lat - t.lat) * 69.0) ^ 2 + ((s.lng - t.lng) * 69.17 * cos(radians(s.lat))) ^ 2) > private.shop_int('max_miles')), false) into v_far
  from (select distinct x.store_id from jsonb_to_recordset(p_items) i(product_id uuid) join public.products x on x.id = i.product_id) q
  join public.stores s on s.id = q.store_id
  cross join (select distinct x.store_id from jsonb_to_recordset(p_items) i(product_id uuid) join public.products x on x.id = i.product_id) r
  join public.stores t on t.id = r.store_id
  where s.id < t.id;
  v_bps := (private.shop_setting('tax_bps') ->> a.zip)::integer;
  v_tax := round(v_items * coalesce(v_bps, 0) / 10000.0);

  v_problem := case
    when not v_on then 'off'
    when a.lat is null or a.lng is null then 'address'
    when not exists (select 1 from public.service_area_zips z where z.zip = a.zip and z.active) or v_bps is null then 'area'
    when public.closed_date_name((now() at time zone 'America/Los_Angeles')::date) is not null then 'closed'
    when v_found < v_wanted then 'gone'
    when v_short is not null then 'stock'
    when v_stores > private.shop_int('max_stores') then 'stores'
    when v_far then 'far'
    when v_shut is not null then 'store_closed'
    when v_items < private.shop_int('minimum_cents') then 'minimum' end;
  return jsonb_build_object('problem', v_problem, 'name', case v_problem when 'stock' then v_short when 'store_closed' then v_shut end,
    'items_cents', v_items, 'delivery_cents', v_delivery, 'tax_cents', case when v_bps is not null then v_tax end, 'tax_bps', v_bps,
    'total_cents', case when v_bps is not null then v_items + v_tax + v_delivery end,
    'minimum_cents', private.shop_int('minimum_cents'), 'confirm_minutes', private.shop_int('confirm_minutes'));
end;
$$;
create or replace function public.quote_shop_order(p_address uuid, p_items jsonb)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$ select private.price_shop_order(auth.uid(), p_address, p_items) $$;

-- ── Ordering (service role, from shop-checkout) ────────────
/* Makes the order at the price they saw, or nothing. The same request is always the same order. */
create or replace function public.open_shop_order(p_user uuid, p_address uuid, p_items jsonb, p_seen_cents integer, p_request uuid, p_instructions text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  a public.addresses;
  q jsonb;
begin
  perform private.server_only();
  perform pg_advisory_xact_lock(hashtextextended('open_shop_order:' || p_user::text, 0));
  select * into o from public.shop_orders where user_id = p_user and client_request_id = p_request;
  if o.id is null then
    if exists (select 1 from public.profiles p where p.id = p_user and p.deletion_pending_at is not null) then
      raise exception 'This account is being deleted' using errcode = 'P0001', hint = 'deleting';
    end if;
    if public.booking_blocked_for(p_user) then
      raise exception 'Your last order still needs a payment' using errcode = 'P0001', hint = 'unpaid';
    end if;
    q := private.price_shop_order(p_user, p_address, p_items);
    if q ->> 'problem' is not null then
      raise exception 'This cart can''t be ordered' using errcode = 'P0001', hint = q ->> 'problem', detail = coalesce(q ->> 'name', '');
    end if;
    if (q ->> 'total_cents')::integer is distinct from p_seen_cents then
      raise exception 'The price changed' using errcode = 'P0001', hint = 'price';
    end if;
    select * into a from public.addresses where id = p_address;
    insert into public.shop_orders (user_id, client_request_id, line1, line2, city, zip, lat, lng, instructions, items_cents, delivery_cents, tax_bps, tax_cents)
    values (p_user, p_request, a.line1, a.line2, a.city, a.zip, a.lat, a.lng, nullif(left(btrim(coalesce(p_instructions, '')), 300), ''),
      (q ->> 'items_cents')::integer, (q ->> 'delivery_cents')::integer, (q ->> 'tax_bps')::integer, (q ->> 'tax_cents')::integer) returning * into o;
    insert into public.shop_order_stores (order_id, store_id, store_name)
    select distinct o.id, s.id, s.name from jsonb_to_recordset(p_items) i(product_id uuid) join public.products x on x.id = i.product_id join public.stores s on s.id = x.store_id;
    insert into public.shop_order_items (order_id, store_id, product_id, name, price_cents, qty)
    select o.id, x.store_id, x.id, x.name, x.price_cents, i.qty from jsonb_to_recordset(p_items) i(product_id uuid, qty integer) join public.products x on x.id = i.product_id;
    insert into private.shop_payments (order_id, held_cents) values (o.id, private.shop_due(o));
  end if;
  return (select jsonb_build_object('order_id', o.id, 'state', o.state, 'payment_id', p.id, 'held_cents', p.held_cents, 'intent_id', p.stripe_payment_intent_id) from private.shop_payments p where p.order_id = o.id);
end;
$$;

create or replace function public.attach_shop_payment(p_payment uuid, p_intent text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  update private.shop_payments set stripe_payment_intent_id = p_intent, updated_at = now()
  where id = p_payment and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);
  if not found then
    raise exception 'That order already has a payment' using errcode = 'P0001';
  end if;
end;
$$;
/* The payment for one of their own orders. */
create or replace function public.shop_payment_intent(p_user uuid, p_order uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  return (select p.stripe_payment_intent_id from private.shop_payments p join public.shop_orders o on o.id = p.order_id where o.id = p_order and o.user_id = p_user);
end;
$$;

create or replace function private.tell_store(p_order uuid, p_store uuid, p_title text, p_body text, p_key text)
returns void
language sql
security definer
set search_path = public
as $$
  select private.tell(m.user_id, p_title, p_body, '/notifications', p_key || '-' || p_order || '-' || p_store || '-' || m.user_id)
  from public.stores s join public.partner_members m on m.partner_id = s.partner_id where s.id = p_store;
$$;

/* Puts back what was taken off a store's count, once. */
create or replace function private.restock_shop_items(p_order uuid, p_store uuid default null)
returns void
language sql
security definer
set search_path = public
as $$
  with back as (
    update public.shop_order_items i set counted = false where i.order_id = p_order and i.counted and (p_store is null or i.store_id = p_store) returning i.product_id, i.qty
  )
  update public.products x set stock = least(100000, x.stock + b.qty) from back b where x.id = b.product_id and x.stock is not null;
$$;

/*
 * Stripe says the money is held. The stores hear about it here and nowhere else. If the
 * shopper canceled in the meantime, the hold is written down and given back.
 */
create or replace function public.shop_hold_placed(p_intent text, p_amount integer)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  p private.shop_payments;
  s record;
begin
  perform private.server_only();
  select x.* into o from public.shop_orders x join private.shop_payments y on y.order_id = x.id where y.stripe_payment_intent_id = p_intent for update of x;
  if o.id is null then
    raise exception 'No order has that hold' using errcode = '22023';
  end if;
  select * into p from private.shop_payments where order_id = o.id for update;
  if p_amount is distinct from p.held_cents then
    raise exception 'The hold is for a different amount' using errcode = 'P0001', hint = 'amount';
  end if;
  if p.status = 'new' then
    update private.shop_payments set status = 'held', updated_at = now() where id = p.id;
  end if;
  if o.state <> 'placing' or p.status not in ('new', 'held') then
    return o.state;
  end if;
  update public.shop_orders set state = 'placed', placed_at = now(), confirm_by = now() + make_interval(mins => private.shop_int('confirm_minutes')) where id = o.id;
  -- Two people can want the last one. Then the count is left alone, and the store has the final word.
  with sold as (
    update public.products x set stock = x.stock - i.qty from public.shop_order_items i
    where i.order_id = o.id and x.id = i.product_id and x.stock >= i.qty returning x.id
  )
  update public.shop_order_items i set counted = true from sold where i.order_id = o.id and i.product_id = sold.id;
  for s in select store_id, (select sum(i.qty) from public.shop_order_items i where i.order_id = o.id and i.store_id = t.store_id) as n from public.shop_order_stores t where t.order_id = o.id loop
    perform private.tell_store(o.id, s.store_id, 'New order', s.n || case when s.n = 1 then ' item' else ' items' end || ' to confirm in the next ' || private.shop_int('confirm_minutes') || ' minutes.', 'shop-new');
  end loop;
  return 'placed';
end;
$$;

-- ── The store's answer ─────────────────────────────────────
/* Settles what's coming, once every store has answered. The caller holds the order's lock. */
create or replace function private.close_shop_order(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  v_items integer;
  v_missing integer;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if o.state <> 'placed' or exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.state = 'waiting') then
    return;
  end if;
  select coalesce(sum(i.price_cents * i.confirmed_qty), 0), sum(i.qty - i.confirmed_qty) into v_items, v_missing from public.shop_order_items i where i.order_id = p_order;
  if v_items = 0 then
    update public.shop_orders set state = 'canceled', end_reason = 'stores', closed_at = now() where id = p_order;
    perform private.tell(o.user_id, 'Your order is canceled', 'The store doesn''t have what you picked. You weren''t charged.', '/shop/order/' || p_order, 'shop-none-' || p_order) where o.user_id is not null;
    return;
  end if;
  update public.shop_orders set state = 'confirmed', closed_at = now(), final_items_cents = v_items, final_tax_cents = round(v_items * o.tax_bps / 10000.0) where id = p_order;
  perform private.tell(o.user_id, 'Your order is confirmed',
    case when v_missing = 0 then 'Everything you picked is coming.' when v_missing = 1 then 'One item is out, so you won''t pay for it.' else v_missing || ' items are out, so you won''t pay for them.' end,
    '/shop/order/' || p_order, 'shop-confirmed-' || p_order) where o.user_id is not null;
end;
$$;

/* p_items: [{"id": "...", "qty": 1}], what the store has. Anything left out counts as none. */
create or replace function public.answer_shop_order(p_order uuid, p_store uuid, p_items jsonb)
returns text
language plpgsql
security definer
set search_path = public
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
  update public.shop_order_items i set confirmed_qty = coalesce((select x.qty from jsonb_to_recordset(p_items) x(id uuid, qty integer) where x.id = i.id), 0)
  where i.order_id = p_order and i.store_id = p_store;
  select sum(i.confirmed_qty) into v_have from public.shop_order_items i where i.order_id = p_order and i.store_id = p_store;
  update public.shop_order_stores set state = case when v_have > 0 then 'confirmed' else 'declined' end, answered_at = now(), answered_by = auth.uid()
  where order_id = p_order and store_id = p_store returning * into t;
  perform private.close_shop_order(p_order);
  return t.state;
end;
$$;

/* A store's orders: what to pack, and by when. Never who it's for. */
create or replace function public.store_orders(p_store uuid)
returns table (order_id uuid, state text, order_state text, confirm_by timestamptz, placed_at timestamptz, items jsonb)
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
     from public.shop_order_items i where i.order_id = o.id and i.store_id = p_store)
  from public.shop_order_stores t join public.shop_orders o on o.id = t.order_id
  where t.store_id = p_store and o.placed_at is not null
  order by (t.state = 'waiting' and o.state = 'placed') desc, o.placed_at desc limit 100;
end;
$$;

/* Free until a store has packed something. */
create or replace function public.cancel_shop_order(p_order uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  s record;
begin
  select * into o from public.shop_orders where id = p_order and user_id = auth.uid() for update;
  if o.id is null then
    raise exception 'That order is gone' using errcode = '42501';
  end if;
  if o.state in ('canceled', 'expired') then
    return o.state;
  end if;
  if o.state = 'confirmed' or exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.state = 'confirmed') then
    raise exception 'A store has already packed this. Call us and we''ll help.' using errcode = 'P0001', hint = 'packed';
  end if;
  update public.shop_orders set state = 'canceled', end_reason = 'customer', closed_at = now() where id = p_order;
  perform private.restock_shop_items(p_order);
  for s in select store_id from public.shop_order_stores where order_id = p_order and o.state = 'placed' and state = 'waiting' loop
    perform private.tell_store(p_order, s.store_id, 'Order canceled', 'The customer canceled. There''s nothing to pack.', 'shop-canceled');
  end loop;
  return 'canceled';
end;
$$;

-- ── The money (service role, from settle-shop-orders) ──────
/*
 * What has to be done at Stripe right now, a few at a time. Each row is leased for two
 * minutes, so two runs can't both work on it.
 */
create or replace function public.claim_shop_payments(p_limit integer default 20)
returns table (action text, id uuid, order_id uuid, intent_id text, cents integer, attempt integer)
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.server_only();
  return query
  update private.shop_payments p set leased_until = now() + interval '2 minutes'
  from public.shop_orders o
  where o.id = p.order_id and p.id in (
    select x.id from private.shop_payments x join public.shop_orders y on y.id = x.order_id
    where x.stripe_payment_intent_id is not null and (x.leased_until is null or x.leased_until <= now())
      and ((y.state = 'confirmed' and x.status = 'held') or (y.state in ('canceled', 'expired') and x.status in ('new', 'held')))
    order by x.updated_at limit p_limit for update of x skip locked)
  returning case when o.state = 'confirmed' then 'capture' else 'cancel' end, p.id, p.order_id, p.stripe_payment_intent_id, private.shop_due(o), 1;
  return query
  update private.shop_refunds r set leased_until = now() + interval '2 minutes'
  from private.shop_payments p
  where p.order_id = r.order_id and p.status = 'captured' and r.id in (
    select x.id from private.shop_refunds x where x.status = 'new' and (x.leased_until is null or x.leased_until <= now()) order by x.created_at limit p_limit for update skip locked)
  returning 'refund'::text, r.id, r.order_id, p.stripe_payment_intent_id, r.cents, r.attempt;
end;
$$;

/* Money really taken, from our own call or from Stripe's webhook. Whichever is second changes nothing. */
create or replace function public.shop_payment_captured(p_intent text, p_captured integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  p private.shop_payments;
begin
  perform private.server_only();
  select x.* into o from public.shop_orders x join private.shop_payments y on y.order_id = x.id where y.stripe_payment_intent_id = p_intent for update of x;
  if o.id is null then
    raise exception 'No order has that payment' using errcode = '22023';
  end if;
  select * into p from private.shop_payments where order_id = o.id for update;
  if p_captured is distinct from (case when p.status = 'captured' then p.captured_cents else private.shop_due(o) end) or o.state <> 'confirmed' then
    raise exception 'Stripe took a different amount than we asked for' using errcode = 'P0001', hint = 'amount';
  end if;
  update private.shop_payments set status = 'captured', captured_cents = p_captured, failure = null, leased_until = null, updated_at = now() where id = p.id and status <> 'captured';
end;
$$;

/* The hold is gone. Expected for a canceled order. For a confirmed one, nobody has paid, so nothing should go out. */
create or replace function public.shop_payment_released(p_payment uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  s record;
begin
  perform private.server_only();
  select x.* into o from public.shop_orders x join private.shop_payments y on y.order_id = x.id where y.id = p_payment for update of x;
  update private.shop_payments set status = 'released', failure = left(p_reason, 200), leased_until = null, updated_at = now() where id = p_payment and status in ('new', 'held');
  if not found or o.state <> 'confirmed' then
    return;
  end if;
  update public.shop_orders set state = 'canceled', end_reason = 'payment', closed_at = now() where id = o.id;
  perform private.restock_shop_items(o.id);
  perform private.tell(o.user_id, 'Your order is canceled', 'Your card didn''t go through, so nothing was charged. You can order again.', '/shop/order/' || o.id, 'shop-unpaid-' || o.id) where o.user_id is not null;
  for s in select store_id from public.shop_order_stores where order_id = o.id and state = 'confirmed' loop
    perform private.tell_store(o.id, s.store_id, 'Order canceled', 'The payment didn''t go through. Please put it back.', 'shop-unpaid');
  end loop;
end;
$$;

/* Something was missing or wrong after they paid. Gives back those items and their tax, and the delivery when nothing is left. */
create or replace function public.refund_shop_items(p_order uuid, p_items jsonb, p_note text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  p private.shop_payments;
  v_kept integer;
  v_back integer;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can refund' using errcode = '42501';
  end if;
  select * into o from public.shop_orders where id = p_order for update;
  select * into p from private.shop_payments where order_id = p_order for update;
  if o.state is distinct from 'confirmed' or p.status <> 'captured' then
    raise exception 'There''s nothing to refund yet' using errcode = 'P0001', hint = 'unpaid';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0
    or exists (select 1 from jsonb_to_recordset(p_items) x(id uuid, qty integer) left join public.shop_order_items i on i.id = x.id and i.order_id = p_order
               where i.id is null or x.qty is null or x.qty < 1 or x.qty > i.confirmed_qty - i.refunded_qty)
    or (select count(*) <> count(distinct x.id) from jsonb_to_recordset(p_items) x(id uuid)) then
    raise exception 'Those items can''t be refunded' using errcode = '22023', hint = 'items';
  end if;
  update public.shop_order_items i set refunded_qty = i.refunded_qty + x.qty from jsonb_to_recordset(p_items) x(id uuid, qty integer) where i.id = x.id and i.order_id = p_order;
  select coalesce(sum(i.price_cents * (i.confirmed_qty - i.refunded_qty)), 0) into v_kept from public.shop_order_items i where i.order_id = p_order;
  -- What should be left with us, against what is. Rounding can't build up over several refunds.
  v_back := p.captured_cents - coalesce((select sum(r.cents) from private.shop_refunds r where r.order_id = p_order), 0)
    - case when v_kept = 0 then 0 else v_kept + round(v_kept * o.tax_bps / 10000.0) + o.delivery_cents end;
  insert into private.shop_refunds (order_id, cents, note, made_by) values (p_order, v_back, btrim(p_note), auth.uid());
  return v_back;
end;
$$;
create or replace function public.finish_shop_refund(p_refund uuid, p_attempt integer, p_status text, p_stripe_id text, p_failure text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r private.shop_refunds;
begin
  perform private.server_only();
  select * into r from private.shop_refunds where id = p_refund for update;
  -- An old attempt, or an answer that's already final. A refund that went through can still fail later at the bank.
  if r.id is null or p_attempt is distinct from r.attempt or r.status = 'failed' or (r.status = 'succeeded' and p_status <> 'failed') then
    return;
  end if;
  update private.shop_refunds set status = p_status, stripe_refund_id = coalesce(p_stripe_id, stripe_refund_id), failure = left(p_failure, 200), leased_until = null where id = p_refund;
  if p_status = 'failed' then
    perform public.record_open_backend_error('shop-refund', 'A store order refund did not go through');
  elsif r.status = 'new' then
    perform private.tell(o.user_id, 'A refund is on its way', '$' || to_char(r.cents / 100.0, 'FM999990.00') || ' is going back to your card.', '/shop/order/' || o.id, 'shop-refund-' || r.id)
    from public.shop_orders o where o.id = r.order_id and o.user_id is not null;
  end if;
end;
$$;
/* After one failed. Stripe is asked again, under a new number. */
create or replace function public.retry_shop_refund(p_refund uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can refund' using errcode = '42501';
  end if;
  update private.shop_refunds set status = 'new', attempt = attempt + 1, stripe_refund_id = null, failure = null where id = p_refund and status = 'failed';
end;
$$;

/* What they paid and got back. No Stripe ids. */
create or replace function public.shop_receipt(p_order uuid)
returns table (kind text, status text, cents integer, at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  with mine as (select o.id from public.shop_orders o where o.id = p_order and (o.user_id = auth.uid() or public.is_admin()))
  select 'payment', p.status, case when p.status = 'captured' then p.captured_cents else p.held_cents end, p.updated_at from private.shop_payments p join mine on mine.id = p.order_id
  union all
  select 'refund', r.status, r.cents, r.created_at from private.shop_refunds r join mine on mine.id = r.order_id
  order by 1, 4;
$$;

/* Every minute: ends what ran out of time, then calls settle-shop-orders if there's money to move. */
create or replace function public.shop_orders_tick()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_url text;
  v_secret text;
  v_body jsonb;
begin
  for r in select o.id from public.shop_orders o where o.state = 'placed' and o.confirm_by <= now() order by o.confirm_by limit 50 for update skip locked loop
    update public.shop_order_items i set confirmed_qty = 0 from public.shop_order_stores t where i.order_id = r.id and t.order_id = r.id and t.store_id = i.store_id and t.state = 'waiting';
    perform private.restock_shop_items(r.id, t.store_id) from public.shop_order_stores t where t.order_id = r.id and t.state = 'waiting';
    update public.shop_order_stores set state = 'missed', answered_at = now() where order_id = r.id and state = 'waiting';
    perform private.close_shop_order(r.id);
  end loop;
  -- The card was never finished.
  update public.shop_orders o set state = 'expired', end_reason = 'unpaid', closed_at = now() where o.state = 'placing' and o.created_at < now() - interval '30 minutes';
  update private.shop_payments p set status = 'released', failure = 'never placed', updated_at = now() from public.shop_orders o
  where o.id = p.order_id and p.status = 'new' and p.stripe_payment_intent_id is null and o.state in ('canceled', 'expired') and o.created_at < now() - interval '30 minutes';

  if not exists (select 1 from private.shop_payments p join public.shop_orders o on o.id = p.order_id where p.stripe_payment_intent_id is not null and (p.leased_until is null or p.leased_until <= now())
      and ((o.state = 'confirmed' and p.status = 'held') or (o.state in ('canceled', 'expired') and p.status in ('new', 'held'))))
    and not exists (select 1 from private.shop_refunds f where f.status = 'new' and (f.leased_until is null or f.leased_until <= now())) then
    return 'nothing';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'shop_orders_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'shop_orders_secret' limit 1;
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    perform public.record_open_backend_error('shop-orders', 'Store orders have money waiting, but shop_orders_url or shop_orders_secret is not set');
    return 'not set up';
  end if;
  v_body := jsonb_build_object('requested_at', floor(extract(epoch from clock_timestamp()))::bigint);
  perform net.http_post(url := v_url, body := v_body, timeout_milliseconds := 60000,
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-job-signature', encode(extensions.hmac(convert_to(v_body::text, 'UTF8'), convert_to(v_secret, 'UTF8'), 'sha256'), 'hex')));
  return 'posted';
end;
$$;

-- ── Leaving ────────────────────────────────────────────────
/* An account can't be deleted while a store order still has money to settle. */
create or replace function private.shop_order_open(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.shop_orders o join private.shop_payments p on p.order_id = o.id
    where o.user_id = p_user and (o.state = 'placed' or (o.state = 'confirmed' and p.status <> 'captured') or p.status = 'held'
      or exists (select 1 from private.shop_refunds r where r.order_id = o.id and r.status = 'new'))
  );
$$;
do $$
declare
  v_src text;
  v_new text;
begin
  select pg_get_functiondef('public.account_deletion_block_reason(uuid)'::regprocedure) into v_src;
  v_new := replace(v_src, E'      and status not in (''delivered'', ''canceled'')\n  ) then', E'      and status not in (''delivered'', ''canceled'')\n  ) or private.shop_order_open(p_user) then');
  if position('private.shop_order_open' in v_src) > 0 then
    return;
  end if;
  if v_new = v_src then
    raise exception 'account_deletion_block_reason() is not the version this migration knows';
  end if;
  execute v_new;
end;
$$;
/* Someone who left: the sale stays for the books. Where they live doesn't. */
create or replace function private.forget_shop_address()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.line1 := null; new.line2 := null; new.city := null; new.lat := null; new.lng := null; new.instructions := null;
  return new;
end;
$$;
drop trigger if exists shop_orders_forget on public.shop_orders;
create trigger shop_orders_forget before update of user_id on public.shop_orders for each row when (new.user_id is null and old.user_id is not null) execute function private.forget_shop_address();

do $$
declare
  f text;
begin
  foreach f in array array['private.shop_setting(text)', 'private.shop_int(text)', 'private.shop_due(public.shop_orders)', 'private.price_shop_order(uuid, uuid, jsonb)', 'private.tell_store(uuid, uuid, text, text, text)',
    'private.restock_shop_items(uuid, uuid)', 'private.close_shop_order(uuid)', 'private.shop_order_open(uuid)', 'private.forget_shop_address()',
    'public.quote_shop_order(uuid, jsonb)', 'public.open_shop_order(uuid, uuid, jsonb, integer, uuid, text)', 'public.attach_shop_payment(uuid, text)', 'public.shop_payment_intent(uuid, uuid)',
    'public.shop_hold_placed(text, integer)', 'public.answer_shop_order(uuid, uuid, jsonb)', 'public.store_orders(uuid)', 'public.cancel_shop_order(uuid)', 'public.claim_shop_payments(integer)',
    'public.shop_payment_captured(text, integer)', 'public.shop_payment_released(uuid, text)', 'public.refund_shop_items(uuid, jsonb, text)', 'public.finish_shop_refund(uuid, integer, text, text, text)',
    'public.retry_shop_refund(uuid)', 'public.shop_receipt(uuid)', 'public.shop_orders_tick()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['quote_shop_order(uuid, jsonb)', 'answer_shop_order(uuid, uuid, jsonb)', 'store_orders(uuid)', 'cancel_shop_order(uuid)', 'refund_shop_items(uuid, jsonb, text)',
    'retry_shop_refund(uuid)', 'shop_receipt(uuid)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['open_shop_order(uuid, uuid, jsonb, integer, uuid, text)', 'attach_shop_payment(uuid, text)', 'shop_payment_intent(uuid, uuid)', 'shop_hold_placed(text, integer)',
    'claim_shop_payments(integer)', 'shop_payment_captured(text, integer)', 'shop_payment_released(uuid, text)', 'finish_shop_refund(uuid, integer, text, text, text)', 'shop_orders_tick()'] loop
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron is not installed. Store orders will not be settled on their own.';
    return;
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'shop-orders';
  perform cron.schedule('shop-orders', '* * * * *', 'select public.shop_orders_tick()');
end;
$$;
