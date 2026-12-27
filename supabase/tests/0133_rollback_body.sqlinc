-- Undoes 0133. The holes it closed open again, so only undo it to put something better in its place.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from cron.job where jobname = 'stripe-watch') then perform cron.unschedule('stripe-watch'); end if;
end;
$$;
drop function if exists public.stripe_watch_tick(), public.handle_money(text, text), public.money_watch(), public.hold_to_release(text), public.save_stripe_facts(jsonb), public.stripe_checks_due(integer), private.money_problems(), private.our_payments();
drop table if exists private.money_handled;
drop trigger if exists stops_a_keep_facts on public.stops;
drop trigger if exists orders_a_keep_facts on public.orders;
drop trigger if exists bags_a_keep_facts on public.bags;
drop trigger if exists ratings_a_owner on public.ratings;
drop policy if exists "read stops" on public.stops;
create policy "read stops" on public.stops for select using (
  public.is_admin() or assigned_driver_id = auth.uid() or (public.is_washhq() and order_id is not null)
  or (order_id is not null and exists (select 1 from public.orders o where o.id = stops.order_id and o.user_id = auth.uid()))
  or (retail_order_id is not null and exists (select 1 from public.retail_orders r where r.id = stops.retail_order_id and r.user_id = auth.uid())));
create or replace function public.driver_assigned_to_order(p_order uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from stops s
    where s.order_id = p_order and s.assigned_driver_id = auth.uid()
  )
$$;
create or replace function public.driver_assigned_to_retail(p_retail uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from stops s
    where s.retail_order_id = p_retail and s.assigned_driver_id = auth.uid()
  )
$$;
drop function if exists public.plant_names(), private.keep_stop_facts(), private.keep_order_facts(), private.keep_bag_facts(), private.rated_by_owner(), public.is_my_stop(uuid, public.stop_status, timestamptz, date), private.stop_is_fresh(public.stop_status, timestamptz, date);
drop policy if exists "read what the app needs" on public.app_settings;
drop policy if exists "read app settings" on public.app_settings;
drop policy if exists "read laundry payment settings" on public.app_settings;
create policy "read app settings" on public.app_settings for select to authenticated using (true);
create policy "read laundry payment settings" on public.app_settings for select to authenticated using (key = 'laundry_payment');
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit') then
    update storage.buckets set file_size_limit = null, allowed_mime_types = null where id = 'custody-photos';
  end if;
end;
$$;
do $$
declare
  r record;
begin
  if to_regclass('private.locks_undo') is null then return; end if;
  for r in select stmt from private.locks_undo order by id loop
    begin
      execute r.stmt;
    exception when undefined_function or undefined_table then null; -- An older migration has been undone since.
    end;
  end loop;
end;
$$;
drop table if exists private.locks_undo;
delete from public.app_settings where key = 'money_watch';
