-- Retailer catalog sync: Shopify, Square, and CSV connections, run audit, and
-- the external-id map. Off until app_settings.retailer_catalog_sync says so.
--
-- Credentials never sit in a client-readable column. Each connection stores a
-- Vault secret name. The Edge Functions read the secret with the service role.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0110_retailer_catalog_sync.sql

insert into public.app_settings (key, value) values
  ('retailer_catalog_sync', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.retailer_catalog_sync_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'retailer_catalog_sync'), false);
$$;
revoke all on function public.retailer_catalog_sync_enabled() from public, anon;
grant execute on function public.retailer_catalog_sync_enabled() to authenticated, service_role;

alter table public.products add column if not exists weight_grams integer check (weight_grams is null or weight_grams between 0 and 100000);
alter table public.products add column if not exists length_mm integer check (length_mm is null or length_mm between 1 and 5000);
alter table public.products add column if not exists width_mm integer check (width_mm is null or width_mm between 1 and 5000);
alter table public.products add column if not exists height_mm integer check (height_mm is null or height_mm between 1 and 5000);
alter table public.products add column if not exists bag_fit text check (bag_fit is null or bag_fit in ('envelope', 'small', 'medium', 'large', 'oversized'));

create table if not exists public.retailer_sync_connections (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  provider text not null check (provider in ('shopify', 'square', 'csv')),
  store_identifier text not null check (length(store_identifier) between 1 and 200),
  -- Vault secret names only. Never the token, webhook key, or password.
  credential_ref text check (credential_ref is null or credential_ref ~ '^[A-Za-z0-9_./:-]{3,120}$'),
  webhook_secret_ref text check (webhook_secret_ref is null or webhook_secret_ref ~ '^[A-Za-z0-9_./:-]{3,120}$'),
  sync_cursor text check (sync_cursor is null or length(sync_cursor) <= 500),
  status text not null default 'pending' check (status in ('pending', 'active', 'paused', 'error', 'revoked')),
  last_error text check (last_error is null or length(last_error) <= 500),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, provider)
);
create index if not exists retailer_sync_connections_shop on public.retailer_sync_connections (provider, store_identifier);

