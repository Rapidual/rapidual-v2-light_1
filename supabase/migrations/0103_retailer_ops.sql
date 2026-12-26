-- Local OC retailer ops: onboarding, catalog ingest, hours, out-of-stock, and statements.
--
-- Off until this is run in the SQL editor:
--   update public.app_settings set value = '{"enabled": true}' where key = 'retailer_ops';
--
-- Existing marketplace tables stay the source of truth. This file adds isolated
-- audit and statement tables, and RPCs that call the marketplace rules already
-- in 0053–0093. Christmas Day and New Year's Day stay on app_settings.closed_dates.
-- Nothing here opens the marketplace, partner applications, or payouts.

insert into public.app_settings (key, value) values ('retailer_ops', '{"enabled": false}') on conflict (key) do nothing;

create or replace function public.retailer_ops()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'retailer_ops'), false);
$$;

-- ── Isolated audit and statements ──────────────────────────
create table if not exists private.retailer_ops_events (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('onboard', 'hours', 'holidays', 'ingest', 'oos', 'statement')),
  actor uuid,
  partner_id uuid,
  store_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists retailer_ops_events_store on private.retailer_ops_events (store_id, created_at desc);

create table if not exists private.retailer_statements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null,
  partner_id uuid not null,
  period_start date not null,
  period_end date not null,
  version integer not null check (version >= 1),
  sales_cents integer not null,
  fee_cents integer not null,
  adjustment_cents integer not null,
  net_cents integer not null,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  body jsonb not null,
  closed_by uuid,
  closed_at timestamptz not null default now(),
  unique (store_id, period_start, period_end, version),
  unique (store_id, period_start, period_end, digest),
  check (period_end >= period_start)
);
create index if not exists retailer_statements_store on private.retailer_statements (store_id, period_start, period_end, version desc);

alter table private.retailer_ops_events enable row level security;
alter table private.retailer_statements enable row level security;
revoke all on table private.retailer_ops_events, private.retailer_statements from public, anon, authenticated;

create or replace function private.keep_retailer_ops()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'Retailer ops records can''t be changed' using errcode = '42501';
end;
$$;
drop trigger if exists retailer_ops_events_keep on private.retailer_ops_events;
create trigger retailer_ops_events_keep before update or delete on private.retailer_ops_events
  for each row execute function private.keep_retailer_ops();
drop trigger if exists retailer_statements_keep on private.retailer_statements;
create trigger retailer_statements_keep before update or delete on private.retailer_statements
  for each row execute function private.keep_retailer_ops();

create or replace function private.retailer_ops_need()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.retailer_ops() then
    raise exception 'Retailer ops isn''t on' using errcode = 'P0001', hint = 'off';
  end if;
end;
$$;

create or replace function private.retailer_ops_store(p_store uuid)
returns public.stores
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v public.stores;
begin
  perform private.retailer_ops_need();
  select * into v from public.stores where id = p_store;
  if v.id is null or not (public.runs_store(p_store) or public.is_admin()) then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  return v;
end;
$$;

