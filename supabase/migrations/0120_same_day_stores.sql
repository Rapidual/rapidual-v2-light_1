-- Same-Day Stores: big retailers, bought for the customer with the customer's money.
--
-- The customer's card is held first. Until Stripe says it is, the order isn't in the
-- ops queue and nobody can start it. Ops then checks the retailer's total against the
-- hold, places a store pickup order at the branch routing picked, and logs the receipt.
-- The charge is that receipt plus the delivery fee, never more than the hold. A driver
-- is sent only after the money is taken.
--
-- This adds to the store order engine (0064, 0067, 0086). Holds, captures, refunds, the
-- Stripe webhook, driver stops and tracking are the ones already there. Local stores
-- keep working as they did.
--
-- Off until:
--   update public.app_settings set value = value || '{"enabled": true}' where key = 'same_day';
-- Until then only the user ids in "testers" can order.
--
-- 0118 is held by an open pull request. Apply after 0119. Safe to run twice.
-- Rollback: supabase/rollbacks/0120_same_day_stores.sql

insert into public.app_settings (key, value) values ('same_day', jsonb_build_object(
  'enabled', false, 'testers', '[]'::jsonb, 'show_retailer_logos', true,
  'order_from', '08:00', 'cutoff', '16:00',
  'minimum_cents', 1500, 'cap_cents', 25000, 'max_retailers', 2,
  'delivery_cents', 599, 'bundle_cents', 399, 'bundle_detour_miles', 2,
  -- An estimate. The receipt has the real tax, and that's what's charged.
  'estimate_tax_bps', 775, 'buffer_bps', 1500, 'buffer_min_cents', 500,
  'ops_minutes', 90, 'answer_minutes', 20, 'hold_days', 5
)) on conflict (key) do nothing;

create or replace function private.same_day(p_key text)
returns jsonb language sql stable security definer set search_path = public
as $$ select s.value -> p_key from public.app_settings s where s.key = 'same_day' $$;
create or replace function private.same_day_int(p_key text)
returns integer language sql stable security definer set search_path = public
as $$ select (private.same_day(p_key) #>> '{}')::numeric::integer $$;
create or replace function private.same_day_on(p_user uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((private.same_day('enabled'))::boolean, false) or coalesce(private.same_day('testers') ? p_user::text, false) $$;
create or replace function private.oc_now()
returns timestamp language sql stable
as $$ select now() at time zone 'America/Los_Angeles' $$;

-- ── Retailers, their branches, and what we'll buy ──────────
create table if not exists public.chains (
  id text primary key check (id ~ '^[a-z_]{2,30}$'),
  name text not null check (length(name) between 2 and 60),
  category text not null check (length(category) between 2 and 40),
  sort integer not null default 100,
  status text not null default 'draft' check (status in ('draft', 'live', 'paused')),
  -- A file in the retail-assets bucket, and where it came from. The founder put logos on for the MVP (Dec 26, 2026); the note is there for when Apple or a retailer asks.
  logo_path text check (logo_path ~ '^logos/[a-z0-9_-]+[.](png|jpg|webp)$'),
  logo_rights text check (length(logo_rights) between 5 and 300),
  -- What the driver does at pickup.
  pickup_help text check (length(pickup_help) <= 300),
  created_at timestamptz not null default now()
);
insert into public.chains (id, name, category, sort) values
  ('target', 'Target', 'Everyday', 1), ('cvs', 'CVS', 'Health', 2), ('sephora', 'Sephora', 'Beauty', 3),
  ('best_buy', 'Best Buy', 'Tech', 4), ('home_depot', 'The Home Depot', 'Home', 5), ('dicks', 'Dick''s Sporting Goods', 'Sports', 6)
on conflict (id) do nothing;

-- A branch is a store the driver can be sent to, so it's a row in stores, with a chain where a local store has a partner.
alter table public.stores alter column partner_id drop not null;
alter table public.stores add column if not exists chain_id text references public.chains (id) on delete restrict;
alter table public.stores add column if not exists source_url text check (source_url ~ '^https://[^[:space:]]+$' and length(source_url) <= 400);
-- Somebody checked the address and the hours against the retailer. Without it a branch can't go live.
alter table public.stores add column if not exists confirmed_at timestamptz;
alter table public.stores add column if not exists confirmed_by uuid references auth.users (id) on delete set null;
alter table public.stores drop constraint if exists stores_one_owner;
alter table public.stores add constraint stores_one_owner check ((partner_id is null) <> (chain_id is null));
alter table public.stores drop constraint if exists stores_branch_confirmed;
alter table public.stores add constraint stores_branch_confirmed check (chain_id is null or status <> 'live' or confirmed_at is not null);
create index if not exists stores_chain on public.stores (chain_id) where chain_id is not null;
create unique index if not exists stores_chain_address on public.stores (chain_id, lower(line1), zip) where chain_id is not null;

create table if not exists public.chain_items (
  id uuid primary key default gen_random_uuid(),
  chain_id text not null references public.chains (id) on delete cascade,
  sku text not null check (length(sku) between 1 and 60),
  name text not null check (length(name) between 2 and 120),
  -- Size, count, color or shade: what tells it from the one next to it.
  detail text check (length(detail) <= 80),
  category text not null default 'Popular' check (length(category) between 2 and 40),
  price_cents integer not null check (price_cents between 50 and 25000),
  image_path text check (image_path ~ '^items/[a-z_]+/[A-Za-z0-9_-]+[.](png|jpg|webp)$'),
  image_rights text check (length(image_rights) between 5 and 300),
  product_url text not null check (product_url ~ '^https://[^[:space:]]+$' and length(product_url) <= 500),
  max_qty integer not null default 4 check (max_qty between 1 and 12),
  otc boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'live', 'hidden')),
  price_checked_on date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chain_id, sku),
  -- No photo, no sale. This is why a customer never sees an empty tile.
  constraint chain_items_photo check (status <> 'live' or image_path is not null)
);
create index if not exists chain_items_live on public.chain_items (chain_id, category) where status = 'live';
create index if not exists chain_items_search on public.chain_items using gin (lower(name) extensions.gin_trgm_ops) where status = 'live';

create table if not exists public.pharmacy_waitlist (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function private.chain_shown(p_chain text)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.chains c where c.id = p_chain and c.status = 'live'
    and exists (select 1 from public.stores s where s.chain_id = c.id and s.status = 'live')
    and exists (select 1 from public.chain_items i where i.chain_id = c.id and i.status = 'live'));
$$;
create or replace function public.can_see_chain(p_chain text)
returns boolean language sql stable security definer set search_path = public
as $$ select public.is_admin() or (private.same_day_on(auth.uid()) and private.chain_shown(p_chain)) $$;

alter table public.chains enable row level security;
alter table public.chain_items enable row level security;
alter table public.pharmacy_waitlist enable row level security;
revoke all on table public.chains, public.chain_items, public.pharmacy_waitlist from public, anon, authenticated;
grant select on table public.chains, public.chain_items, public.pharmacy_waitlist to authenticated;
grant all on table public.chains, public.chain_items, public.pharmacy_waitlist to service_role;
drop policy if exists "shown or admin" on public.chains;
create policy "shown or admin" on public.chains for select to authenticated using (public.can_see_chain(id));
drop policy if exists "live or admin" on public.chain_items;
create policy "live or admin" on public.chain_items for select to authenticated using (public.is_admin() or (status = 'live' and public.can_see_chain(chain_id)));
drop policy if exists "own place or admin" on public.pharmacy_waitlist;
create policy "own place or admin" on public.pharmacy_waitlist for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- Logos and product photos are public, because shoppers see them. Receipts aren't.
insert into storage.buckets (id, name, public) values ('retail-assets', 'retail-assets', true), ('retail-receipts', 'retail-receipts', false) on conflict (id) do nothing;
do $$
begin
  if (select count(*) from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name in ('file_size_limit', 'allowed_mime_types')) = 2 then
    execute $q$update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'] where id in ('retail-assets', 'retail-receipts')$q$;
  end if;
end $$;
drop policy if exists "admins add retail files" on storage.objects;
create policy "admins add retail files" on storage.objects for insert to authenticated with check (bucket_id in ('retail-assets', 'retail-receipts') and public.is_admin());
drop policy if exists "admins replace retail files" on storage.objects;
create policy "admins replace retail files" on storage.objects for update to authenticated using (bucket_id = 'retail-assets' and public.is_admin()) with check (bucket_id = 'retail-assets' and public.is_admin());
drop policy if exists "admins read receipts" on storage.objects;
create policy "admins read receipts" on storage.objects for select to authenticated using (bucket_id in ('retail-assets', 'retail-receipts') and public.is_admin());

