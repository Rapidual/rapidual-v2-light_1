-- Rolls back 0110. Existing products stay. Sync tables and the flag go.

drop function if exists public.patch_retailer_catalog_stock_by_inventory_item(uuid, text, integer);
drop function if exists public.patch_retailer_catalog_stock(uuid, text, text, integer);
drop function if exists public.apply_retailer_catalog_sync(uuid, text, jsonb, text);
drop function if exists public.retailer_sync_vault_secret(text);
drop function if exists public.retailer_catalog_sync_enabled();

drop table if exists public.retailer_catalog_external_map;
drop table if exists public.retailer_sync_runs;
drop table if exists public.retailer_sync_connections;

alter table public.products drop column if exists bag_fit;
alter table public.products drop column if exists height_mm;
alter table public.products drop column if exists width_mm;
alter table public.products drop column if exists length_mm;
alter table public.products drop column if exists weight_grams;

delete from public.app_settings where key = 'retailer_catalog_sync';