create or replace function private.retailer_note(p_kind text, p_partner uuid, p_store uuid, p_detail jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  insert into private.retailer_ops_events (kind, actor, partner_id, store_id, detail)
  values (p_kind, auth.uid(), p_partner, p_store, coalesce(p_detail, '{}'::jsonb));
$$;

/* Platform closed dates, including Christmas Day and New Year's Day. */
create or replace function private.retailer_apply_holidays(p_store uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into public.store_closed_days (store_id, day)
  select p_store, c.closed_on from public.closed_dates() c
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function private.retailer_write_hours(p_store uuid, p_hours jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if jsonb_typeof(p_hours) is distinct from 'array' or jsonb_array_length(p_hours) < 1 then
    raise exception 'Add opening hours' using errcode = '22023', hint = 'hours';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_hours) as h(weekday smallint, opens time, closes time)
    where h.weekday is null or h.weekday not between 0 and 6 or h.opens is null or h.closes is null or h.closes <= h.opens
  ) or (select count(*) <> count(distinct h.weekday) from jsonb_to_recordset(p_hours) as h(weekday smallint)) then
    raise exception 'Those hours aren''t valid' using errcode = '22023', hint = 'hours';
  end if;
  delete from public.store_hours where store_id = p_store;
  insert into public.store_hours (store_id, weekday, opens, closes)
  select p_store, h.weekday, h.opens, h.closes from jsonb_to_recordset(p_hours) as h(weekday smallint, opens time, closes time);
end;
$$;

-- ── Onboarding ─────────────────────────────────────────────
/*
 * Admin, or a partner adding another of their own stores. A new partner is
 * created only by an admin, so public applications stay behind their own switch.
 * The store stays a draft. Holidays on the closed-dates list are written as days off.
 */
create or replace function public.retailer_onboard(
  p_owner uuid,
  p_partner_name text,
  p_contact text,
  p_phone text,
  p_store_name text,
  p_category text,
  p_line1 text,
  p_city text,
  p_zip text,
  p_lat double precision,
  p_lng double precision,
  p_hours jsonb,
  p_about text default null,
  p_store_phone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid := coalesce(p_owner, auth.uid());
  v_partner uuid;
  v_store uuid;
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_store_phone text := nullif(right(regexp_replace(coalesce(p_store_phone, ''), '\D', '', 'g'), 10), '');
  v_holidays integer;
begin
  perform private.retailer_ops_need();
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if v_owner is null or not exists (select 1 from auth.users u where u.id = v_owner) then
    raise exception 'That owner isn''t here' using errcode = '22023', hint = 'owner';
  end if;
  if not public.is_admin() and v_owner is distinct from auth.uid() then
    raise exception 'Only an admin can onboard another person' using errcode = '42501';
  end if;
  if p_zip is null or not exists (select 1 from public.service_area_zips z where z.zip = p_zip and z.active) then
    raise exception 'That ZIP isn''t in the Orange County area' using errcode = '22023', hint = 'zip';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('retailer_onboard:' || v_owner::text, 0));
  select m.partner_id into v_partner from public.partner_members m where m.user_id = v_owner;
  if v_partner is null then
    if not public.is_admin() then
      raise exception 'Only an admin can open a new partner this way' using errcode = '42501';
    end if;
    if length(btrim(coalesce(p_partner_name, ''))) not between 2 and 80
       or length(btrim(coalesce(p_contact, ''))) not between 2 and 120
       or v_phone !~ '^[0-9]{10}$' then
      raise exception 'Add the partner name, contact, and a 10-digit phone' using errcode = '22023', hint = 'partner';
    end if;
    insert into public.partners (name, contact_name, phone)
    values (btrim(p_partner_name), btrim(p_contact), v_phone) returning id into v_partner;
    insert into public.partner_members (partner_id, user_id) values (v_partner, v_owner);
  elsif not public.is_admin() and not public.is_partner(v_partner) then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;

  select s.id into v_store from public.stores s
  where s.partner_id = v_partner and s.name = btrim(p_store_name) and s.zip = p_zip
  order by s.created_at, s.id limit 1;

  if v_store is null then
    if (select count(*) from public.stores s where s.partner_id = v_partner) >= 20 then
      raise exception 'Call us to add more stores' using errcode = 'P0001', hint = 'limit';
    end if;
    insert into public.stores (partner_id, name, category, about, phone, line1, city, zip, lat, lng)
    values (v_partner, btrim(p_store_name), p_category, nullif(btrim(p_about), ''), v_store_phone,
      btrim(p_line1), btrim(p_city), p_zip, p_lat, p_lng)
    returning id into v_store;
  end if;

  perform private.retailer_write_hours(v_store, p_hours);
  v_holidays := private.retailer_apply_holidays(v_store);
  perform private.retailer_note('onboard', v_partner, v_store, jsonb_build_object(
    'owner', v_owner, 'zip', p_zip, 'holidays', v_holidays, 'status', (select status from public.stores where id = v_store)));
  return jsonb_build_object(
    'partner_id', v_partner,
    'store_id', v_store,
    'status', (select status from public.stores where id = v_store),
    'holidays', v_holidays
  );
end;
$$;

create or replace function public.retailer_set_hours(p_store uuid, p_hours jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.stores;
  v_holidays integer;
begin
  v := private.retailer_ops_store(p_store);
  perform private.retailer_write_hours(p_store, p_hours);
  v_holidays := private.retailer_apply_holidays(p_store);
  perform private.retailer_note('hours', v.partner_id, p_store, jsonb_build_object('holidays', v_holidays));
  return jsonb_build_object('store_id', p_store, 'holidays', v_holidays);
end;
$$;

create or replace function public.retailer_apply_holidays(p_store uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.stores;
  v_count integer;
begin
  v := private.retailer_ops_store(p_store);
  v_count := private.retailer_apply_holidays(p_store);
  perform private.retailer_note('holidays', v.partner_id, p_store, jsonb_build_object('added', v_count));
  return v_count;
end;
$$;

/* Hours, store days off, and Rapidual closed dates. */
create or replace function public.retailer_store_open_at(p_store uuid, p_at timestamptz default now())
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform private.retailer_ops_store(p_store);
  return public.store_open_at(p_store, p_at)
    and public.closed_date_name((p_at at time zone 'America/Los_Angeles')::date) is null;
end;
$$;

-- ── Catalog ingest ─────────────────────────────────────────
create or replace function public.retailer_ingest_catalog(p_store uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.stores;
  v_added integer := 0;
  v_updated integer := 0;
  v_barcodes integer := 0;
  v_n integer;
begin
  v := private.retailer_ops_store(p_store);
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) < 1 then
    raise exception 'Send at least one product' using errcode = '22023', hint = 'size';
  end if;
  v_n := jsonb_array_length(p_rows);
  if v_n > 5000 then
    raise exception 'Send 5,000 products at a time' using errcode = '22023', hint = 'size';
  end if;
  if (select count(*) <> count(distinct r ->> 'external_id') from jsonb_array_elements(p_rows) r) then
    raise exception 'Two products have the same id' using errcode = '22023', hint = 'duplicate';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) r
    where nullif(btrim(r ->> 'barcode'), '') is not null
      and btrim(r ->> 'barcode') !~ '^[0-9A-Za-z._-]{4,64}$'
  ) then
    raise exception 'A barcode isn''t valid' using errcode = '22023', hint = 'barcode';
  end if;
  if (
    select count(*) <> count(distinct btrim(r ->> 'barcode'))
    from jsonb_array_elements(p_rows) r
    where nullif(btrim(r ->> 'barcode'), '') is not null
  ) then
    raise exception 'Two products have the same barcode' using errcode = '22023', hint = 'barcode';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('save_products:' || p_store::text, 0));
  if (select count(*) from public.products x where x.store_id = p_store)
       + (select count(*) from jsonb_array_elements(p_rows) r
          where not exists (
            select 1 from public.products x
            where x.store_id = p_store and x.source = 'csv' and x.external_id = btrim(r ->> 'external_id')
          )) > 20000 then
    raise exception 'Call us about a catalog this large' using errcode = 'P0001', hint = 'limit';
  end if;

  -- Same write as save_products for a CSV, plus an admin may run it. One bad row rolls the lot back.
  with saved as (
    insert into public.products as x (store_id, source, external_id, name, description, price_cents, image_url, stock)
    select p_store, 'csv', btrim(r.external_id), btrim(r.name), nullif(left(btrim(r.description), 1000), ''), r.price_cents,
      case when r.image_url is null
        then (select o.image_url from public.products o where o.store_id = p_store and o.source = 'csv' and o.external_id = btrim(r.external_id))
        else nullif(btrim(r.image_url), '') end,
      r.stock
    from jsonb_to_recordset(p_rows) as r(external_id text, name text, description text, price_cents integer, image_url text, stock integer)
    on conflict (store_id, source, external_id) do update set
      name = excluded.name, description = excluded.description, price_cents = excluded.price_cents,
      image_url = excluded.image_url, stock = excluded.stock, synced_at = now()
    returning (x.xmax = 0) as is_new
  )
  select count(*) filter (where is_new)::integer, count(*) filter (where not is_new)::integer
    into v_added, v_updated from saved;

  if exists (
    select 1
    from jsonb_to_recordset(p_rows) as r(external_id text, barcode text)
    join public.products x on x.store_id = p_store and x.source = 'csv' and x.external_id = btrim(r.external_id)
    join public.products o on o.store_id = p_store and o.barcode = nullif(btrim(r.barcode), '') and o.id <> x.id
    where nullif(btrim(r.barcode), '') is not null
  ) then
    raise exception 'That barcode is already on another product.' using errcode = 'P0001', hint = 'barcode';
  end if;

  update public.products x set barcode = nullif(btrim(r.barcode), ''), synced_at = now()
  from jsonb_to_recordset(p_rows) as r(external_id text, barcode text)
  where x.store_id = p_store and x.source = 'csv' and x.external_id = btrim(r.external_id)
    and nullif(btrim(r.barcode), '') is not null
    and x.barcode is distinct from nullif(btrim(r.barcode), '');
  get diagnostics v_barcodes = row_count;

  perform private.retailer_note('ingest', v.partner_id, p_store, jsonb_build_object(
    'kind', 'csv', 'rows', v_n, 'added', v_added, 'updated', v_updated, 'barcodes', v_barcodes,
    'digest', encode(extensions.digest(convert_to(p_rows::text, 'UTF8'), 'sha256'), 'hex')));
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'barcodes', v_barcodes, 'rows', v_n);
end;
$$;

