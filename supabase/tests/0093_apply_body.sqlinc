-- What a local store has over a warehouse: it's here, and it's today. All of it is off until shop_plus is on (0086).
--
-- * shop_today()     "Order by 5 PM, and it comes today", from the store's own hours and our own cutoff. Never a guess.
-- * shop_finds()     Things in stock at open stores nearby, a few from each, newest first.
-- * store_demand()   What shoppers near a store searched for and nobody had. Only words, only once three people looked.
-- * store_pulse()    A store's week: orders, sales, how fast it answers, and how often it had what was ordered.
-- * stock by barcode Scan a shelf, set the count.
-- * gift notes       Written after ordering, printed by the store, gone with the account.

-- ── Today ──
create or replace function public.shop_today(p_zip text)
returns table (store_id uuid, order_by timestamptz)
language sql stable security definer set search_path = public
as $$
  with clock as (select (now() at time zone 'America/Los_Angeles') as t, coalesce((private.shop_setting('order_from') #>> '{}')::time, '09:00') as from_t, coalesce((private.shop_setting('order_until') #>> '{}')::time, '17:00') as until_t)
  select s.id, (c.t::date + least(c.until_t, h.closes - make_interval(mins => private.shop_int('confirm_minutes')))) at time zone 'America/Los_Angeles'
  from clock c cross join public.stores s
  join public.store_hours h on h.store_id = s.id and h.weekday = extract(dow from c.t)
  where public.shop_plus()
    -- The same rules checkout uses. If it would say no, this says nothing.
    and (coalesce((private.shop_setting('enabled'))::boolean, false) or coalesce(private.shop_setting('testers') ? auth.uid()::text, false))
    and private.shop_setting('tax_bps') ->> p_zip is not null
    and exists (select 1 from public.service_area_zips z where z.zip = p_zip and z.active)
    and public.closed_date_name(c.t::date) is null
    and public.store_is_live(s.id) and public.store_open_at(s.id)
    and c.t::time >= c.from_t
    -- A store that closes just after midnight, or within the time it has to answer, isn't promised.
    and h.closes > make_interval(mins => private.shop_int('confirm_minutes'))::time
    and c.t::time < least(c.until_t, h.closes - make_interval(mins => private.shop_int('confirm_minutes')))
$$;

create or replace function public.shop_finds(p_lat double precision default null, p_lng double precision default null, p_limit integer default 20)
returns table (id uuid, store_id uuid, store_name text, name text, price_cents integer, image_url text, in_stock boolean)
language sql stable security definer set search_path = public
as $$
  with ranked as (
    select x.*, s.name as shop, row_number() over (partition by x.store_id order by (x.image_url is not null) desc, x.created_at desc, x.id) as nth,
      case when p_lat is null or p_lng is null then 0 else ((s.lat - p_lat) * 69.0) ^ 2 + ((s.lng - p_lng) * 57.5) ^ 2 end as far
    from public.products x join public.stores s on s.id = x.store_id
    where public.shop_plus() and x.status = 'live' and x.blocked_reason is null and coalesce(x.stock, 1) > 0 and public.store_is_live(s.id) and public.store_open_at(s.id)
  )
  -- One from each store before a second from any, so a big catalog can't crowd out a small shop.
  select r.id, r.store_id, r.shop, r.name, r.price_cents, r.image_url, true from ranked r where r.nth <= 6 order by r.nth, r.far, r.id limit least(greatest(coalesce(p_limit, 20), 1), 40)
$$;

-- ── What people looked for ──
create table if not exists private.shop_searches (
  user_id uuid not null references auth.users (id) on delete cascade,
  term    text not null check (length(term) between 3 and 40),
  day     date not null default (now() at time zone 'America/Los_Angeles')::date,
  found   integer not null check (found >= 0),
  primary key (user_id, term, day)
);
create index if not exists shop_searches_day on private.shop_searches (day, term);
alter table private.shop_searches enable row level security;
revoke all on table private.shop_searches from public, anon, authenticated;
comment on table private.shop_searches is 'What shoppers searched for in Shop. Kept 60 days. Stores see a word only once three people have looked for it.';

create or replace function public.note_search(p_term text, p_found integer)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_term text := regexp_replace(lower(btrim(coalesce(p_term, ''))), '\s+', ' ', 'g');
begin
  -- Words only. A number, an email, or an address isn't something to pass on.
  if auth.uid() is null or not public.shop_plus() or v_term !~ '^[a-z][a-z ''&-]{1,38}[a-z]$' then return; end if;
  if (select count(*) from private.shop_searches s where s.user_id = auth.uid() and s.day = (now() at time zone 'America/Los_Angeles')::date) >= 60 then return; end if;
  insert into private.shop_searches (user_id, term, found) values (auth.uid(), v_term, least(greatest(coalesce(p_found, 0), 0), 1000))
  on conflict (user_id, term, day) do update set found = excluded.found;
  delete from private.shop_searches s where s.day < (now() at time zone 'America/Los_Angeles')::date - 60 and s.user_id = auth.uid();
end;
$$;

create or replace function public.store_demand(p_store uuid)
returns table (term text, people integer)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.runs_store(p_store) and not public.is_admin() then raise exception 'That isn''t your store' using errcode = '42501'; end if;
  if not public.shop_plus() then return; end if;
  return query
  select s.term, count(distinct s.user_id)::integer from private.shop_searches s
  where s.day > (now() at time zone 'America/Los_Angeles')::date - 30 and s.found = 0
    -- The people who run stores don't count as shoppers.
    and not exists (select 1 from public.partner_members m where m.user_id = s.user_id)
  group by s.term having count(distinct s.user_id) >= 3
  order by 2 desc, 1 limit 12;
end;
$$;

-- ── A store's week ──
create or replace function public.store_pulse(p_store uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_week date := date_trunc('week', now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.runs_store(p_store) and not public.is_admin() then raise exception 'That isn''t your store' using errcode = '42501'; end if;
  if not public.shop_plus() then return null; end if;
  return (
    with mine as (
      select t.state, t.answered_at, o.placed_at, o.id, (o.placed_at at time zone 'America/Los_Angeles')::date >= v_week as this_week,
        exists (select 1 from private.shop_payments p where p.order_id = o.id and p.status = 'captured') as paid
      from public.shop_order_stores t join public.shop_orders o on o.id = t.order_id
      where t.store_id = p_store and o.placed_at >= ((v_week - 7)::timestamp at time zone 'America/Los_Angeles')
    ), sold as (
      select m.this_week, sum((i.confirmed_qty - i.refunded_qty) * i.price_cents)::integer as cents
      from mine m join public.shop_order_items i on i.order_id = m.id and i.store_id = p_store where m.paid and i.confirmed_qty is not null group by 1
    )
    select jsonb_build_object(
      'orders', (select count(*) from mine where this_week and state = 'confirmed'), 'orders_before', (select count(*) from mine where not this_week and state = 'confirmed'),
      'cents', coalesce((select cents from sold where this_week), 0), 'cents_before', coalesce((select cents from sold where not this_week), 0),
      'answer_minutes', (select round(percentile_cont(0.5) within group (order by extract(epoch from answered_at - placed_at) / 60)) from mine where answered_at is not null and state in ('confirmed', 'declined')),
      -- Of everything ordered here in two weeks, how much was on the shelf.
      'had_percent', (select round(100.0 * sum(least(i.confirmed_qty, i.qty)) / nullif(sum(i.qty), 0)) from mine m join public.shop_order_items i on i.order_id = m.id and i.store_id = p_store where i.confirmed_qty is not null and i.replaces is null),
      'missed', (select count(*) from mine where state = 'missed'),
      'low', (select count(*) from public.products x where x.store_id = p_store and x.status = 'live' and x.stock between 0 and 2)
    )
  );
end;
$$;

-- ── Stock, by barcode ──
alter table public.products add column if not exists barcode text check (barcode ~ '^[0-9A-Za-z._-]{4,64}$');
create unique index if not exists products_barcode on public.products (store_id, barcode) where barcode is not null;

create or replace function public.set_product_stock(p_product uuid, p_stock integer, p_barcode text default null)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_store uuid;
  v_source text;
begin
  select x.store_id, x.source into v_store, v_source from public.products x where x.id = p_product for update;
  if v_store is null or not public.runs_store(v_store) then raise exception 'That isn''t your product' using errcode = '42501'; end if;
  if v_source not in ('manual', 'csv') then raise exception 'This comes from your shop system. Change it there.' using errcode = 'P0001', hint = 'said'; end if;
  if p_stock is not null and p_stock not between 0 and 100000 then raise exception 'Enter a whole number.' using errcode = '22023', hint = 'said'; end if;
  if p_barcode is not null and exists (select 1 from public.products x where x.store_id = v_store and x.barcode = p_barcode and x.id <> p_product) then
    raise exception 'That barcode is already on another product.' using errcode = 'P0001', hint = 'said';
  end if;
  update public.products set stock = p_stock, barcode = coalesce(p_barcode, barcode), synced_at = now() where id = p_product;
end;
$$;

-- ── Gift notes ──
create table if not exists public.shop_gift_notes (
  order_id uuid primary key references public.shop_orders (id) on delete cascade,
  user_id  uuid not null references auth.users (id) on delete cascade,
  note     text not null check (length(note) between 1 and 300),
  updated_at timestamptz not null default now()
);
alter table public.shop_gift_notes enable row level security;
revoke all on table public.shop_gift_notes from public, anon, authenticated;
grant select on table public.shop_gift_notes to authenticated;
grant select, insert, update, delete on table public.shop_gift_notes to service_role;
drop policy if exists "own gift notes" on public.shop_gift_notes;
create policy "own gift notes" on public.shop_gift_notes for select to authenticated using (user_id = auth.uid());

create or replace function public.set_gift_note(p_order uuid, p_note text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders;
  v_note text := left(btrim(coalesce(p_note, '')), 300);
begin
  select * into o from public.shop_orders x where x.id = p_order and x.user_id = auth.uid() for update;
  if o.id is null or not public.shop_plus() then raise exception 'That order is gone' using errcode = 'P0002'; end if;
  if o.state <> 'placed' or exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.state = 'confirmed') then
    raise exception 'It''s already packed, so the note can''t change.' using errcode = 'P0001', hint = 'said';
  end if;
  if v_note = '' then delete from public.shop_gift_notes g where g.order_id = p_order; return; end if;
  insert into public.shop_gift_notes (order_id, user_id, note) values (p_order, auth.uid(), v_note)
  on conflict (order_id) do update set note = excluded.note, updated_at = now();
end;
$$;

/* The notes for orders a store is packing or has packed. The note, never who wrote it. */
create or replace function public.store_gift_notes(p_store uuid)
returns table (order_id uuid, note text)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.runs_store(p_store) and not public.is_admin() then raise exception 'That isn''t your store' using errcode = '42501'; end if;
  return query select g.order_id, g.note from public.shop_gift_notes g join public.shop_order_stores t on t.order_id = g.order_id and t.store_id = p_store
    join public.shop_orders o on o.id = g.order_id where t.state in ('waiting', 'confirmed') and o.placed_at > now() - interval '7 days';
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['shop_today(text)', 'shop_finds(double precision, double precision, integer)', 'note_search(text, integer)', 'store_demand(uuid)', 'store_pulse(uuid)',
    'set_product_stock(uuid, integer, text)', 'set_gift_note(uuid, text)', 'store_gift_notes(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end;
$$;