create table if not exists public.retailer_sync_runs (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.retailer_sync_connections (id) on delete cascade,
  store_id uuid not null references public.stores (id) on delete cascade,
  trigger text not null check (trigger in ('manual', 'scheduled', 'webhook', 'csv', 'csv_preview')),
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed', 'preview')),
  dry_run boolean not null default false,
  created_count integer not null default 0 check (created_count >= 0),
  updated_count integer not null default 0 check (updated_count >= 0),
  unchanged_count integer not null default 0 check (unchanged_count >= 0),
  archived_count integer not null default 0 check (archived_count >= 0),
  out_of_stock_count integer not null default 0 check (out_of_stock_count >= 0),
  error_count integer not null default 0 check (error_count >= 0),
  errors jsonb not null default '[]'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists retailer_sync_runs_store on public.retailer_sync_runs (store_id, started_at desc);

create table if not exists public.retailer_catalog_external_map (
  store_id uuid not null references public.stores (id) on delete cascade,
  provider text not null check (provider in ('shopify', 'square', 'csv')),
  external_id text not null check (length(external_id) between 1 and 120),
  product_id uuid references public.products (id) on delete set null,
  inventory_item_id text check (inventory_item_id is null or length(inventory_item_id) between 1 and 120),
  availability text not null default 'available' check (availability in ('available', 'out_of_stock', 'archived')),
  last_seen_at timestamptz not null default now(),
  archived_at timestamptz,
  primary key (store_id, provider, external_id)
);
create index if not exists retailer_catalog_external_map_product on public.retailer_catalog_external_map (product_id);
create index if not exists retailer_catalog_external_map_inventory on public.retailer_catalog_external_map (store_id, inventory_item_id) where inventory_item_id is not null;

comment on table public.retailer_sync_connections is 'Shop-system connections. credential_ref and webhook_secret_ref are Vault names, never secrets.';
comment on table public.retailer_sync_runs is 'One row per catalog sync, webhook batch, or CSV preview.';
comment on table public.retailer_catalog_external_map is 'External SKU id to Rapidual product id.';

alter table public.retailer_sync_connections enable row level security;
alter table public.retailer_sync_runs enable row level security;
alter table public.retailer_catalog_external_map enable row level security;

revoke all on table public.retailer_sync_connections, public.retailer_sync_runs, public.retailer_catalog_external_map from public, anon, authenticated;
grant select on table public.retailer_sync_connections, public.retailer_sync_runs, public.retailer_catalog_external_map to authenticated;
grant all on table public.retailer_sync_connections, public.retailer_sync_runs, public.retailer_catalog_external_map to service_role;

-- Retailers see their own rows. Credential columns are Vault names, not secrets.
drop policy if exists "store runner or admin reads sync connections" on public.retailer_sync_connections;
create policy "store runner or admin reads sync connections" on public.retailer_sync_connections
  for select to authenticated
  using (public.runs_store(store_id) or public.is_admin());

drop policy if exists "store runner or admin reads sync runs" on public.retailer_sync_runs;
create policy "store runner or admin reads sync runs" on public.retailer_sync_runs
  for select to authenticated
  using (public.runs_store(store_id) or public.is_admin());

drop policy if exists "store runner or admin reads catalog map" on public.retailer_catalog_external_map;
create policy "store runner or admin reads catalog map" on public.retailer_catalog_external_map
  for select to authenticated
  using (public.runs_store(store_id) or public.is_admin());

drop policy if exists "service role writes sync connections" on public.retailer_sync_connections;
create policy "service role writes sync connections" on public.retailer_sync_connections
  for all to service_role using (true) with check (true);

drop policy if exists "service role writes sync runs" on public.retailer_sync_runs;
create policy "service role writes sync runs" on public.retailer_sync_runs
  for all to service_role using (true) with check (true);

drop policy if exists "service role writes catalog map" on public.retailer_catalog_external_map;
create policy "service role writes catalog map" on public.retailer_catalog_external_map
  for all to service_role using (true) with check (true);

-- Service role reads a Vault secret by the name stored on the connection.
create or replace function public.retailer_sync_vault_secret(p_name text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_secret text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the sync service can read a vaulted credential' using errcode = '42501';
  end if;
  if p_name is null or p_name !~ '^[A-Za-z0-9_./:-]{3,120}$' then
    return null;
  end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = p_name limit 1;
  return v_secret;
end;
$$;
revoke all on function public.retailer_sync_vault_secret(text) from public, anon, authenticated;
grant execute on function public.retailer_sync_vault_secret(text) to service_role;

/*
 * Upserts canonical SKUs for one store and provider. New products wait as drafts.
 * Out-of-stock rows keep their status and set stock to 0. Archived rows hide.
 * A full sync hides mapped ids the feed omitted. Incremental runs leave them.
 */
create or replace function public.apply_retailer_catalog_sync(
  p_store uuid,
  p_provider text,
  p_rows jsonb,
  p_mode text default 'full'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_created integer := 0;
  v_updated integer := 0;
  v_unchanged integer := 0;
  v_archived integer := 0;
  v_out integer := 0;
  r jsonb;
  v_external text;
  v_product uuid;
  v_existing public.products;
  v_availability text;
  v_stock integer;
  v_seen text[] := '{}';
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the sync service can write a catalog' using errcode = '42501';
  end if;
  if not public.retailer_catalog_sync_enabled() then
    raise exception 'Catalog sync is off' using errcode = 'P0001', hint = 'off';
  end if;
  if p_provider is null or p_provider not in ('shopify', 'square', 'csv') then
    raise exception 'Unknown provider' using errcode = '22023';
  end if;
  if p_mode is null or p_mode not in ('full', 'incremental') then
    raise exception 'Unknown sync mode' using errcode = '22023';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Send a list of products' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('retailer_catalog_sync:' || p_store::text, 0));

  for r in select value from jsonb_array_elements(p_rows)
  loop
    v_external := btrim(r ->> 'external_id');
    if v_external is null or length(v_external) < 1 then
      continue;
    end if;
    v_seen := array_append(v_seen, v_external);
    v_availability := coalesce(r ->> 'availability', 'available');
    v_stock := case when r ? 'stock' and r ->> 'stock' is not null then greatest(0, least(100000, (r ->> 'stock')::integer)) else null end;
    if v_availability = 'out_of_stock' then v_stock := 0; end if;
    if v_availability = 'archived' then v_stock := 0; end if;

    select m.product_id into v_product
      from public.retailer_catalog_external_map m
     where m.store_id = p_store and m.provider = p_provider and m.external_id = v_external;

    if v_product is null then
      select x.id into v_product from public.products x
       where x.store_id = p_store and x.source = p_provider and x.external_id = v_external;
    end if;

    if v_product is null then
      insert into public.products (store_id, source, external_id, name, description, price_cents, image_url, stock, status, weight_grams, length_mm, width_mm, height_mm, bag_fit, barcode)
      values (
        p_store, p_provider, v_external, left(btrim(r ->> 'title'), 120), nullif(left(btrim(coalesce(r ->> 'description', '')), 1000), ''),
        (r ->> 'price_cents')::integer, nullif(btrim(r ->> 'image_url'), ''), v_stock, 'draft',
        nullif(r ->> 'weight_grams', '')::integer, nullif(r ->> 'length_mm', '')::integer, nullif(r ->> 'width_mm', '')::integer, nullif(r ->> 'height_mm', '')::integer,
        nullif(r ->> 'bag_fit', ''), nullif(r ->> 'barcode', '')
      )
      returning id into v_product;
      v_created := v_created + 1;
    else
      select * into v_existing from public.products where id = v_product;
      if v_existing.name is not distinct from left(btrim(r ->> 'title'), 120)
         and v_existing.description is not distinct from nullif(left(btrim(coalesce(r ->> 'description', '')), 1000), '')
         and v_existing.price_cents is not distinct from (r ->> 'price_cents')::integer
         and v_existing.stock is not distinct from v_stock
         and v_existing.bag_fit is not distinct from nullif(r ->> 'bag_fit', '')
         and ((v_availability = 'archived' and v_existing.status = 'hidden') or (v_availability <> 'archived' and v_existing.status <> 'hidden') or v_existing.status = 'draft')
      then
        v_unchanged := v_unchanged + 1;
      else
        update public.products set
          name = left(btrim(r ->> 'title'), 120),
          description = nullif(left(btrim(coalesce(r ->> 'description', '')), 1000), ''),
          price_cents = (r ->> 'price_cents')::integer,
          image_url = coalesce(nullif(btrim(r ->> 'image_url'), ''), image_url),
          stock = v_stock,
          status = case when v_availability = 'archived' then 'hidden' else status end,
          weight_grams = nullif(r ->> 'weight_grams', '')::integer,
          length_mm = nullif(r ->> 'length_mm', '')::integer,
          width_mm = nullif(r ->> 'width_mm', '')::integer,
          height_mm = nullif(r ->> 'height_mm', '')::integer,
          bag_fit = nullif(r ->> 'bag_fit', ''),
          barcode = coalesce(nullif(r ->> 'barcode', ''), barcode),
          synced_at = now()
        where id = v_product;
        if v_availability = 'archived' then v_archived := v_archived + 1;
        elsif v_availability = 'out_of_stock' then v_out := v_out + 1;
        else v_updated := v_updated + 1;
        end if;
      end if;
    end if;

    insert into public.retailer_catalog_external_map (store_id, provider, external_id, product_id, inventory_item_id, availability, last_seen_at, archived_at)
    values (p_store, p_provider, v_external, v_product, nullif(r ->> 'inventory_item_id', ''), v_availability, now(), case when v_availability = 'archived' then now() else null end)
    on conflict (store_id, provider, external_id) do update set
      product_id = excluded.product_id,
      inventory_item_id = coalesce(excluded.inventory_item_id, public.retailer_catalog_external_map.inventory_item_id),
      availability = excluded.availability,
      last_seen_at = now(),
      archived_at = excluded.archived_at;
  end loop;

  if p_mode = 'full' then
    update public.products x set status = 'hidden', stock = 0, synced_at = now()
      from public.retailer_catalog_external_map m
     where m.store_id = p_store and m.provider = p_provider and m.product_id = x.id
       and not (m.external_id = any (v_seen)) and m.availability <> 'archived';
    get diagnostics v_updated = row_count;
    v_archived := v_archived + v_updated;
    v_updated := 0;
    update public.retailer_catalog_external_map m set availability = 'archived', archived_at = now()
     where m.store_id = p_store and m.provider = p_provider and not (m.external_id = any (v_seen)) and m.availability <> 'archived';
  end if;

  return jsonb_build_object(
    'created', v_created, 'updated', v_updated, 'unchanged', v_unchanged,
    'archived', v_archived, 'out_of_stock', v_out
  );
end;
$$;
revoke all on function public.apply_retailer_catalog_sync(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.apply_retailer_catalog_sync(uuid, text, jsonb, text) to service_role;

create or replace function public.patch_retailer_catalog_stock(
  p_store uuid,
  p_provider text,
  p_external_id text,
  p_stock integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product uuid;
  v_availability text := case when coalesce(p_stock, 0) <= 0 then 'out_of_stock' else 'available' end;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the sync service can write stock' using errcode = '42501';
  end if;
  if not public.retailer_catalog_sync_enabled() then
    return false;
  end if;
  select product_id into v_product from public.retailer_catalog_external_map
   where store_id = p_store and provider = p_provider and external_id = p_external_id;
  if v_product is null then
    return false;
  end if;
  update public.products set stock = greatest(0, least(100000, coalesce(p_stock, 0))), synced_at = now() where id = v_product;
  update public.retailer_catalog_external_map
     set availability = v_availability, last_seen_at = now()
   where store_id = p_store and provider = p_provider and external_id = p_external_id;
  return true;
end;
$$;
revoke all on function public.patch_retailer_catalog_stock(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.patch_retailer_catalog_stock(uuid, text, text, integer) to service_role;

create or replace function public.patch_retailer_catalog_stock_by_inventory_item(
  p_store uuid,
  p_inventory_item_id text,
  p_stock integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_external text;
begin
  select external_id into v_external from public.retailer_catalog_external_map
   where store_id = p_store and provider = 'shopify' and inventory_item_id = p_inventory_item_id
   limit 1;
  if v_external is null then
    return false;
  end if;
  return public.patch_retailer_catalog_stock(p_store, 'shopify', v_external, p_stock);
end;
$$;
revoke all on function public.patch_retailer_catalog_stock_by_inventory_item(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.patch_retailer_catalog_stock_by_inventory_item(uuid, text, integer) to service_role;