create or replace function public.retailer_ingest_barcodes(p_store uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.stores;
  v_updated integer := 0;
  v_missing integer := 0;
begin
  v := private.retailer_ops_store(p_store);
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Send 1 to 500 barcodes at a time' using errcode = '22023', hint = 'size';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_rows) as r(barcode text, stock integer)
    where r.barcode is null or r.barcode !~ '^[0-9A-Za-z._-]{4,64}$' or r.stock is null or r.stock not between 0 and 100000
  ) then
    raise exception 'Each row needs a barcode and a whole-number count' using errcode = '22023', hint = 'barcode';
  end if;
  if (select count(*) <> count(distinct r.barcode) from jsonb_to_recordset(p_rows) as r(barcode text)) then
    raise exception 'Two rows have the same barcode' using errcode = '22023', hint = 'barcode';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('save_products:' || p_store::text, 0));
  update public.products x set stock = r.stock, synced_at = now()
  from jsonb_to_recordset(p_rows) as r(barcode text, stock integer)
  where x.store_id = p_store and x.barcode = r.barcode and x.source in ('manual', 'csv');
  get diagnostics v_updated = row_count;
  select count(*)::integer into v_missing
  from jsonb_to_recordset(p_rows) as r(barcode text)
  where not exists (select 1 from public.products x where x.store_id = p_store and x.barcode = r.barcode);

  perform private.retailer_note('ingest', v.partner_id, p_store, jsonb_build_object(
    'kind', 'barcode', 'rows', jsonb_array_length(p_rows), 'updated', v_updated, 'missing', v_missing,
    'digest', encode(extensions.digest(convert_to(p_rows::text, 'UTF8'), 'sha256'), 'hex')));
  return jsonb_build_object('updated', v_updated, 'missing', v_missing);
