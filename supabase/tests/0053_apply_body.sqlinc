-- Marketplace: partners, their stores, opening hours, and products.
--
-- What a shopper can see is decided here, once, by public.store_is_live():
-- the marketplace is on, Rapidual approved the partner, and the store is live.
-- Nothing is seeded. An empty marketplace shows nothing.
--
-- Off until this is run in the SQL editor:
--   update public.app_settings set value = 'true' where key = 'marketplace_open';
--
-- Ordering isn't built yet. Keep it off until checkout ships.

insert into public.app_settings (key, value) values ('marketplace_open', 'false') on conflict (key) do nothing;
create extension if not exists pg_trgm with schema extensions;
-- Loads it in this session. When it was already installed, setting its threshold below is refused without this.
select extensions.similarity('a', 'a');

create table if not exists public.partners (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 2 and 80),
  contact_name text not null check (length(contact_name) between 2 and 120),
  phone text not null check (phone ~ '^[0-9]{10}$'),
  status text not null default 'applied' check (status in ('applied', 'approved', 'paused', 'declined')),
  -- Hundredths of a percent, so 1500 is 15%. Founder default, December 2026. Set per partner.
  commission_bps integer not null default 1500 check (commission_bps between 0 and 5000),
  review_note text check (length(review_note) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.partner_members (
  partner_id uuid not null references public.partners (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'staff')),
  added_at timestamptz not null default now(),
  primary key (partner_id, user_id)
);
-- One person runs one partner. A second store goes under the same partner.
create unique index if not exists partner_members_one on public.partner_members (user_id);

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.partners (id) on delete cascade,
  name text not null check (length(name) between 2 and 80),
  category text not null check (category in ('gifts', 'kids', 'party', 'flowers', 'books', 'home', 'beauty', 'clothing', 'pets', 'sports', 'grocery', 'other')),
  about text check (length(about) <= 500),
  phone text check (phone ~ '^[0-9]{10}$'),
  line1 text not null check (length(line1) between 3 and 120),
  city text not null check (length(city) between 2 and 60),
  zip text not null check (zip ~ '^[0-9]{5}$'),
  lat double precision not null check (lat between 32 and 35),
  lng double precision not null check (lng between -120 and -116),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'live', 'paused', 'returned')),
  review_note text check (length(review_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists stores_partner on public.stores (partner_id);

-- 0 is Sunday. A day with no row is closed. A store that closes after midnight isn't supported.
create table if not exists public.store_hours (
  store_id uuid not null references public.stores (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  opens time not null,
  closes time not null,
  primary key (store_id, weekday),
  check (closes > opens)
);
create table if not exists public.store_closed_days (
  store_id uuid not null references public.stores (id) on delete cascade,
  day date not null,
  primary key (store_id, day)
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  source text not null default 'manual' check (source in ('manual', 'csv', 'shopify', 'square', 'woocommerce', 'clover')),
  -- The store's own id for it: a SKU in a file, or the shop system's id.
  external_id text not null check (length(external_id) between 1 and 120),
  name text not null check (length(name) between 2 and 120),
  description text check (length(description) <= 1000),
  price_cents integer not null check (price_cents between 1 and 1000000),
  image_url text check (image_url ~ '^https://[^[:space:]]+$' and length(image_url) between 12 and 500),
  -- Null means the store doesn't count it.
  stock integer check (stock between 0 and 100000),
  status text not null default 'draft' check (status in ('draft', 'live', 'hidden')),
  -- Set by an admin. The store can't publish it again.
  blocked_reason text check (length(blocked_reason) between 2 and 200),
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (store_id, source, external_id)
);
create index if not exists products_store on public.products (store_id, status);
create index if not exists products_search on public.products using gin (lower(name) extensions.gin_trgm_ops) where status = 'live';
comment on table public.products is 'Written only by save_products(), set_product_status(), and block_product().';

-- ── Who sees what ──────────────────────────────────────────
create or replace function public.store_is_live(p_store uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.stores s join public.partners p on p.id = s.partner_id
    where s.id = p_store and s.status = 'live' and p.status = 'approved'
      and coalesce((select a.value = 'true'::jsonb from public.app_settings a where a.key = 'marketplace_open'), false)
  );
$$;
create or replace function public.is_partner(p_partner uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (select 1 from public.partner_members m where m.partner_id = p_partner and m.user_id = auth.uid()) $$;
create or replace function public.runs_store(p_store uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (select 1 from public.stores s join public.partner_members m on m.partner_id = s.partner_id where s.id = p_store and m.user_id = auth.uid()) $$;
-- Policies run as the caller, so the caller has to be able to ask. Each answers yes or no about the caller, or about a live store.
revoke all on function public.store_is_live(uuid) from public, anon;
revoke all on function public.is_partner(uuid) from public, anon;
revoke all on function public.runs_store(uuid) from public, anon;
grant execute on function public.store_is_live(uuid) to authenticated;
grant execute on function public.is_partner(uuid) to authenticated;
grant execute on function public.runs_store(uuid) to authenticated;

alter table public.partners enable row level security;
alter table public.partner_members enable row level security;
alter table public.stores enable row level security;
alter table public.store_hours enable row level security;
alter table public.store_closed_days enable row level security;
alter table public.products enable row level security;
revoke all on table public.partners, public.partner_members, public.stores, public.store_hours, public.store_closed_days, public.products from public, anon, authenticated;
grant select on table public.partners, public.partner_members, public.stores, public.store_hours, public.store_closed_days, public.products to authenticated;
grant all on table public.partners, public.partner_members, public.stores, public.store_hours, public.store_closed_days, public.products to service_role;
drop policy if exists "partner or admin reads partner" on public.partners;
create policy "partner or admin reads partner" on public.partners for select to authenticated using (public.is_partner(id) or public.is_admin());
drop policy if exists "member or admin reads members" on public.partner_members;
create policy "member or admin reads members" on public.partner_members for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "live, own, or admin reads stores" on public.stores;
create policy "live, own, or admin reads stores" on public.stores for select to authenticated
  using (public.store_is_live(id) or public.is_partner(partner_id) or public.is_admin());
drop policy if exists "live, own, or admin reads hours" on public.store_hours;
create policy "live, own, or admin reads hours" on public.store_hours for select to authenticated
  using (public.store_is_live(store_id) or public.runs_store(store_id) or public.is_admin());
drop policy if exists "live, own, or admin reads closed days" on public.store_closed_days;
create policy "live, own, or admin reads closed days" on public.store_closed_days for select to authenticated
  using (public.store_is_live(store_id) or public.runs_store(store_id) or public.is_admin());
drop policy if exists "live, own, or admin reads products" on public.products;
create policy "live, own, or admin reads products" on public.products for select to authenticated
  using ((status = 'live' and blocked_reason is null and public.store_is_live(store_id)) or public.runs_store(store_id) or public.is_admin());

-- ── The partner ────────────────────────────────────────────
create or replace function public.apply_as_partner(p_name text, p_contact text, p_phone text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in to apply' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('apply_as_partner:' || auth.uid()::text, 0));
  -- Sending twice is one application.
  select m.partner_id into v_id from public.partner_members m where m.user_id = auth.uid();
  if v_id is not null then
    return v_id;
  end if;
  insert into public.partners (name, contact_name, phone)
  values (btrim(p_name), btrim(p_contact), right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10)) returning id into v_id;
  insert into public.partner_members (partner_id, user_id) values (v_id, auth.uid());
  return v_id;
end;
$$;

/* p_hours: [{"weekday": 1, "opens": "10:00", "closes": "18:00"}]. A day left out is closed. */
create or replace function public.save_store(
  p_store uuid, p_name text, p_category text, p_line1 text, p_city text, p_zip text, p_lat double precision, p_lng double precision,
  p_hours jsonb, p_about text default null, p_phone text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_partner uuid;
  v_id uuid := p_store;
  v_phone text := nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10), '');
begin
  select m.partner_id into v_partner from public.partner_members m where m.user_id = auth.uid();
  if v_partner is null then
    raise exception 'Only a partner can add a store' using errcode = '42501';
  end if;
  if jsonb_typeof(p_hours) is distinct from 'array' then
    raise exception 'Add opening hours' using errcode = '22023', hint = 'hours';
  end if;
  if v_id is null then
    if (select count(*) from public.stores s where s.partner_id = v_partner) >= 20 then
      raise exception 'Call us to add more stores' using errcode = 'P0001', hint = 'limit';
    end if;
    insert into public.stores (partner_id, name, category, about, phone, line1, city, zip, lat, lng)
    values (v_partner, btrim(p_name), p_category, nullif(btrim(p_about), ''), v_phone, btrim(p_line1), btrim(p_city), p_zip, p_lat, p_lng) returning id into v_id;
  else
    -- A live store that moves or changes its name is looked at again.
    update public.stores s set
      status = case when s.status = 'live' and (s.name, s.line1, s.zip) is distinct from (btrim(p_name), btrim(p_line1), p_zip) then 'submitted' else s.status end,
      name = btrim(p_name), category = p_category, about = nullif(btrim(p_about), ''), phone = v_phone,
      line1 = btrim(p_line1), city = btrim(p_city), zip = p_zip, lat = p_lat, lng = p_lng, updated_at = now()
    where s.id = v_id and s.partner_id = v_partner;
    if not found then
      raise exception 'That isn''t your store' using errcode = '42501';
    end if;
  end if;
  delete from public.store_hours where store_id = v_id;
  insert into public.store_hours (store_id, weekday, opens, closes)
  select v_id, h.weekday, h.opens, h.closes from jsonb_to_recordset(p_hours) as h(weekday smallint, opens time, closes time);
  return v_id;
end;
$$;

/*
 * Adds and updates products from a file or a shop system, up to 500 at a time.
 * New ones wait as drafts for the store to look over. Ones already there keep
 * their status, so a nightly price change goes live and a hidden one stays hidden.
 * Every row is checked first. One bad row and nothing is saved.
 */
create or replace function public.save_products(p_store uuid, p_source text, p_rows jsonb)
returns table (added integer, updated integer)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.runs_store(p_store) and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Send 1 to 500 products at a time' using errcode = '22023', hint = 'size';
  end if;
  if (select count(*) <> count(distinct r ->> 'external_id') from jsonb_array_elements(p_rows) r) then
    raise exception 'Two products have the same id' using errcode = '22023', hint = 'duplicate';
  end if;
  -- Two uploads for one store take turns.
  perform pg_advisory_xact_lock(hashtextextended('save_products:' || p_store::text, 0));
  if (select count(*) from public.products x where x.store_id = p_store) + jsonb_array_length(p_rows) > 20000 then
    raise exception 'Call us about a catalog this large' using errcode = 'P0001', hint = 'limit';
  end if;
  return query
  with saved as (
    insert into public.products as x (store_id, source, external_id, name, description, price_cents, image_url, stock)
    select p_store, p_source, btrim(r.external_id), btrim(r.name), nullif(left(btrim(r.description), 1000), ''), r.price_cents, nullif(btrim(r.image_url), ''), r.stock
    from jsonb_to_recordset(p_rows) as r(external_id text, name text, description text, price_cents integer, image_url text, stock integer)
    on conflict (store_id, source, external_id) do update set
      name = excluded.name, description = excluded.description, price_cents = excluded.price_cents, image_url = excluded.image_url, stock = excluded.stock, synced_at = now()
    returning (x.xmax = 0) as is_new
  )
  select count(*) filter (where is_new)::integer, count(*) filter (where not is_new)::integer from saved;
end;
$$;

/* Publishes or hides. A blocked product stays off whatever the store asks. Returns how many changed. */
create or replace function public.set_product_status(p_store uuid, p_products uuid[], p_status text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.runs_store(p_store) then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('live', 'hidden') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  update public.products set status = p_status
  where store_id = p_store and id = any (p_products) and status <> p_status and (blocked_reason is null or p_status = 'hidden');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.submit_store(p_store uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.stores;
begin
  if not public.runs_store(p_store) then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  select * into v from public.stores where id = p_store for update;
  if v.status not in ('draft', 'returned') then
    return; -- Already sent, or already live.
  end if;
  if not exists (select 1 from public.store_hours h where h.store_id = p_store) then
    raise exception 'Add opening hours first' using errcode = '22023', hint = 'hours';
  end if;
  if not exists (select 1 from public.products x where x.store_id = p_store and x.status = 'live' and x.blocked_reason is null) then
    raise exception 'Publish at least one product first' using errcode = '22023', hint = 'products';
  end if;
  update public.stores set status = 'submitted', review_note = null, updated_at = now() where id = p_store;
  perform private.tell(p.id, 'A store is ready to review', v.name || ' in ' || v.city || ' is waiting for you.', '/stores',
    'store-submitted-' || p_store || '-' || extract(epoch from now())::bigint || '-' || p.id)
  from public.profiles p where p.is_admin;
end;
$$;

-- ── The admin ──────────────────────────────────────────────
create or replace function public.review_partner(p_partner uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  if not public.is_admin() then
    raise exception 'Only an admin can review a partner' using errcode = '42501';
  end if;
  if public.is_partner(p_partner) then
    raise exception 'Someone else has to review yours' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('approved', 'paused', 'declined') then
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
  if p_status <> 'approved' and v_note is null then
    raise exception 'Tell them why' using errcode = '22023';
  end if;
  update public.partners set status = p_status, review_note = v_note, reviewed_by = auth.uid(), reviewed_at = now() where id = p_partner;
  if not found then
    raise exception 'That partner is gone' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.review_store(p_store uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.stores;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  if not public.is_admin() then
    raise exception 'Only an admin can review a store' using errcode = '42501';
  end if;
  if public.runs_store(p_store) then
    raise exception 'Someone else has to review yours' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('live', 'returned', 'paused') then
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
  if p_status <> 'live' and v_note is null then
    raise exception 'Tell them why' using errcode = '22023';
  end if;
  select * into v from public.stores where id = p_store for update;
  if v.id is null then
    raise exception 'That store is gone' using errcode = '22023';
  end if;
  if p_status = 'live' and not exists (select 1 from public.partners p where p.id = v.partner_id and p.status = 'approved') then
    raise exception 'Approve the partner first' using errcode = '22023';
  end if;
  if p_status = 'live' and v.status = 'draft' then
    raise exception 'They haven''t sent this store yet' using errcode = '22023';
  end if;
  update public.stores set status = p_status, review_note = v_note, updated_at = now() where id = p_store;
end;
$$;

/* Takes one product off, with a reason the store can see. A null reason puts it back. */
create or replace function public.block_product(p_product uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can do that' using errcode = '42501';
  end if;
  update public.products set blocked_reason = nullif(btrim(p_reason), '') where id = p_product;
end;
$$;

-- ── The shopper ────────────────────────────────────────────
/* Open at this moment, on Pacific time. */
create or replace function public.store_open_at(p_store uuid, p_at timestamptz default now())
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1 from public.store_hours h
    where h.store_id = p_store
      and h.weekday = extract(dow from p_at at time zone 'America/Los_Angeles')
      and (p_at at time zone 'America/Los_Angeles')::time >= h.opens and (p_at at time zone 'America/Los_Angeles')::time < h.closes
  ) and not exists (
    select 1 from public.store_closed_days d where d.store_id = p_store and d.day = (p_at at time zone 'America/Los_Angeles')::date
  );
$$;

/* Live stores, open ones first, then nearest. */
create or replace function public.live_stores(p_lat double precision default null, p_lng double precision default null)
returns table (id uuid, name text, category text, about text, line1 text, city text, open_now boolean, miles double precision, products integer)
language sql
stable
security invoker
set search_path = public
as $$
  with near as (
    select s.*, public.store_open_at(s.id) as is_open,
      case when p_lat is null or p_lng is null then null
        else 3959 * acos(least(1, greatest(-1, cos(radians(p_lat)) * cos(radians(s.lat)) * cos(radians(s.lng) - radians(p_lng)) + sin(radians(p_lat)) * sin(radians(s.lat))))) end as away
    from public.stores s where public.store_is_live(s.id)
  )
  select n.id, n.name, n.category, n.about, n.line1, n.city, n.is_open, round(n.away::numeric, 1)::double precision,
    (select count(*)::integer from public.products x where x.store_id = n.id and x.status = 'live' and x.blocked_reason is null)
  from near n order by n.is_open desc, n.away nulls last, n.name limit 100;
$$;

/* Forgives typos. In stock before sold out, and the closest match first. */
create or replace function public.search_products(p_query text, p_store uuid default null)
returns table (id uuid, store_id uuid, store_name text, name text, price_cents integer, image_url text, in_stock boolean)
language sql
stable
security invoker
set search_path = public, extensions
set pg_trgm.word_similarity_threshold = 0.45
as $$
  select x.id, x.store_id, s.name, x.name, x.price_cents, x.image_url, coalesce(x.stock > 0, true)
  from public.products x join public.stores s on s.id = x.store_id,
    lateral (select left(lower(btrim(p_query)), 80) as q) typed
  where length(typed.q) >= 2 and typed.q <% lower(x.name)
    and x.status = 'live' and x.blocked_reason is null
    and (p_store is null or x.store_id = p_store) and public.store_is_live(x.store_id)
  order by coalesce(x.stock > 0, true) desc, word_similarity(typed.q, lower(x.name)) desc, x.name
  limit 60;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'apply_as_partner(text, text, text)', 'save_store(uuid, text, text, text, text, text, double precision, double precision, jsonb, text, text)',
    'save_products(uuid, text, jsonb)', 'set_product_status(uuid, uuid[], text)', 'submit_store(uuid)', 'review_partner(uuid, text, text)',
    'review_store(uuid, text, text)', 'block_product(uuid, text)', 'store_open_at(uuid, timestamptz)', 'live_stores(double precision, double precision)',
    'search_products(text, uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end;
$$;