-- ── The order ──────────────────────────────────────────────
alter table public.shop_orders add column if not exists kind text not null default 'local';
alter table public.shop_orders drop constraint if exists shop_orders_kind;
alter table public.shop_orders add constraint shop_orders_kind check (kind in ('local', 'same_day'));
alter table public.shop_orders add column if not exists buffer_cents integer not null default 0 check (buffer_cents >= 0);
alter table public.shop_orders add column if not exists deliver_on date;
-- The laundry it rides with, and what was paid for that ride.
alter table public.shop_orders add column if not exists laundry_order_id uuid references public.orders (id) on delete set null;
alter table public.shop_orders add column if not exists gate_code text check (length(gate_code) <= 40);
alter table public.shop_orders add column if not exists handoff text check (handoff in ('door', 'doorman', 'hand'));
alter table public.shop_orders add column if not exists ops_started_at timestamptz;
alter table public.shop_orders add column if not exists ops_by uuid references auth.users (id) on delete set null;
alter table public.shop_orders drop constraint if exists shop_orders_check;
alter table public.shop_orders add constraint shop_orders_check check (
  case when kind = 'same_day' then coalesce(final_items_cents, 0) + coalesce(final_tax_cents, 0) <= items_cents + tax_cents + buffer_cents
  else coalesce(final_items_cents, 0) <= items_cents and coalesce(final_tax_cents, 0) <= tax_cents end);
alter table public.shop_orders drop constraint if exists shop_orders_end_reason_check;
alter table public.shop_orders add constraint shop_orders_end_reason_check check (end_reason in ('customer', 'stores', 'payment', 'unpaid', 'late'));
create index if not exists shop_orders_same_day on public.shop_orders (state, deliver_on) where kind = 'same_day';

alter table public.shop_order_stores add column if not exists cleared_cents integer check (cleared_cents > 0);
alter table public.shop_order_stores add column if not exists cleared_at timestamptz;
alter table public.shop_order_stores add column if not exists pickup_number text check (length(pickup_number) between 2 and 60);
alter table public.shop_order_stores add column if not exists pickup_name text check (length(pickup_name) between 2 and 80);
alter table public.shop_order_stores add column if not exists receipt_cents integer check (receipt_cents >= 0);
alter table public.shop_order_stores add column if not exists receipt_tax_cents integer check (receipt_tax_cents >= 0);
alter table public.shop_order_stores add column if not exists receipt_path text check (receipt_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]+[.](jpg|png|webp)$');
alter table public.shop_order_stores add column if not exists ready_at timestamptz;
alter table public.shop_order_items add column if not exists chain_item_id uuid references public.chain_items (id) on delete set null;
alter table public.shop_order_items add column if not exists detail text;
alter table public.shop_order_items add column if not exists image_path text;
-- What the receipt says for this line, before tax.
alter table public.shop_order_items add column if not exists line_cents integer check (line_cents >= 0);
create index if not exists shop_order_items_chain_item on public.shop_order_items (chain_item_id) where chain_item_id is not null;
-- True only when Stripe said it was real money. A test hold must never buy anything.
alter table private.shop_payments add column if not exists live_money boolean not null default false;