end;
$$;

-- ── Out of stock and substitutions ─────────────────────────
create or replace function private.retailer_oos_qty(p_item public.shop_order_items)
returns integer
language sql
stable
set search_path = public
as $$
  select case
    when p.stock is null then p_item.qty
    when p_item.counted then p_item.qty
    else least(p_item.qty, greatest(p.stock, 0))
  end
  from public.products p where p.id = p_item.product_id
  union all
  select 0 where p_item.product_id is null
  limit 1;
$$;

create or replace function public.retailer_oos_plan(p_order uuid, p_store uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v public.stores;
  v_items jsonb;
begin
  v := private.retailer_ops_store(p_store);
  if not exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.store_id = p_store) then
    raise exception 'That order is gone' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(x.line order by x.line ->> 'id'), '[]'::jsonb) into v_items
  from (
    select jsonb_build_object(
      'id', i.id,
      'name', i.name,
      'qty', i.qty,
      'confirm', coalesce(private.retailer_oos_qty(i), 0),
      'if_out', i.if_out,
      'swap', case
        when i.if_out = 'swap' and public.shop_plus()
          and coalesce(private.retailer_oos_qty(i), 0) < i.qty then (
          select jsonb_build_object('product_id', p.id, 'name', p.name, 'qty', i.qty - coalesce(private.retailer_oos_qty(i), 0), 'price_cents', least(p.price_cents, i.price_cents))
          from public.products p
          where p.store_id = p_store and p.status = 'live' and p.blocked_reason is null
            and p.id is distinct from i.product_id
            and p.price_cents <= i.price_cents
            and coalesce(p.stock, i.qty) >= (i.qty - coalesce(private.retailer_oos_qty(i), 0))
          order by extensions.similarity(lower(p.name), lower(i.name)) desc, p.price_cents desc, p.id
          limit 1
        )
      end
    ) as line
    from public.shop_order_items i
    where i.order_id = p_order and i.store_id = p_store and i.replaces is null
  ) x;
  return jsonb_build_object('order_id', p_order, 'store_id', p_store, 'items', v_items);
