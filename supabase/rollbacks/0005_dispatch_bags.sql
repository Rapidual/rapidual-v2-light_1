-- Rollback for supabase/migrations/0005_dispatch_bags.sql
-- Run by hand. Do not put this file in supabase/migrations.
-- Drops dispatch, bag custody, and the policies that replaced the 0003 driver reads.
-- Recreates those 0003 policies so a database can return to the pre-dispatch shape.

drop trigger if exists retail_orders_provision_stops on public.retail_orders;
drop trigger if exists orders_provision_custody on public.orders;
drop trigger if exists stop_scans_apply on public.stop_scans;
drop trigger if exists stops_after on public.stops;
drop trigger if exists stops_enforce on public.stops;
drop trigger if exists bags_sync_order on public.bags;
drop trigger if exists bags_enforce_custody on public.bags;
drop trigger if exists orders_client_guard on public.orders;
drop trigger if exists profiles_lock_roles on public.profiles;

drop policy if exists "order owner reads custody files" on storage.objects;
drop policy if exists "staff inserts custody photos" on public.custody_photos;
drop policy if exists "staff reads custody photos" on public.custody_photos;
drop policy if exists "insert stop scans" on public.stop_scans;
drop policy if exists "read stop scans" on public.stop_scans;
drop policy if exists "read bag events" on public.bag_events;
drop policy if exists "staff inserts bags" on public.bags;
drop policy if exists "staff updates bags" on public.bags;
drop policy if exists "read bags" on public.bags;
drop policy if exists "driver updates own stops" on public.stops;
drop policy if exists "admin writes stops" on public.stops;
drop policy if exists "read stops" on public.stops;
drop policy if exists "admin writes retailer locations" on public.retailer_locations;
drop policy if exists "read retailer locations" on public.retailer_locations;
drop policy if exists "admin reads profiles" on public.profiles;
drop policy if exists "chat write" on public.chat_messages;
drop policy if exists "chat read" on public.chat_messages;
drop policy if exists "assigned driver reads retail items" on public.retail_order_items;
drop policy if exists "assigned driver updates retail" on public.retail_orders;
drop policy if exists "assigned driver reads retail" on public.retail_orders;
drop policy if exists "assigned driver reads addresses" on public.addresses;
drop policy if exists "admin updates orders" on public.orders;
drop policy if exists "admin reads orders" on public.orders;
drop policy if exists "washhq reads orders" on public.orders;
drop policy if exists "assigned driver updates orders" on public.orders;
drop policy if exists "assigned driver reads orders" on public.orders;

drop function if exists public.ensure_bag_count(uuid, int);
drop function if exists public.provision_retail_stops();
drop function if exists public.create_retail_stops(uuid);
drop function if exists public.provision_laundry_order();
drop function if exists public.create_laundry_custody(uuid);
drop function if exists public.on_stop_scan();
drop function if exists public.after_stop_update();
drop function if exists public.enforce_stop_update();
drop function if exists public.sync_order_after_bag();
drop function if exists public.enforce_bag_custody();
drop function if exists public.guard_order_client_writes();
drop function if exists public.bag_transition_block_reason(bag_custody, bag_custody, uuid);
drop function if exists public.derived_order_stage(uuid);
drop function if exists public.can_see_laundry_order(uuid);
drop function if exists public.driver_assigned_to_retail(uuid);
drop function if exists public.driver_assigned_to_order(uuid);
drop function if exists public.safe_uuid(text);
drop function if exists public.oc_today();
drop function if exists public.custody_for_stage(order_stage);
drop function if exists public.bag_custody_rank(bag_custody);
drop function if exists public.bag_tag_id(uuid, int);
drop function if exists public.protect_profile_roles();
drop function if exists public.is_admin();

drop table if exists public.stop_scans;
drop table if exists public.bag_events;
drop table if exists public.bags;
drop table if exists public.stops;
drop table if exists public.retailer_locations;

drop type if exists public.bag_custody;
drop type if exists public.stop_exception;
drop type if exists public.stop_status;
drop type if exists public.stop_kind;

alter table public.profiles drop column if exists is_admin;

-- Policies 0005 removed. Restored from 0003.
create policy "drivers read orders" on public.orders for select using (public.is_driver());
create policy "drivers update stage" on public.orders for update using (public.is_driver()) with check (public.is_driver());
create policy "drivers read addresses" on public.addresses for select using (public.is_driver());
create policy "drivers read retail" on public.retail_orders for select using (public.is_driver());
create policy "drivers update retail" on public.retail_orders for update using (public.is_driver()) with check (public.is_driver());
create policy "drivers read retail items" on public.retail_order_items for select using (public.is_driver());
create policy "chat read" on public.chat_messages for select using (
  exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()) or public.is_driver()
);
create policy "chat write" on public.chat_messages for insert with check (
  sender_id = auth.uid() and (
    exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()) or public.is_driver()
  )
);
