-- Rollback for supabase/migrations/0007_service_area.sql
-- Not applied by `supabase db reset` or CI. Run by hand only on a database
-- that has 0007 applied and that you intend to revert.
-- Does not edit 0005. Routing still owns that migration's coordinate fallback.

drop policy if exists "assigned driver reads addresses" on public.addresses;
create policy "assigned driver reads addresses" on public.addresses
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.orders o
      where o.address_id = addresses.id and public.driver_assigned_to_order(o.id)
    )
    or exists (
      select 1 from public.retail_orders r
      where r.user_id = addresses.user_id and public.driver_assigned_to_retail(r.id)
    )
  );

drop function if exists public.driver_can_read_address(uuid);
drop index if exists public.stops_driver_order_active_idx;
drop index if exists public.orders_address_id_idx;

drop policy if exists "book own address" on public.orders;

drop trigger if exists orders_require_service_area on public.orders;
drop trigger if exists retail_orders_require_service_area on public.retail_orders;
drop trigger if exists stops_require_service_area on public.stops;
drop trigger if exists addresses_enforce_service_area on public.addresses;

drop function if exists public.enforce_order_service_area();
drop function if exists public.enforce_retail_service_area();
drop function if exists public.enforce_stop_service_area();
drop function if exists public.enforce_address_service_area();
drop function if exists public.join_waitlist(text, text, text, text, double precision, double precision);
drop function if exists public.check_service_area(text, double precision, double precision);
drop function if exists public.available_pickup_days(uuid, int);

alter table public.addresses drop constraint if exists addresses_zip_format;
alter table public.addresses drop column if exists verified_source;
alter table public.addresses drop column if exists geocoded_lat;
alter table public.addresses drop column if exists geocoded_lng;
alter table public.addresses drop column if exists mapbox_id;

drop index if exists public.addresses_user_id_idx;
drop index if exists public.addresses_zip_idx;
drop index if exists public.addresses_route_id_idx;

drop table if exists public.waitlist;
drop table if exists public.app_settings;
drop table if exists public.service_area_zips;

-- oc-huntington-beach stays (Wednesday, dual). Orders may reference it.
-- Santa Ana and Tustin stay as well, with no pilot ZIPs. Their rows are
-- shared with seed.sql.