end;
$$;

create or replace function public.retailer_oos_apply(p_order uuid, p_store uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.stores;
  v_plan jsonb;
  v_items jsonb;
  v_state text;
begin
  v := private.retailer_ops_store(p_store);
  v_plan := public.retailer_oos_plan(p_order, p_store);
  select coalesce(jsonb_agg(
    jsonb_strip_nulls(jsonb_build_object(
      'id', i ->> 'id',
      'qty', (i ->> 'confirm')::integer,
      'swap', case when i -> 'swap' is not null and i -> 'swap' <> 'null'::jsonb
        then jsonb_build_object('product_id', i -> 'swap' ->> 'product_id', 'qty', (i -> 'swap' ->> 'qty')::integer)
      end
    ))
  ), '[]'::jsonb) into v_items
  from jsonb_array_elements(v_plan -> 'items') i;
  v_state := public.answer_shop_order(p_order, p_store, v_items);
  perform private.retailer_note('oos', v.partner_id, p_store, jsonb_build_object('order_id', p_order, 'state', v_state, 'plan', v_plan));
  return jsonb_build_object('state', v_state, 'plan', v_plan);
end;
$$;

-- ── Statements ─────────────────────────────────────────────
create or replace function private.retailer_ledger_store(p_source text)
returns uuid
language sql
immutable
as $$
  select case when p_source ~ '^(sale|refund):[0-9a-f-]{36}:[0-9a-f-]{36}$' then split_part(p_source, ':', 3)::uuid end;
$$;

create or replace function public.retailer_statement(p_store uuid, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.stores;
  v_body jsonb;
  v_start timestamptz;
  v_end timestamptz;
begin
  v := private.retailer_ops_store(p_store);
  if p_from is null or p_to is null or p_to < p_from or p_to > p_from + 366 then
    raise exception 'Pick a period of up to a year' using errcode = '22023', hint = 'period';
  end if;
  perform private.post_sales(v.partner_id);
  v_start := p_from::timestamp at time zone 'America/Los_Angeles';
  v_end := (p_to + 1)::timestamp at time zone 'America/Los_Angeles';

  with lines as (
    select l.id, l.kind, l.amount_cents, l.commission_cents, l.order_id, l.source, l.sold_at, l.earned_at, l.payout_id is not null as paid,
      (l.sold_at at time zone 'America/Los_Angeles')::date as day,
      case when l.kind = 'sale' then l.amount_cents + l.commission_cents else 0 end as sales_cents,
      l.commission_cents as fee_cents,
      case when l.kind = 'refund' then l.amount_cents else 0 end as adjustment_cents
    from private.partner_ledger l
    where l.partner_id = v.partner_id
      and private.retailer_ledger_store(l.source) = p_store
      and l.sold_at >= v_start and l.sold_at < v_end
  ), days as (
    select day,
      coalesce(sum(sales_cents), 0)::integer as sales_cents,
      coalesce(sum(fee_cents), 0)::integer as fee_cents,
      coalesce(sum(adjustment_cents), 0)::integer as adjustment_cents,
      coalesce(sum(amount_cents), 0)::integer as net_cents
    from lines group by day
  )
  select jsonb_build_object(
    'store_id', p_store,
    'store_name', v.name,
    'partner_id', v.partner_id,
    'period_start', p_from,
    'period_end', p_to,
    'sales_cents', coalesce((select sum(sales_cents) from lines), 0),
    'fee_cents', coalesce((select sum(fee_cents) from lines), 0),
    'adjustment_cents', coalesce((select sum(adjustment_cents) from lines), 0),
    'net_cents', coalesce((select sum(amount_cents) from lines), 0),
    'days', coalesce((select jsonb_agg(jsonb_build_object(
      'day', d.day, 'sales_cents', d.sales_cents, 'fee_cents', d.fee_cents,
      'adjustment_cents', d.adjustment_cents, 'net_cents', d.net_cents
    ) order by d.day) from days d), '[]'::jsonb),
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
      'id', x.id, 'kind', x.kind, 'amount_cents', x.amount_cents, 'commission_cents', x.commission_cents,
      'order_id', x.order_id, 'source', x.source, 'sold_at', x.sold_at, 'paid', x.paid
    ) order by x.sold_at, x.id) from lines x), '[]'::jsonb)
  ) into v_body;

  return v_body || jsonb_build_object('digest', encode(extensions.digest(convert_to(v_body::text, 'UTF8'), 'sha256'), 'hex'));