/* One item is out, and this is offered in its place. One open question for an item at a time. */
create table if not exists public.shop_swap_offers (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.shop_orders (id) on delete cascade,
  item_id uuid not null references public.shop_order_items (id) on delete cascade,
  chain_item_id uuid references public.chain_items (id) on delete set null,
  name text not null, detail text, image_path text,
  price_cents integer not null check (price_cents > 0),
  qty integer not null check (qty between 1 and 12),
  status text not null default 'asked' check (status in ('asked', 'approved', 'skipped', 'expired')),
  answer_by timestamptz not null,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists shop_swap_offers_open on public.shop_swap_offers (item_id) where status in ('asked', 'approved');
create index if not exists shop_swap_offers_order on public.shop_swap_offers (order_id);
alter table public.shop_swap_offers enable row level security;
revoke all on table public.shop_swap_offers from public, anon, authenticated;
grant select on table public.shop_swap_offers to authenticated;
grant all on table public.shop_swap_offers to service_role;
drop policy if exists "own offers or admin" on public.shop_swap_offers;
create policy "own offers or admin" on public.shop_swap_offers for select to authenticated
  using (public.is_admin() or exists (select 1 from public.shop_orders o where o.id = order_id and o.user_id = auth.uid()));

/* What's held before the receipt, and owed after. The buffer is zero for local stores. */
create or replace function private.shop_due(o public.shop_orders)
returns integer language sql immutable
as $$
  select case
    when o.state in ('placing', 'placed') then o.items_cents + o.tax_cents + o.delivery_cents + o.buffer_cents
    when o.state = 'confirmed' then o.final_items_cents + o.final_tax_cents + o.delivery_cents
    else 0 end;
$$;

-- ── Where it's bought, and the laundry run ─────────────────
/* Miles between two points on a flat map. Close enough at this size, and never shown to a customer. */
create or replace function private.flat_miles(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision)
returns double precision language sql immutable
as $$ select sqrt(((a_lat - b_lat) * 69.0) ^ 2 + ((a_lng - b_lng) * 69.17 * cos(radians(a_lat))) ^ 2) $$;

/*
 * How far a branch is out of the way of a laundry stop: the least a van adds by going there on
 * the way in. The way in is the stop before it on that driver's day, or WashHQ.
 */
create or replace function private.branch_detour(p_store uuid, p_stop uuid)
returns double precision language sql stable security definer set search_path = public
as $$
  with d as (select * from public.stops where id = p_stop), b as (select lat, lng from public.stores where id = p_store),
  legs as (
    select x.lat as a_lat, x.lng as a_lng, coalesce(lead(x.lat) over w, d.lat) as z_lat, coalesce(lead(x.lng) over w, d.lng) as z_lng
    from public.stops x, d where d.assigned_driver_id is not null and x.assigned_driver_id = d.assigned_driver_id and x.service_date = d.service_date
      and x.lat is not null and x.status in ('pending', 'enroute') and (x.seq < d.seq or x.id = d.id)
    window w as (order by x.seq, x.id)
    union all select h.lat, h.lng, d.lat, d.lng from public.depots h, d
  )
  select min(private.flat_miles(l.a_lat, l.a_lng, b.lat, b.lng) + private.flat_miles(b.lat, b.lng, l.z_lat, l.z_lng) - private.flat_miles(l.a_lat, l.a_lng, l.z_lat, l.z_lng)) from legs l, b;
$$;

/* Their next laundry stop in the next three days, while it can still take something along. A card hold doesn't last much longer. */
create or replace function private.next_laundry_stop(p_user uuid)
returns public.stops language sql stable security definer set search_path = public
as $$
  select s.* from public.stops s join public.orders o on o.id = s.order_id
  where o.user_id = p_user and s.kind in ('laundry_pickup', 'laundry_return') and s.status = 'pending' and s.lat is not null
    and s.service_date between private.oc_now()::date and private.oc_now()::date + 3
    and private.is_shop_day(s.service_date)
    and (s.service_date > private.oc_now()::date or private.oc_now()::time < (private.same_day('cutoff') #>> '{}')::time)
  order by s.service_date, s.seq limit 1;
$$;

/* The run, and the stores already along it. Null when there's none, or nothing's on the way. */
create or replace function public.my_laundry_run()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  s public.stops;
  v_chains jsonb;
begin
  if not private.same_day_on(auth.uid()) then return null; end if;
  s := private.next_laundry_stop(auth.uid());
  if s.id is null then return null; end if;
  select jsonb_agg(q.chain_id order by q.sort) into v_chains from (
    select distinct b.chain_id, c.sort from public.stores b join public.chains c on c.id = b.chain_id
    where b.status = 'live' and private.chain_shown(b.chain_id) and private.branch_detour(b.id, s.id) <= (private.same_day('bundle_detour_miles') #>> '{}')::numeric) q;
  if v_chains is null then return null; end if;
  return jsonb_build_object('order_id', s.order_id, 'date', s.service_date, 'kind', s.kind, 'chains', v_chains, 'fee_cents', private.same_day_int('bundle_cents'), 'usual_cents', private.same_day_int('delivery_cents'));
end;
$$;

-- ── What a shopper sees ────────────────────────────────────
create or replace function public.same_day_shop()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_now timestamp := private.oc_now();
  v_on boolean := private.same_day_on(auth.uid());
begin
  return jsonb_build_object('on', v_on, 'logos', coalesce((private.same_day('show_retailer_logos'))::boolean, true),
    'open', v_on and private.is_shop_day(v_now::date) and v_now::time >= (private.same_day('order_from') #>> '{}')::time and v_now::time < (private.same_day('cutoff') #>> '{}')::time,
    'day_off', not private.is_shop_day(v_now::date), 'order_from', private.same_day('order_from'), 'cutoff', private.same_day('cutoff'),
    'delivery_cents', private.same_day_int('delivery_cents'), 'bundle_cents', private.same_day_int('bundle_cents'),
    'minimum_cents', private.same_day_int('minimum_cents'), 'cap_cents', private.same_day_int('cap_cents'), 'max_retailers', private.same_day_int('max_retailers'),
    'waiting_for_pharmacy', exists (select 1 from public.pharmacy_waitlist w where w.user_id = auth.uid()),
    'chains', case when v_on then coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'category', c.category, 'logo_path', c.logo_path,
        'items', (select count(*) from public.chain_items i where i.chain_id = c.id and i.status = 'live')) order by c.sort) from public.chains c where private.chain_shown(c.id)), '[]') else '[]'::jsonb end);
end;
$$;
create or replace function public.join_pharmacy_waitlist()
returns void language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  insert into public.pharmacy_waitlist (user_id) values (auth.uid()) on conflict do nothing;
end;
$$;

-- ── The price, and the order (service role, from same-day-checkout) ──
/* Branches that could fill this order on that day, nearest the door first. Routing picks one for each retailer. */
create or replace function public.same_day_branches(p_user uuid, p_address uuid, p_items jsonb, p_bundle boolean)
returns table (chain_id text, store_id uuid, lat double precision, lng double precision, opens time, closes time, door_lat double precision, door_lng double precision, day date)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_day date := private.oc_now()::date;
begin
  perform private.server_only();
  if p_bundle then v_day := coalesce((private.next_laundry_stop(p_user)).service_date, v_day); end if;
  return query
  select q.chain_id, q.id, q.lat, q.lng, q.opens, q.closes, q.a_lat, q.a_lng, v_day from (
    select s.chain_id, s.id, s.lat, s.lng, h.opens, h.closes, a.lat as a_lat, a.lng as a_lng,
      row_number() over (partition by s.chain_id order by private.flat_miles(a.lat, a.lng, s.lat, s.lng), s.id) as n
    from public.addresses a join public.stores s on s.status = 'live' and s.chain_id in
      (select i.chain_id from jsonb_to_recordset(p_items) x(item_id uuid) join public.chain_items i on i.id = x.item_id)
    join public.store_hours h on h.store_id = s.id and h.weekday = extract(dow from v_day)
    where a.id = p_address and a.user_id = p_user and a.lat is not null
      and not exists (select 1 from public.store_closed_days d where d.store_id = s.id and d.day = v_day)
      -- An hour to get there before it shuts.
      and (v_day > private.oc_now()::date or private.oc_now()::time < h.closes - interval '1 hour')) q
  where q.n <= 4 order by q.chain_id, q.n;
end;
$$;

/* What it costs now. p_items: [{"item_id": "...", "qty": 1}]. p_branches: {"target": "<store id>"}. "problem" is null when it can be ordered. */
create or replace function private.price_same_day(p_user uuid, p_address uuid, p_items jsonb, p_bundle boolean, p_branches jsonb)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  a public.addresses;
  s public.stops;
  v_now timestamp := private.oc_now();
  v_day date := private.oc_now()::date;
  v_items integer; v_found integer; v_over text; v_chains text[];
  v_tax integer; v_buffer integer; v_fee integer := private.same_day_int('delivery_cents');
  v_along boolean := false;
  v_problem text;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 40
    or exists (select 1 from jsonb_to_recordset(p_items) i(item_id uuid, qty integer) where i.item_id is null or i.qty is null or i.qty not between 1 and 12)
    or (select count(*) <> count(distinct i.item_id) from jsonb_to_recordset(p_items) i(item_id uuid)) then
    raise exception 'That cart isn''t valid' using errcode = '22023', hint = 'items';
  end if;
  select * into a from public.addresses x where x.id = p_address and x.user_id = p_user;
  if a.id is null then raise exception 'Address not found' using errcode = '42501'; end if;
  select count(*)::integer, coalesce(sum(c.price_cents * i.qty), 0)::integer, min(c.name) filter (where i.qty > c.max_qty), array_agg(distinct c.chain_id)
    into v_found, v_items, v_over, v_chains
  from jsonb_to_recordset(p_items) i(item_id uuid, qty integer) join public.chain_items c on c.id = i.item_id and c.status = 'live' and private.chain_shown(c.chain_id);

  if p_bundle then
    s := private.next_laundry_stop(p_user);
    if s.id is not null then
      v_day := s.service_date;
      -- The lower fee is for riding along: to the same door, from stores on the way.
      v_along := s.zip is not distinct from a.zip and private.flat_miles(s.lat, s.lng, a.lat, a.lng) < 0.1
        and not exists (select 1 from unnest(v_chains) c where not coalesce(private.branch_detour((p_branches ->> c)::uuid, s.id) <= (private.same_day('bundle_detour_miles') #>> '{}')::numeric, false));
      if v_along then v_fee := private.same_day_int('bundle_cents'); end if;
    end if;
  end if;
  v_tax := round(v_items * private.same_day_int('estimate_tax_bps') / 10000.0);
  v_buffer := greatest(private.same_day_int('buffer_min_cents'), round(v_items * private.same_day_int('buffer_bps') / 10000.0));

  v_problem := case
    when not private.same_day_on(p_user) then 'off'
    when a.lat is null or a.lng is null then 'address'
    when not exists (select 1 from public.service_area_zips z where z.zip = a.zip and z.active) then 'area'
    when p_bundle and s.id is null then 'run'
    when not private.is_shop_day(v_day) then 'closed'
    when v_day = v_now::date and v_now::time < (private.same_day('order_from') #>> '{}')::time then 'early'
    when v_day = v_now::date and v_now::time >= (private.same_day('cutoff') #>> '{}')::time then 'cutoff'
    when v_found < jsonb_array_length(p_items) then 'gone'
    when v_over is not null then 'qty'
    when cardinality(v_chains) > private.same_day_int('max_retailers') then 'retailers'
    when v_items > private.same_day_int('cap_cents') then 'cap'
    when v_items < private.same_day_int('minimum_cents') then 'minimum'
    -- Every retailer needs a live branch that's open that day.
    when exists (select 1 from unnest(v_chains) c where not exists (select 1 from public.stores b join public.store_hours h on h.store_id = b.id and h.weekday = extract(dow from v_day)
      where b.id = (p_branches ->> c)::uuid and b.chain_id = c and b.status = 'live')) then 'branch' end;
  return jsonb_build_object('problem', v_problem, 'name', v_over, 'items_cents', v_items, 'tax_cents', v_tax, 'delivery_cents', v_fee, 'buffer_cents', v_buffer,
    'total_cents', v_items + v_tax + v_fee, 'hold_cents', v_items + v_tax + v_fee + v_buffer, 'deliver_on', v_day, 'laundry_order_id', case when v_along then s.order_id end,
    'minimum_cents', private.same_day_int('minimum_cents'), 'cap_cents', private.same_day_int('cap_cents'), 'cutoff', private.same_day('cutoff'), 'order_from', private.same_day('order_from'),
    'branches', (select jsonb_agg(jsonb_build_object('chain_id', b.chain_id, 'store_id', b.id, 'name', b.name)) from public.stores b join unnest(v_chains) c on b.id = (p_branches ->> c)::uuid and b.chain_id = c));
end;
$$;
create or replace function public.quote_same_day(p_user uuid, p_address uuid, p_items jsonb, p_bundle boolean, p_branches jsonb)
returns jsonb language plpgsql stable security definer set search_path = public
as $$ begin perform private.server_only(); return private.price_same_day(p_user, p_address, p_items, p_bundle, p_branches); end $$;

/* Makes the order at the hold they saw, or nothing. The same request is always the same order. */
create or replace function public.open_same_day_order(p_user uuid, p_address uuid, p_items jsonb, p_seen_cents integer, p_request uuid, p_bundle boolean, p_branches jsonb, p_door jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public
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
    if exists (select 1 from public.profiles p where p.id = p_user and p.deletion_pending_at is not null) then raise exception 'This account is being deleted' using errcode = 'P0001', hint = 'deleting'; end if;
    if public.booking_blocked_for(p_user) then raise exception 'Your last order still needs a payment' using errcode = 'P0001', hint = 'unpaid'; end if;
    q := private.price_same_day(p_user, p_address, p_items, p_bundle, p_branches);
    if q ->> 'problem' is not null then raise exception 'This cart can''t be ordered' using errcode = 'P0001', hint = q ->> 'problem', detail = coalesce(q ->> 'name', ''); end if;
    if (q ->> 'hold_cents')::integer is distinct from p_seen_cents then raise exception 'The price changed' using errcode = 'P0001', hint = 'price'; end if;
    select * into a from public.addresses where id = p_address;
    insert into public.shop_orders (kind, user_id, client_request_id, line1, line2, city, zip, lat, lng, instructions, gate_code, handoff, items_cents, delivery_cents, tax_bps, tax_cents, buffer_cents, deliver_on, laundry_order_id)
    values ('same_day', p_user, p_request, a.line1, a.line2, a.city, a.zip, a.lat, a.lng, nullif(left(btrim(p_door ->> 'note'), 300), ''), nullif(left(btrim(p_door ->> 'gate_code'), 40), ''),
      case when p_door ->> 'handoff' in ('door', 'doorman', 'hand') then p_door ->> 'handoff' else 'door' end,
      (q ->> 'items_cents')::integer, (q ->> 'delivery_cents')::integer, private.same_day_int('estimate_tax_bps'), (q ->> 'tax_cents')::integer, (q ->> 'buffer_cents')::integer,
      (q ->> 'deliver_on')::date, (q ->> 'laundry_order_id')::uuid) returning * into o;
    insert into public.shop_order_stores (order_id, store_id, store_name)
    select distinct o.id, s.id, c.name from jsonb_to_recordset(p_items) i(item_id uuid) join public.chain_items x on x.id = i.item_id join public.chains c on c.id = x.chain_id join public.stores s on s.id = (p_branches ->> c.id)::uuid;
    insert into public.shop_order_items (order_id, store_id, chain_item_id, name, detail, image_path, price_cents, qty)
    select o.id, (p_branches ->> x.chain_id)::uuid, x.id, x.name, x.detail, x.image_path, x.price_cents, i.qty from jsonb_to_recordset(p_items) i(item_id uuid, qty integer) join public.chain_items x on x.id = i.item_id;
    insert into private.shop_payments (order_id, held_cents) values (o.id, private.shop_due(o));
  end if;
  return (select jsonb_build_object('order_id', o.id, 'state', o.state, 'payment_id', p.id, 'held_cents', p.held_cents, 'intent_id', p.stripe_payment_intent_id) from private.shop_payments p where p.order_id = o.id);
end;
$$;
create or replace function public.mark_shop_money(p_payment uuid, p_live boolean)
returns void language plpgsql security definer set search_path = public
as $$ begin perform private.server_only(); update private.shop_payments set live_money = p_live is true where id = p_payment; end $$;

-- ── The money is held. Now it's in the queue. ──────────────
create or replace function private.same_day_steps()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if old.state = 'placing' and new.state = 'placed' then
    -- Long enough for ops. For a later run, until late morning that day.
    new.confirm_by := greatest(now() + make_interval(mins => private.same_day_int('ops_minutes')),
      case when new.deliver_on > private.oc_now()::date then (new.deliver_on + time '11:00') at time zone 'America/Los_Angeles' end);
    perform private.tell(p.id, 'New same-day order', private.shop_code(new.id) || ' is paid for and ready to place.', '/same-day', 'same-day-new-' || new.id || '-' || p.id) from public.profiles p where p.is_admin;
  elsif new.state = 'canceled' and old.state = 'placed' and new.end_reason = 'customer' and old.ops_started_at is not null then
    raise exception 'We''re already buying this. Call us and we''ll help.' using errcode = 'P0001', hint = 'packed';
  end if;
  return new;
end;
$$;
drop trigger if exists shop_orders_same_day on public.shop_orders;
create trigger shop_orders_same_day before update of state on public.shop_orders for each row when (new.kind = 'same_day' and new.state is distinct from old.state) execute function private.same_day_steps();

/* Raises unless this order's money is really held, for enough, and recently enough to still be taken. Everything ops does starts here. */
create or replace function private.same_day_secured(p_order uuid)
returns public.shop_orders language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders;
  p private.shop_payments;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  select * into o from public.shop_orders where id = p_order and kind = 'same_day' for update;
  if o.id is null then raise exception 'That order is gone' using errcode = '22023', hint = 'said'; end if;
  select * into p from private.shop_payments where order_id = p_order for update;
  if o.state <> 'placed' or p.status is distinct from 'held' or p.stripe_payment_intent_id is null then
    raise exception 'The money for this order isn''t secured. Don''t buy anything.' using errcode = 'P0001', hint = 'said';
  end if;
  if p.held_cents < private.shop_due(o) then raise exception 'The hold is less than the order. Don''t buy anything.' using errcode = 'P0001', hint = 'said'; end if;
  if o.placed_at < now() - make_interval(days => private.same_day_int('hold_days')) then
    raise exception 'This hold is too old to count on. Cancel it, and ask the customer to order again.' using errcode = 'P0001', hint = 'said';
  end if;
  return o;
end;
$$;

create or replace function public.ops_start_same_day(p_order uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders := private.same_day_secured(p_order);
begin
  if o.ops_started_at is not null and o.ops_by is distinct from auth.uid() then raise exception 'Someone else is already on this one.' using errcode = 'P0001', hint = 'said'; end if;
  update public.shop_orders set ops_started_at = coalesce(ops_started_at, now()), ops_by = auth.uid() where id = p_order;
end;
$$;

/* What's held, less delivery and every other retailer's share of it. */
create or replace function private.same_day_room(o public.shop_orders, p_store uuid)
returns integer language sql stable security definer set search_path = public
as $$
  select p.held_cents - o.delivery_cents - coalesce((select sum(coalesce(t.receipt_cents, t.cleared_cents, x.est))::integer
    from public.shop_order_stores t
    cross join lateral (select ceil(sum(i.price_cents * i.qty) * (1 + o.tax_bps / 10000.0)) as est from public.shop_order_items i where i.order_id = o.id and i.store_id = t.store_id and i.replaces is null) x
    where t.order_id = o.id and t.store_id <> p_store and t.state <> 'declined'), 0)
  from private.shop_payments p where p.order_id = o.id;
$$;

/* Before paying at the retailer: does what they want fit in what's held? */
create or replace function public.ops_clear_total(p_order uuid, p_store uuid, p_total_cents integer)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders := private.same_day_secured(p_order);
  v_room integer;
begin
  if o.ops_started_at is null then raise exception 'Start this order first.' using errcode = 'P0001', hint = 'said'; end if;
  if exists (select 1 from public.shop_swap_offers f where f.order_id = p_order and f.status = 'asked') then raise exception 'The customer hasn''t answered about a swap yet.' using errcode = 'P0001', hint = 'said'; end if;
  if not exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.store_id = p_store and t.state = 'waiting') then raise exception 'This store is already done.' using errcode = 'P0001', hint = 'said'; end if;
  if p_total_cents is null or p_total_cents < 1 then raise exception 'Enter the total from the store''s checkout.' using errcode = '22023', hint = 'said'; end if;
  v_room := private.same_day_room(o, p_store);
  if p_total_cents > v_room then
    raise exception 'That''s $% more than we''re holding. Don''t place it. Leave something out, or offer a swap.', to_char((p_total_cents - v_room) / 100.0, 'FM999990.00') using errcode = 'P0001', hint = 'said';
  end if;
  update public.shop_order_stores set cleared_cents = p_total_cents, cleared_at = now() where order_id = p_order and store_id = p_store;
  return v_room - p_total_cents;
end;
$$;

-- ── An item's out ──────────────────────────────────────────
create or replace function public.ops_offer_swap(p_item uuid, p_instead uuid, p_price_cents integer default null, p_qty integer default null)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  i public.shop_order_items;
  o public.shop_orders;
  c public.chain_items;
  v_price integer; v_qty integer; v_room integer; v_rest integer; v_id uuid;
begin
  select * into i from public.shop_order_items where id = p_item;
  o := private.same_day_secured(i.order_id);
  if o.ops_started_at is null then raise exception 'Start this order first.' using errcode = 'P0001', hint = 'said'; end if;
  if i.replaces is not null or not exists (select 1 from public.shop_order_stores t where t.order_id = o.id and t.store_id = i.store_id and t.state = 'waiting') then raise exception 'That item can''t be swapped now.' using errcode = 'P0001', hint = 'said'; end if;
  if exists (select 1 from public.shop_swap_offers f where f.item_id = p_item and f.status in ('asked', 'approved')) then raise exception 'They''ve already been asked about this one.' using errcode = 'P0001', hint = 'said'; end if;
  select x.* into c from public.chain_items x join public.stores s on s.id = i.store_id and s.chain_id = x.chain_id where x.id = p_instead and x.status = 'live' and x.id is distinct from i.chain_item_id;
  if c.id is null then raise exception 'Pick something live from the same store.' using errcode = '22023', hint = 'said'; end if;
  v_price := coalesce(p_price_cents, c.price_cents);
  v_qty := least(coalesce(p_qty, i.qty), c.max_qty);
  if v_price < 1 or v_qty < 1 then raise exception 'Check the price and how many.' using errcode = '22023', hint = 'said'; end if;
  select coalesce(sum(x.price_cents * x.qty), 0) into v_rest from public.shop_order_items x where x.order_id = o.id and x.store_id = i.store_id and x.id <> p_item
    and not exists (select 1 from public.shop_swap_offers f where f.item_id = x.id and f.status in ('approved', 'skipped', 'expired'));
  v_room := private.same_day_room(o, i.store_id);
  if ceil((v_rest + v_price * v_qty) * (1 + o.tax_bps / 10000.0)) > v_room then raise exception 'That swap costs more than we''re holding. Offer something cheaper.' using errcode = 'P0001', hint = 'said'; end if;
  insert into public.shop_swap_offers (order_id, item_id, chain_item_id, name, detail, image_path, price_cents, qty, answer_by)
  values (o.id, p_item, c.id, c.name, c.detail, c.image_path, v_price, v_qty, now() + make_interval(mins => private.same_day_int('answer_minutes'))) returning id into v_id;
  -- A total checked before this isn't right anymore.
  update public.shop_order_stores set cleared_cents = null, cleared_at = null where order_id = o.id and store_id = i.store_id;
  perform private.tell(o.user_id, i.name || ' is out', 'Want ' || c.name || ' instead? Tap to say yes or skip it.', '/shop/order/' || o.id, 'swap-' || v_id) where o.user_id is not null;
  return v_id;
end;
$$;

create or replace function public.answer_swap(p_offer uuid, p_yes boolean)
returns text language plpgsql security definer set search_path = public
as $$
declare
  f public.shop_swap_offers;
  o public.shop_orders;
  i public.shop_order_items;
begin
  select x.* into f from public.shop_swap_offers x join public.shop_orders y on y.id = x.order_id and y.user_id = auth.uid() where x.id = p_offer;
  if f.id is null then raise exception 'That question is gone' using errcode = '42501'; end if;
  select * into o from public.shop_orders where id = f.order_id for update;
  select * into f from public.shop_swap_offers where id = p_offer for update;
  if f.status <> 'asked' or o.state <> 'placed' then return f.status; end if;
  if f.answer_by <= now() then update public.shop_swap_offers set status = 'expired', answered_at = now() where id = f.id; return 'expired'; end if;
  update public.shop_swap_offers set status = case when p_yes then 'approved' else 'skipped' end, answered_at = now() where id = f.id returning * into f;
  if f.status = 'approved' then
    select * into i from public.shop_order_items where id = f.item_id;
    insert into public.shop_order_items (order_id, store_id, chain_item_id, name, detail, image_path, price_cents, qty, replaces) values (f.order_id, i.store_id, f.chain_item_id, f.name, f.detail, f.image_path, f.price_cents, f.qty, i.id);
  end if;
  if o.ops_by is not null then
    perform private.tell(o.ops_by, 'They ' || case when f.status = 'approved' then 'said yes' else 'skipped it' end, private.shop_code(o.id) || ': ' || f.name, '/same-day', 'swap-answer-' || f.id);
  end if;
  return f.status;
end;
$$;

-- ── The receipt ────────────────────────────────────────────
/*
 * One retailer's receipt. p_lines: [{"id": "...", "qty": 2, "cents": 1998}], what was really bought
 * and what it came to before tax. An item left out wasn't bought. The lines and the tax have to add
 * up to the total, and the total has to fit in the hold.
 */
create or replace function public.ops_log_receipt(p_order uuid, p_store uuid, p_lines jsonb, p_tax_cents integer, p_total_cents integer, p_pickup_number text, p_pickup_name text, p_receipt_path text default null)
returns text language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders := private.same_day_secured(p_order);
  t public.shop_order_stores;
  v_sum integer; v_have integer; v_missing integer; v_items integer; v_tax integer;
begin
  select * into t from public.shop_order_stores where order_id = p_order and store_id = p_store for update;
  if t.store_id is null then raise exception 'That store isn''t in this order.' using errcode = '22023', hint = 'said'; end if;
  if t.state <> 'waiting' then return t.state; end if;
  if o.ops_started_at is null then raise exception 'Start this order first.' using errcode = 'P0001', hint = 'said'; end if;
  if exists (select 1 from public.shop_swap_offers f where f.order_id = p_order and f.status = 'asked') then raise exception 'The customer hasn''t answered about a swap yet.' using errcode = 'P0001', hint = 'said'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array'
    or exists (select 1 from jsonb_to_recordset(p_lines) x(id uuid, qty integer, cents integer) left join public.shop_order_items i on i.id = x.id and i.order_id = p_order and i.store_id = p_store
      where i.id is null or x.qty is null or x.cents is null or x.qty not between 1 and i.qty or x.cents < 1)
    or (select count(*) <> count(distinct x.id) from jsonb_to_recordset(p_lines) x(id uuid)) then
    raise exception 'The lines don''t match the order.' using errcode = '22023', hint = 'said';
  end if;
  -- The swap or the thing it replaced, never both.
  if exists (select 1 from jsonb_to_recordset(p_lines) x(id uuid) join public.shop_order_items s on s.id = x.id and s.replaces is not null join jsonb_to_recordset(p_lines) y(id uuid) on y.id = s.replaces) then
    raise exception 'An item and its swap are both on here. Keep one.' using errcode = '22023', hint = 'said';
  end if;
  select coalesce(sum(x.cents), 0), count(*) into v_sum, v_have from jsonb_to_recordset(p_lines) x(cents integer);
  if v_have > 0 then
    if t.cleared_at is null then raise exception 'Check the store''s total before you place it.' using errcode = 'P0001', hint = 'said'; end if;
    if p_tax_cents is null or p_tax_cents < 0 or v_sum + p_tax_cents is distinct from p_total_cents then
      raise exception 'The lines and tax come to $%, not $%.', to_char((v_sum + coalesce(p_tax_cents, 0)) / 100.0, 'FM999990.00'), to_char(coalesce(p_total_cents, 0) / 100.0, 'FM999990.00') using errcode = '22023', hint = 'said';
    end if;
    if p_total_cents > private.same_day_room(o, p_store) then raise exception 'That receipt is more than we''re holding. Cancel it at the store, then offer a swap.' using errcode = 'P0001', hint = 'said'; end if;
    if length(btrim(coalesce(p_pickup_number, ''))) < 2 or length(btrim(coalesce(p_pickup_name, ''))) < 2 then raise exception 'Add the pickup number and the name on it.' using errcode = '22023', hint = 'said'; end if;
  end if;
  update public.shop_order_items i set confirmed_qty = coalesce(x.qty, 0), line_cents = coalesce(x.cents, 0), price_cents = case when x.cents is null then i.price_cents else greatest(1, round(x.cents::numeric / x.qty)) end
  from public.shop_order_items b left join jsonb_to_recordset(p_lines) x(id uuid, qty integer, cents integer) on x.id = b.id
  where i.id = b.id and b.order_id = p_order and b.store_id = p_store;
  update public.shop_order_stores set state = case when v_have > 0 then 'confirmed' else 'declined' end, answered_at = now(), answered_by = auth.uid(),
    receipt_cents = case when v_have > 0 then p_total_cents end, receipt_tax_cents = case when v_have > 0 then p_tax_cents end, receipt_path = p_receipt_path,
    pickup_number = case when v_have > 0 then btrim(p_pickup_number) end, pickup_name = case when v_have > 0 then btrim(p_pickup_name) end
  where order_id = p_order and store_id = p_store returning * into t;
  if exists (select 1 from public.shop_order_stores x where x.order_id = p_order and x.state = 'waiting') then return t.state; end if;

  select coalesce(sum(x.receipt_cents - x.receipt_tax_cents), 0), coalesce(sum(x.receipt_tax_cents), 0) into v_items, v_tax from public.shop_order_stores x where x.order_id = p_order and x.state = 'confirmed';
  if v_items = 0 then
    update public.shop_orders set state = 'canceled', end_reason = 'stores', closed_at = now() where id = p_order;
    perform private.tell(o.user_id, 'Your order is canceled', 'The store was out of what you picked. You weren''t charged.', '/shop/order/' || p_order, 'shop-none-' || p_order) where o.user_id is not null;
    return t.state;
  end if;
  update public.shop_orders set state = 'confirmed', closed_at = now(), final_items_cents = v_items, final_tax_cents = v_tax where id = p_order;
  select count(*) into v_missing from public.shop_order_items i where i.order_id = p_order and i.replaces is null and i.confirmed_qty = 0
    and not exists (select 1 from public.shop_order_items s where s.replaces = i.id and s.confirmed_qty > 0);
  perform private.tell(o.user_id, 'We placed your order', 'Your total is $' || to_char((v_items + v_tax + o.delivery_cents) / 100.0, 'FM999990.00') || case when v_missing > 0 then '. ' || v_missing || case when v_missing = 1 then ' item was' else ' items were' end || ' out, so you won''t pay for ' || case when v_missing = 1 then 'it.' else 'them.' end else '.' end,
    '/shop/order/' || p_order, 'shop-confirmed-' || p_order) where o.user_id is not null;
  return t.state;
end;
$$;

/* Ops can't fill it. The hold goes back. Not once anything's been bought. */
create or replace function public.ops_cancel_same_day(p_order uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  select * into o from public.shop_orders where id = p_order and kind = 'same_day' for update;
  if o.state is distinct from 'placed' or exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.state = 'confirmed') then raise exception 'This one can''t be canceled here. Refund it instead.' using errcode = 'P0001', hint = 'said'; end if;
  update public.shop_orders set state = 'canceled', end_reason = 'stores', closed_at = now() where id = p_order;
  update public.shop_swap_offers set status = 'expired', answered_at = now() where order_id = p_order and status = 'asked';
  perform private.tell(o.user_id, 'Your order is canceled', 'We couldn''t get what you picked. You weren''t charged.', '/shop/order/' || p_order, 'shop-none-' || p_order) where o.user_id is not null;
end;
$$;

-- ── Ready at the counter, then a driver ────────────────────
create or replace function public.ops_ready_same_day(p_order uuid, p_store uuid)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  perform 1 from public.shop_orders where id = p_order and kind = 'same_day' and state = 'confirmed' for update;
  if not found then raise exception 'Log the receipt first.' using errcode = 'P0001', hint = 'said'; end if;
  update public.shop_order_stores set ready_at = coalesce(ready_at, now()) where order_id = p_order and store_id = p_store and state = 'confirmed';
  if not found then raise exception 'Nothing''s waiting at that store.' using errcode = 'P0001', hint = 'said'; end if;
  perform private.make_same_day_stops(p_order);
end;
$$;

/* Once everything's ready and the charge went through. Rides with their laundry's driver when there is one. */
create or replace function private.make_same_day_stops(p_order uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders;
  v_day date;
  v_driver uuid;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if o.state <> 'confirmed' or exists (select 1 from public.stops s where s.shop_order_id = p_order)
    or not exists (select 1 from private.shop_payments p where p.order_id = p_order and p.status = 'captured')
    or exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.state = 'confirmed' and t.ready_at is null) then
    return;
  end if;
  v_day := greatest(o.deliver_on, private.oc_now()::date);
  insert into public.stops (service_date, seq, kind, shop_order_id, store_id, customer_name, partner, address_line, lat, lng, coord_source, zip, parcel_count, notes)
  select v_day, 1, 'retail_store_pickup', p_order, s.id, t.store_name, t.store_name, s.line1 || ', ' || s.city, s.lat, s.lng, 'geocoder', s.zip, 1,
    concat_ws(E'\n', 'Pickup number ' || t.pickup_number, 'Name: ' || t.pickup_name, c.pickup_help)
  from public.shop_order_stores t join public.stores s on s.id = t.store_id join public.chains c on c.id = s.chain_id where t.order_id = p_order and t.state = 'confirmed';
  insert into public.stops (service_date, seq, kind, shop_order_id, customer_name, partner, address_line, lat, lng, coord_source, zip, parcel_count, notes)
  select v_day, 2, 'retail_dropoff', p_order, coalesce((select p.full_name from public.profiles p where p.id = o.user_id), 'Customer'), string_agg(t.store_name, ' and ' order by t.store_name),
    concat_ws(', ', nullif(concat_ws(' ', o.line1, o.line2), ''), o.city), o.lat, o.lng, 'geocoder', o.zip, count(*)::integer,
    concat_ws(E'\n', 'From ' || string_agg(t.store_name, ' and ' order by t.store_name), case o.handoff when 'doorman' then 'Leave with the doorman or front desk' when 'hand' then 'Hand it to them' else 'Leave at the door' end, 'Gate code ' || o.gate_code, o.instructions)
  from public.shop_order_stores t where t.order_id = p_order and t.state = 'confirmed';
  update public.shop_orders set delivery = 'waiting' where id = p_order;
  select s.assigned_driver_id into v_driver from public.stops s where s.order_id = o.laundry_order_id and s.service_date = v_day and s.status in ('pending', 'enroute') and s.assigned_driver_id is not null limit 1;
  if v_driver is not null then
    update public.stops s set assigned_driver_id = v_driver, seq = private.next_seq_on(v_driver, s.service_date) where s.id = (select x.id from public.stops x where x.shop_order_id = p_order and x.kind = 'retail_store_pickup' order by x.id limit 1);
  else
    perform private.tell(p.id, 'A store order needs a driver', private.shop_code(p_order) || ' is paid for and ready at the store.', '/dispatch', 'shop-driver-' || p_order || '-' || p.id) from public.profiles p where p.is_admin;
  end if;
end;
$$;
/* The charge went through. Local stores have it packed already. A big one has to say it's ready. */
create or replace function private.shop_paid()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if (select o.kind from public.shop_orders o where o.id = new.order_id) = 'same_day' then perform private.make_same_day_stops(new.order_id); else perform private.make_shop_stops(new.order_id); end if;
  return null;
end;
$$;

-- ── Nobody is paid for a retailer's sale ───────────────────
-- The retailer was paid at its own checkout. The commission and the weekly store payouts are for local stores only.
create or replace function private.set_commission()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  select case when now() < p.approved_at + make_interval(days => coalesce(private.shop_int('commission_free_days'), 0)) then 0 else p.commission_bps end
  into new.commission_bps from public.stores s join public.partners p on p.id = s.partner_id where s.id = new.store_id;
  if new.commission_bps is null and exists (select 1 from public.stores s where s.id = new.store_id and s.chain_id is not null) then new.commission_bps := 0; end if;
  return new;
end;
$$;
do $$
declare
  v_oid oid;
  v_src text;
begin
  select p.oid, pg_get_functiondef(p.oid) into v_oid, v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.prokind = 'f' and p.prosrc like '%insert into private.partner_ledger%' and p.prosrc like '%(p_partner is null or s.partner_id = p_partner)%';
  if v_oid is null then raise exception 'The partner ledger is not the version this migration knows'; end if;
  if position('s.partner_id is not null' in v_src) > 0 then return; end if;
  execute replace(v_src, '(p_partner is null or s.partner_id = p_partner)', 's.partner_id is not null and (p_partner is null or s.partner_id = p_partner)');
end;
$$;

-- ── Money back ─────────────────────────────────────────────
/* From the receipt's own prices and tax. When nothing's left, delivery goes back too. */
create or replace function public.refund_same_day_items(p_order uuid, p_items jsonb, p_note text)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders;
  p private.shop_payments;
  v_kept numeric; v_back integer;
begin
  if not public.is_admin() then raise exception 'Only an admin can refund' using errcode = '42501'; end if;
  select * into o from public.shop_orders where id = p_order and kind = 'same_day' for update;
  select * into p from private.shop_payments where order_id = p_order for update;
  if o.state is distinct from 'confirmed' or p.status <> 'captured' then raise exception 'There''s nothing to refund yet' using errcode = 'P0001', hint = 'unpaid'; end if;
  if length(btrim(coalesce(p_note, ''))) < 2 then raise exception 'Say what happened' using errcode = '22023', hint = 'note'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0
    or exists (select 1 from jsonb_to_recordset(p_items) x(id uuid, qty integer) left join public.shop_order_items i on i.id = x.id and i.order_id = p_order where i.id is null or x.qty is null or x.qty < 1 or x.qty > i.confirmed_qty - i.refunded_qty)
    or (select count(*) <> count(distinct x.id) from jsonb_to_recordset(p_items) x(id uuid)) then
    raise exception 'Those items can''t be refunded' using errcode = '22023', hint = 'items';
  end if;
  update public.shop_order_items i set refunded_qty = i.refunded_qty + x.qty from jsonb_to_recordset(p_items) x(id uuid, qty integer) where i.id = x.id and i.order_id = p_order;
  select coalesce(sum(i.line_cents::numeric * (i.confirmed_qty - i.refunded_qty) / i.confirmed_qty), 0) into v_kept from public.shop_order_items i where i.order_id = p_order and i.confirmed_qty > 0;
  v_back := p.captured_cents - coalesce((select sum(r.cents) from private.shop_refunds r where r.order_id = p_order), 0)
    - case when v_kept = 0 then 0 else round(v_kept * (1 + o.final_tax_cents::numeric / o.final_items_cents)) + o.delivery_cents end;
  insert into private.shop_refunds (order_id, cents, note, made_by) values (p_order, v_back, btrim(p_note), auth.uid());
  return v_back;
end;
$$;

-- ── On the clock ───────────────────────────────────────────
/* The old sweep ends a local order nobody answered. Same-day orders have their own, below: one that's being bought is never ended by a timer. */
do $$
declare
  v_src text := pg_get_functiondef('public.shop_orders_tick()'::regprocedure);
begin
  if position('o.kind = ''local''' in v_src) > 0 then return; end if;
  if position('where o.state = ''placed'' and o.confirm_by <= now()' in v_src) = 0 then raise exception 'shop_orders_tick() is not the version this migration knows'; end if;
  execute replace(v_src, 'where o.state = ''placed'' and o.confirm_by <= now()', 'where o.kind = ''local'' and o.state = ''placed'' and o.confirm_by <= now()');
end;
$$;
create or replace function public.same_day_tick()
returns void language plpgsql security definer set search_path = public
as $$
declare
  r record;
begin
  for r in update public.shop_swap_offers f set status = 'expired', answered_at = now() where f.status = 'asked' and f.answer_by <= now() returning f.id, f.order_id, f.name loop
    perform private.tell(o.ops_by, 'No answer about a swap', private.shop_code(o.id) || ': skip it, and buy the rest.', '/same-day', 'swap-answer-' || r.id) from public.shop_orders o where o.id = r.order_id and o.ops_by is not null;
  end loop;
  for r in select o.id, o.user_id from public.shop_orders o where o.kind = 'same_day' and o.state = 'placed' and o.ops_started_at is null and o.confirm_by <= now() order by o.confirm_by limit 50 for update skip locked loop
    update public.shop_orders set state = 'canceled', end_reason = 'late', closed_at = now() where id = r.id;
    perform private.tell(r.user_id, 'We couldn''t get to your order', 'You weren''t charged. We''re sorry. Call us if you still need it today.', '/shop/order/' || r.id, 'shop-late-' || r.id) where r.user_id is not null;
    perform public.record_open_backend_error('same-day', 'A paid same-day order ran out of time before anyone started it');
  end loop;
end;
$$;

-- ── The ops queue ──────────────────────────────────────────
/* Only orders whose money Stripe has confirmed. The rest are a count, so nobody buys early. */
create or replace function public.same_day_queue()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'waiting_for_payment', (select count(*) from public.shop_orders o where o.kind = 'same_day' and o.state = 'placing' and o.created_at > now() - interval '30 minutes'),
    'orders', coalesce((select jsonb_agg(q.row order by q.done, q.confirm_by) from (
      select o.confirm_by, (o.state <> 'placed' and coalesce(o.delivery, '') in ('delivered', 'closed')) or o.state = 'canceled' as done, jsonb_build_object(
        'id', o.id, 'state', o.state, 'delivery', o.delivery, 'placed_at', o.placed_at, 'start_by', o.confirm_by, 'started_at', o.ops_started_at, 'mine', o.ops_by = auth.uid(), 'deliver_on', o.deliver_on, 'with_laundry', o.laundry_order_id is not null,
        'customer', p.full_name, 'phone', p.phone, 'address', concat_ws(', ', concat_ws(' ', o.line1, o.line2), o.city, o.zip), 'note', o.instructions, 'gate_code', o.gate_code, 'handoff', o.handoff,
        'held_cents', y.held_cents, 'paid_cents', y.captured_cents, 'payment', y.status, 'live_money', y.live_money, 'delivery_cents', o.delivery_cents, 'failure', y.failure,
        'refunded_cents', coalesce((select sum(f.cents) from private.shop_refunds f where f.order_id = o.id and f.status <> 'failed'), 0),
        'driver', (select d.full_name from public.stops s join public.profiles d on d.id = s.assigned_driver_id where s.shop_order_id = o.id limit 1),
        'stores', (select jsonb_agg(jsonb_build_object('id', s.id, 'chain_id', s.chain_id, 'name', t.store_name, 'logo_path', c.logo_path, 'branch', s.line1 || ', ' || s.city || ' ' || s.zip, 'state', t.state,
            'room_cents', case when o.state = 'placed' then private.same_day_room(o, s.id) end, 'cleared_cents', t.cleared_cents, 'receipt_cents', t.receipt_cents, 'receipt_tax_cents', t.receipt_tax_cents, 'pickup_number', t.pickup_number, 'pickup_name', t.pickup_name, 'ready_at', t.ready_at,
            'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'detail', i.detail, 'image_path', i.image_path, 'price_cents', i.price_cents, 'qty', i.qty, 'confirmed', i.confirmed_qty, 'refunded', i.refunded_qty, 'line_cents', i.line_cents, 'replaces', i.replaces, 'sku', x.sku, 'url', x.product_url,
                'offer', (select f.status from public.shop_swap_offers f where f.item_id = i.id order by f.created_at desc limit 1)) order by i.name, i.id)
              from public.shop_order_items i left join public.chain_items x on x.id = i.chain_item_id where i.order_id = o.id and i.store_id = s.id)) order by t.store_name)
          from public.shop_order_stores t join public.stores s on s.id = t.store_id left join public.chains c on c.id = s.chain_id where t.order_id = o.id)) as row
      from public.shop_orders o join private.shop_payments y on y.order_id = o.id left join public.profiles p on p.id = o.user_id
      where o.kind = 'same_day' and o.placed_at is not null and y.status in ('held', 'captured', 'released') and (o.state = 'placed' or o.placed_at > now() - interval '3 days')
      order by o.placed_at desc limit 100) q), '[]'));
end;
$$;

-- ── The catalog (admin) ────────────────────────────────────
create or replace function public.save_chain_items(p_chain text, p_rows jsonb)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Send 1 to 500 items at a time' using errcode = '22023', hint = 'said'; end if;
  if p_chain = 'cvs' and exists (select 1 from jsonb_to_recordset(p_rows) r(name text) where r.name ~* '(pseudoephedrine|dextromethorphan|sudafed|robitussin|nyquil|dayquil|mucinex dm|nicotine|nicorette)') then
    raise exception 'That file has a medicine with an age or ID check. Take it out.' using errcode = '22023', hint = 'said';
  end if;
  insert into public.chain_items as x (chain_id, sku, name, detail, category, price_cents, product_url, max_qty, otc)
  select p_chain, btrim(r.sku), btrim(r.name), nullif(btrim(r.detail), ''), coalesce(nullif(btrim(r.category), ''), 'Popular'), r.price_cents, btrim(r.product_url), coalesce(r.max_qty, 4), p_chain = 'cvs'
  from jsonb_to_recordset(p_rows) r(sku text, name text, detail text, category text, price_cents integer, product_url text, max_qty integer)
  on conflict (chain_id, sku) do update set name = excluded.name, detail = excluded.detail, category = excluded.category, price_cents = excluded.price_cents, product_url = excluded.product_url, max_qty = excluded.max_qty, price_checked_on = current_date, updated_at = now();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
create or replace function public.set_chain_item(p_item uuid, p_status text, p_image_path text default null, p_image_rights text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_status = 'live' and not exists (select 1 from public.chain_items where id = p_item and coalesce(p_image_path, image_path) is not null) then
    raise exception 'Add its photo first.' using errcode = '22023', hint = 'said';
  end if;
  update public.chain_items set status = p_status, image_path = coalesce(p_image_path, image_path), image_rights = coalesce(nullif(btrim(p_image_rights), ''), image_rights), updated_at = now() where id = p_item;
end;
$$;
create or replace function public.set_chain(p_chain text, p_status text, p_logo_path text default null, p_logo_rights text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_status = 'live' then
    if not exists (select 1 from public.stores where chain_id = p_chain and status = 'live') then raise exception 'Confirm at least one branch first.' using errcode = '22023', hint = 'said'; end if;
    if not exists (select 1 from public.chain_items where chain_id = p_chain and status = 'live') then raise exception 'Put at least one item on sale first.' using errcode = '22023', hint = 'said'; end if;
  end if;
  update public.chains set status = p_status, logo_path = coalesce(p_logo_path, logo_path), logo_rights = coalesce(nullif(btrim(p_logo_rights), ''), logo_rights) where id = p_chain;
end;
$$;
/* Adds a branch, or changes one. A changed address or hours have to be confirmed again. */
create or replace function public.save_branch(p_chain text, p_line1 text, p_city text, p_zip text, p_lat double precision, p_lng double precision, p_hours jsonb, p_phone text default null, p_source text default null)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_kind text := case p_chain when 'sephora' then 'beauty' when 'home_depot' then 'home' when 'dicks' then 'sports' else 'other' end;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_hours) is distinct from 'array' or jsonb_array_length(p_hours) = 0 then raise exception 'Add its hours.' using errcode = '22023', hint = 'said'; end if;
  select id into v_id from public.stores where chain_id = p_chain and lower(line1) = lower(btrim(p_line1)) and zip = p_zip;
  if v_id is null then
    insert into public.stores (chain_id, name, category, phone, line1, city, zip, lat, lng, status, source_url)
    select c.id, c.name || ' ' || btrim(p_city), v_kind, nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10), ''), btrim(p_line1), btrim(p_city), p_zip, p_lat, p_lng, 'draft', p_source from public.chains c where c.id = p_chain returning id into v_id;
    if v_id is null then raise exception 'No such retailer.' using errcode = '22023', hint = 'said'; end if;
  else
    update public.stores set status = case when status = 'live' then 'draft' else status end, confirmed_at = null, confirmed_by = null, lat = p_lat, lng = p_lng, phone = nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10), ''), source_url = coalesce(p_source, source_url), updated_at = now() where id = v_id;
    delete from public.store_hours where store_id = v_id;
  end if;
  insert into public.store_hours (store_id, weekday, opens, closes) select v_id, h.weekday, h.opens, h.closes from jsonb_to_recordset(p_hours) h(weekday smallint, opens time, closes time);
  return v_id;
end;
$$;
create or replace function public.confirm_branch(p_store uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  update public.stores set confirmed_at = case when p_on then now() else confirmed_at end, confirmed_by = case when p_on then auth.uid() else confirmed_by end, status = case when p_on then 'live' else 'paused' end, updated_at = now() where id = p_store and chain_id is not null;
  if not found then raise exception 'No such branch.' using errcode = '22023', hint = 'said'; end if;
end;
$$;

-- ── The numbers ────────────────────────────────────────────
/* From real orders and measured routes. Null where there's nothing measured, never a guess. Test-money orders are left out unless there's no real one to count, and it says which. */
create or replace function public.same_day_numbers(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_live boolean;
  v jsonb;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Pick a range of a year or less' using errcode = '22023', hint = 'said'; end if;
  v_live := exists (select 1 from public.shop_orders o join private.shop_payments p on p.order_id = o.id where o.kind = 'same_day' and p.live_money and p.status = 'captured');
  with o as (
    select x.*, p.held_cents, p.captured_cents, p.status as pay from public.shop_orders x join private.shop_payments p on p.order_id = x.id
    where x.kind = 'same_day' and x.placed_at is not null and p.live_money = v_live and x.deliver_on between p_from and p_to
  ), paid as (select * from o where pay = 'captured'),
  laundry as (select distinct s.order_id from public.stops s where s.kind in ('laundry_pickup', 'laundry_return') and s.order_id is not null and s.service_date between p_from and p_to and s.status <> 'exception'),
  lines as (select i.*, s.chain_id from public.shop_order_items i join o on o.id = i.order_id join public.stores s on s.id = i.store_id where i.replaces is null and o.state in ('confirmed', 'canceled') and i.confirmed_qty is not null),
  runs as (select * from public.route_sustainability r where r.service_date between p_from and p_to and r.matrix_source = 'mapbox' and not r.depot_placeholder),
  done as (select count(*) as n from public.stops s where s.status = 'completed' and exists (select 1 from runs r where r.driver_id = s.assigned_driver_id and r.service_date = s.service_date))
  select jsonb_build_object('real_money', v_live, 'orders', (select count(*) from o), 'paid', (select count(*) from paid),
    'canceled', (select count(*) from o where state = 'canceled'), 'late', (select count(*) from o where end_reason = 'late'),
    'laundry_orders', (select count(*) from laundry), 'attached', (select count(distinct p.laundry_order_id) from paid p join laundry l on l.order_id = p.laundry_order_id),
    'average_cents', (select round(avg(captured_cents)) from paid), 'fees_cents', (select sum(delivery_cents) from paid),
    'held_cents', (select sum(held_cents) from paid), 'charged_cents', (select sum(captured_cents) from paid),
    -- How far the receipt landed from the estimate, before the buffer.
    'variance_bps', (select round(avg(10000.0 * (final_items_cents + final_tax_cents - items_cents - tax_cents) / (items_cents + tax_cents))) from paid),
    'minutes_to_place', (select round(percentile_cont(0.5) within group (order by extract(epoch from closed_at - placed_at) / 60)::numeric) from paid),
    'items', (select count(*) from lines), 'items_out', (select count(*) from lines l where l.confirmed_qty = 0),
    'swaps_asked', (select count(*) from public.shop_swap_offers f join o on o.id = f.order_id), 'swaps_yes', (select count(*) from public.shop_swap_offers f join o on o.id = f.order_id where f.status = 'approved'),
    'route_days', (select count(*) from runs), 'miles', (select round(sum(combined_m) / 1609.344, 1) from runs), 'miles_saved', (select round(sum(saved_m) / 1609.344, 1) from runs),
    'stops_per_mile', (select round(done.n / nullif((select sum(combined_m) / 1609.344 from runs), 0), 2) from done where done.n > 0),
    'by_chain', (select jsonb_agg(jsonb_build_object('id', q.chain_id, 'orders', q.n, 'cents', q.cents, 'out', q.out) order by q.n desc) from (select l.chain_id, count(distinct l.order_id) as n, sum(coalesce(l.line_cents, 0)) as cents, count(*) filter (where l.confirmed_qty = 0) as out from lines l group by 1) q))
  into v;
  return v;
end;
$$;

-- ── Live tracking ──────────────────────────────────────────
-- 0086's switch is for local stores. A same-day order is always tracked.
do $$
declare
  v_src text := pg_get_functiondef('public.shop_tracking(uuid)'::regprocedure);
begin
  if position('o.kind <> ''same_day''' in v_src) > 0 then return; end if;
  if position('if not public.shop_plus() or' in v_src) = 0 then raise exception 'shop_tracking() is not the version this migration knows'; end if;
  execute replace(v_src, 'if not public.shop_plus() or', 'if (o.kind <> ''same_day'' and not public.shop_plus()) or');
end;
$$;

-- The local stores' order list stays theirs. Ours is same_day_queue().
do $$
declare
  v_src text := pg_get_functiondef('public.admin_shop_orders(integer)'::regprocedure);
begin
  if position('o.kind = ''local''' in v_src) > 0 then return; end if;
  if position('where o.placed_at is not null order by' in v_src) = 0 then raise exception 'admin_shop_orders() is not the version this migration knows'; end if;
  execute replace(v_src, 'where o.placed_at is not null order by', 'where o.kind = ''local'' and o.placed_at is not null order by');
end;
$$;

-- ── Someone who left ───────────────────────────────────────
create or replace function private.forget_same_day_door()
returns trigger language plpgsql security definer set search_path = public
as $$ begin new.gate_code := null; new.handoff := null; return new; end $$;
drop trigger if exists shop_orders_forget_door on public.shop_orders;
create trigger shop_orders_forget_door before update of user_id on public.shop_orders for each row when (new.user_id is null and old.user_id is not null) execute function private.forget_same_day_door();

/* The door photo on a store order's drop-off, for the person it went to. Laundry photos have their own rule. */
create or replace function public.can_see_shop_photo(p_path text)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.stops s join public.shop_orders o on o.id = s.shop_order_id where s.proof_photo_path = p_path and s.kind = 'retail_dropoff' and o.user_id = auth.uid()) $$;
create or replace function public.shop_door_photo(p_order uuid)
returns text language sql stable security definer set search_path = public
as $$ select s.proof_photo_path from public.stops s join public.shop_orders o on o.id = s.shop_order_id where o.id = p_order and o.user_id = auth.uid() and s.kind = 'retail_dropoff' and s.status = 'completed' $$;
drop policy if exists "order owner reads store photo" on storage.objects;
create policy "order owner reads store photo" on storage.objects for select to authenticated using (bucket_id = 'custody-photos' and public.can_see_shop_photo(name));

do $$
declare
  f text;
begin
  foreach f in array array['private.same_day(text)', 'private.same_day_int(text)', 'private.same_day_on(uuid)', 'private.oc_now()', 'private.chain_shown(text)', 'private.shop_due(public.shop_orders)', 'private.flat_miles(double precision, double precision, double precision, double precision)',
    'private.branch_detour(uuid, uuid)', 'private.next_laundry_stop(uuid)', 'private.price_same_day(uuid, uuid, jsonb, boolean, jsonb)', 'private.same_day_steps()', 'private.same_day_secured(uuid)', 'private.same_day_room(public.shop_orders, uuid)',
    'private.make_same_day_stops(uuid)', 'private.shop_paid()', 'private.forget_same_day_door()', 'public.can_see_chain(text)', 'public.my_laundry_run()', 'public.same_day_shop()', 'public.join_pharmacy_waitlist()', 'public.same_day_branches(uuid, uuid, jsonb, boolean)',
    'public.quote_same_day(uuid, uuid, jsonb, boolean, jsonb)', 'public.open_same_day_order(uuid, uuid, jsonb, integer, uuid, boolean, jsonb, jsonb)', 'public.mark_shop_money(uuid, boolean)', 'public.ops_start_same_day(uuid)', 'public.ops_clear_total(uuid, uuid, integer)',
    'public.ops_offer_swap(uuid, uuid, integer, integer)', 'public.answer_swap(uuid, boolean)', 'public.ops_log_receipt(uuid, uuid, jsonb, integer, integer, text, text, text)', 'public.ops_cancel_same_day(uuid)', 'public.ops_ready_same_day(uuid, uuid)', 'public.refund_same_day_items(uuid, jsonb, text)',
    'public.same_day_tick()', 'public.same_day_queue()', 'public.save_chain_items(text, jsonb)', 'public.set_chain_item(uuid, text, text, text)', 'public.set_chain(text, text, text, text)', 'public.save_branch(text, text, text, text, double precision, double precision, jsonb, text, text)',
    'public.confirm_branch(uuid, boolean)', 'public.same_day_numbers(date, date)', 'public.can_see_shop_photo(text)', 'public.shop_door_photo(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['can_see_chain(text)', 'my_laundry_run()', 'same_day_shop()', 'join_pharmacy_waitlist()', 'ops_start_same_day(uuid)', 'ops_clear_total(uuid, uuid, integer)', 'ops_offer_swap(uuid, uuid, integer, integer)', 'answer_swap(uuid, boolean)',
    'ops_log_receipt(uuid, uuid, jsonb, integer, integer, text, text, text)', 'ops_cancel_same_day(uuid)', 'ops_ready_same_day(uuid, uuid)', 'refund_same_day_items(uuid, jsonb, text)', 'same_day_queue()', 'save_chain_items(text, jsonb)', 'set_chain_item(uuid, text, text, text)',
    'set_chain(text, text, text, text)', 'save_branch(text, text, text, text, double precision, double precision, jsonb, text, text)', 'confirm_branch(uuid, boolean)', 'same_day_numbers(date, date)', 'can_see_shop_photo(text)', 'shop_door_photo(uuid)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['same_day_branches(uuid, uuid, jsonb, boolean)', 'quote_same_day(uuid, uuid, jsonb, boolean, jsonb)', 'open_same_day_order(uuid, uuid, jsonb, integer, uuid, boolean, jsonb, jsonb)', 'mark_shop_money(uuid, boolean)', 'same_day_tick()'] loop
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'same-day';
    perform cron.schedule('same-day', '* * * * *', 'select public.same_day_tick()');
  else
    raise notice 'pg_cron is not installed. Same-day orders will not time out on their own.';
  end if;
end;
$$;

-- #221's count of looks at a link is private already. Launch security (0104) asks every table for a row lock too.
alter table if exists private.tracking_link_hits enable row level security;
