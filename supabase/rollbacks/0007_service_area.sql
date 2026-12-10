-- Rollback for supabase/migrations/0007_service_area.sql
-- Not applied by `supabase db reset` or CI. Run by hand only on a database
-- that has 0007 applied and that you intend to revert.
-- Does not edit 0005. Routing still owns that migration's coordinate fallback.

drop trigger if exists orders_require_service_area on public.orders;
drop trigger if exists stops_require_service_area on public.stops;
drop trigger if exists addresses_enforce_service_area on public.addresses;

drop function if exists public.enforce_order_service_area();
drop function if exists public.enforce_stop_service_area();
drop function if exists public.enforce_address_service_area();
drop function if exists public.join_waitlist(text, text, text, text, double precision, double precision);
drop function if exists public.check_service_area(text, double precision, double precision);

alter table public.addresses drop constraint if exists addresses_zip_format;
alter table public.addresses drop column if exists verified_source;
alter table public.addresses drop column if exists geocoded_lat;
alter table public.addresses drop column if exists geocoded_lng;
alter table public.addresses drop column if exists mapbox_id;

drop index if exists public.addresses_user_id_idx;
drop index if exists public.addresses_zip_idx;
drop index if exists public.addresses_route_id_idx;

drop table if exists public.waitlist;
drop table if exists public.service_area_zips;