end;
$$;

create or replace function public.retailer_close_statement(p_store uuid, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.stores;
  v_body jsonb;
  v_digest text;
  v_row private.retailer_statements;
  v_version integer;
begin
  v := private.retailer_ops_store(p_store);
  perform pg_advisory_xact_lock(hashtextextended('retailer_statement:' || p_store::text || ':' || p_from::text || ':' || p_to::text, 0));
  v_body := public.retailer_statement(p_store, p_from, p_to);
  v_digest := v_body ->> 'digest';
  select * into v_row from private.retailer_statements s
  where s.store_id = p_store and s.period_start = p_from and s.period_end = p_to and s.digest = v_digest;
  if v_row.id is not null then
    return v_row.body || jsonb_build_object('id', v_row.id, 'version', v_row.version, 'closed_at', v_row.closed_at, 'digest', v_row.digest);
  end if;
  select coalesce(max(s.version), 0) + 1 into v_version from private.retailer_statements s
  where s.store_id = p_store and s.period_start = p_from and s.period_end = p_to;
  insert into private.retailer_statements (
    store_id, partner_id, period_start, period_end, version, sales_cents, fee_cents, adjustment_cents, net_cents, digest, body, closed_by
  ) values (
    p_store, v.partner_id, p_from, p_to, v_version,
    (v_body ->> 'sales_cents')::integer, (v_body ->> 'fee_cents')::integer,
    (v_body ->> 'adjustment_cents')::integer, (v_body ->> 'net_cents')::integer,
    v_digest, v_body, auth.uid()
  ) returning * into v_row;
  perform private.retailer_note('statement', v.partner_id, p_store, jsonb_build_object(
    'statement', v_row.id, 'period_start', p_from, 'period_end', p_to, 'digest', v_digest, 'version', v_version));
  return v_row.body || jsonb_build_object('id', v_row.id, 'version', v_row.version, 'closed_at', v_row.closed_at, 'digest', v_row.digest);
end;
$$;

create or replace function public.retailer_closed_statements(p_store uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform private.retailer_ops_store(p_store);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'period_start', s.period_start, 'period_end', s.period_end, 'version', s.version,
      'sales_cents', s.sales_cents, 'fee_cents', s.fee_cents, 'adjustment_cents', s.adjustment_cents,
      'net_cents', s.net_cents, 'digest', s.digest, 'closed_at', s.closed_at
    ) order by s.period_start desc, s.version desc)
    from private.retailer_statements s where s.store_id = p_store
  ), '[]'::jsonb);
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'private.keep_retailer_ops()', 'private.retailer_ops_need()', 'private.retailer_ops_store(uuid)',
    'private.retailer_note(text, uuid, uuid, jsonb)', 'private.retailer_apply_holidays(uuid)',
    'private.retailer_write_hours(uuid, jsonb)', 'private.retailer_oos_qty(public.shop_order_items)',
    'private.retailer_ledger_store(text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'retailer_ops()',
    'retailer_onboard(uuid, text, text, text, text, text, text, text, text, double precision, double precision, jsonb, text, text)',
    'retailer_set_hours(uuid, jsonb)', 'retailer_apply_holidays(uuid)', 'retailer_store_open_at(uuid, timestamptz)',
    'retailer_ingest_catalog(uuid, jsonb)', 'retailer_ingest_barcodes(uuid, jsonb)',
    'retailer_oos_plan(uuid, uuid)', 'retailer_oos_apply(uuid, uuid)',
    'retailer_statement(uuid, date, date)', 'retailer_close_statement(uuid, date, date)',
    'retailer_closed_statements(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end;
$$;
