-- Charge-after-count laundry, server-priced retail catalog, and payment-column locks.
--
-- Laundry is not charged at schedule time. Scheduling stores a payment method
-- (SetupIntent). WashHQ records the real bag count later; stripe-record-bag-count
-- computes the ladder in cents and creates the PaymentIntent. The webhook marks
-- the order paid only when that PaymentIntent matches the stored amount and customer.
--
-- Clients (authenticated / anon) cannot write payment columns or invent a paid
-- retail order. service_role (edge functions) and the postgres role can.

-- ── Laundry payment state ──────────────────────────────────
alter table orders
  add column if not exists payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'method_saved', 'charging', 'charged', 'failed')),
  add column if not exists stripe_payment_method_id text,
  add column if not exists amount_cents integer check (amount_cents is null or amount_cents >= 0),
  add column if not exists rush boolean not null default false,
  add column if not exists estimated_bag_count integer,
  add column if not exists counted_at timestamptz,
  add column if not exists promo_code text,
  add column if not exists stripe_tip_payment_intent_id text,
  add column if not exists pending_tip_cents integer not null default 0 check (pending_tip_cents >= 0);

-- ── WashHQ staff (edge function also accepts WASHHQ_FN_SECRET) ──
alter table profiles add column if not exists is_washhq boolean not null default false;

create or replace function public.is_washhq() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_washhq from profiles where id = auth.uid()), false)
$$;

-- ── Freeze payment fields for end-user JWTs ───────────────
create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
begin
  -- End-user JWTs cannot write payment columns. service_role (edge functions)
  -- and direct SQL (no JWT) can. auth.role() is null outside an API request.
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
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_protect_payment on orders;
create trigger orders_protect_payment
  before insert or update on orders
  for each row execute procedure public.protect_order_payment_fields();

-- ── Retail: server catalog is the price source of truth ───
create table if not exists retail_products (
  id               text primary key,
  retailer_id      text not null,
  name             text not null,
  unit_price_cents integer not null check (unit_price_cents >= 0),
  active           boolean not null default true
);

alter table retail_products enable row level security;
drop policy if exists "read active retail products" on retail_products;
create policy "read active retail products" on retail_products
  for select to authenticated using (active);

-- Demo marketplace catalog (same SKUs as the consumer app). Edit prices here;
-- stripe-charge-cart ignores prices sent by the client.
insert into retail_products (id, retailer_id, name, unit_price_cents) values
  ('wm1', 'walmart', 'Whole Milk, 1 gal', 348),
  ('wm2', 'walmart', 'Eggs, dozen', 294),
  ('wm3', 'walmart', 'Paper Towels, 6-pack', 997),
  ('wm4', 'walmart', 'Laundry Detergent, 92 oz', 1197),
  ('tg1', 'target', 'Hand Soap Refill', 549),
  ('tg2', 'target', 'Trash Bags, 45 ct', 899),
  ('tg3', 'target', 'Phone Charger USB-C', 1499),
  ('co1', 'costco', 'Rotisserie Chicken', 499),
  ('co2', 'costco', 'Bottled Water, 40-pack', 649),
  ('co3', 'costco', 'Olive Oil, 2 L', 1799),
  ('hd1', 'homedepot', 'LED Bulbs, 4-pack', 1298),
  ('hd2', 'homedepot', 'Air Filter 20x25', 1897),
  ('hd3', 'homedepot', 'Cordless Drill', 7900),
  ('lw1', 'lowes', 'Smart Plug, 2-pack', 1998),
  ('lw2', 'lowes', 'Garden Hose, 50 ft', 2648),
  ('lw3', 'lowes', 'Paint Roller Kit', 1498),
  ('ul1', 'ulta', 'Daily Moisturizer SPF 30', 1600),
  ('ul2', 'ulta', 'Shampoo + Conditioner Duo', 2200),
  ('ul3', 'ulta', 'Vitamin C Serum', 2450),
  ('kh1', 'kohls', 'Cotton Crew Socks, 6pk', 1399),
  ('kh2', 'kohls', 'Bath Towel Set', 2499),
  ('bb1', 'bestbuy', 'Wireless Earbuds', 4999),
  ('bb2', 'bestbuy', 'HDMI Cable 6 ft', 1199),
  ('bb3', 'bestbuy', '65W USB-C Charger', 2999),
  ('cv1', 'cvs', 'Allergy Relief, 30 ct', 1249),
  ('cv2', 'cvs', 'Vitamin D3', 949),
  ('cv3', 'cvs', 'Toothpaste, 2-pack', 699)
on conflict (id) do update set
  retailer_id = excluded.retailer_id,
  name = excluded.name,
  unit_price_cents = excluded.unit_price_cents,
  active = true;

create or replace function public.protect_retail_payment_fields()
returns trigger
language plpgsql
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status := 'pending_payment';
    new.stripe_payment_intent_id := null;
    new.subtotal_cents := 0;
    return new;
  end if;

  new.subtotal_cents := old.subtotal_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.user_id := old.user_id;
  if new.status = 'paid' and old.status is distinct from 'paid' then
    new.status := old.status;
  end if;
  if old.status in ('paid', 'out_for_delivery', 'delivered') and new.status = 'pending_payment' then
    new.status := old.status;
  end if;
  return new;
end;
$$;

drop trigger if exists retail_orders_protect_payment on retail_orders;
create trigger retail_orders_protect_payment
  before insert or update on retail_orders
  for each row execute procedure public.protect_retail_payment_fields();

-- Customers can read their retail orders. Creating and pricing them is the
-- edge function's job (service role). Drivers keep their existing update policy
-- for delivery status; the trigger still blocks them from marking an order paid.
drop policy if exists "own retail" on retail_orders;
drop policy if exists "read own retail" on retail_orders;
create policy "read own retail" on retail_orders
  for select using (auth.uid() = user_id);

drop policy if exists "own retail items" on retail_order_items;
drop policy if exists "read own retail items" on retail_order_items;
create policy "read own retail items" on retail_order_items
  for select using (
    exists (select 1 from retail_orders r where r.id = retail_order_id and r.user_id = auth.uid())
  );
