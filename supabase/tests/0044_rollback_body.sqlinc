-- Puts back the 0006 distance table and impact functions.
-- Refuses while measured days exist: failed and partial days cannot be stored
-- the old way, and the driver key cannot come back for a deleted account.
-- To drop them: set rapidual.drop_route_distances = 'yes' first.
-- No transaction of its own. Run under psql -1.

do $$
begin
  if exists (select 1 from public.route_day_distances) then
    if coalesce(current_setting('rapidual.drop_route_distances', true), '') <> 'yes' then
      raise exception 'route_day_distances has rows. Export them, then set rapidual.drop_route_distances to yes.';
    end if;
    delete from public.route_day_distances;
  end if;
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'compute-route-distances-nightly';
  end if;
end;
$$;

drop function if exists public.route_distances_cron_tick(timestamptz);

-- 0006 measures from any coordinates it finds, so the temporary WashHQ point
-- cannot stay behind. A real address does stay.
update public.depots set lat = null, lng = null, address_line = null, updated_at = now()
where id = 'washhq' and is_placeholder;
drop table if exists public.route_distance_job_runs;
drop table if exists public.route_day_legs;
drop function if exists public.stops_have_coord_source();
revoke select on table public.route_day_distances from authenticated;

alter table public.route_day_distances
  drop constraint if exists route_day_distances_status_shape,
  drop constraint if exists route_day_distances_depot_pair,
  drop constraint if exists route_day_distances_status_check,
  drop constraint if exists route_day_distances_stops_excluded_check,
  drop column if exists error,
  drop column if exists status,
  drop column if exists stops_excluded,
  drop column if exists stops_hash,
  drop column if exists depot_lng,
  drop column if exists depot_lat,
  alter column combined_m set not null,
  alter column laundry_only_m set not null,
  alter column retail_only_m set not null,
  add constraint route_day_distances_driver_id_fkey foreign key (driver_id) references public.profiles (id) on delete cascade;
comment on column public.route_day_distances.driver_id is null;
comment on table public.impact_factors is
  'Sourced conversion factors. co2_g_per_vehicle_mile is the EPA average passenger vehicle, about 400 g CO2 per mile.';

create or replace function public.impact_day_saved_m(p_driver uuid, p_date date)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not exists (
      select 1 from public.depots
      where id = 'washhq' and lat is not null and lng is not null
    ) then null
    else (
      select greatest(0, d.laundry_only_m + d.retail_only_m - d.combined_m)
      from public.route_day_distances d
      where d.driver_id = p_driver and d.service_date = p_date
    )
  end;
$$;

create or replace function public.impact_metrics(
  p_user uuid,
  p_order uuid,
  p_from date,
  p_to date
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_depot boolean;
  v_factor numeric;
  v_unit text;
  v_source text;
  v_url text;
  v_bags int := 0;
  v_orders int := 0;
  v_store int := 0;
  v_dual int := 0;
  v_pending int := 0;
  v_meters numeric := 0;
  v_miles numeric;
  v_co2 numeric;
  v_hide boolean;
begin
  select exists (
    select 1 from public.depots
    where id = 'washhq' and lat is not null and lng is not null
  ) into v_depot;

  select value, unit, source, source_url
    into v_factor, v_unit, v_source, v_url
  from public.impact_factors
  where key = 'co2_g_per_vehicle_mile'
  order by effective_from desc
  limit 1;

  v_factor := coalesce(v_factor, 0);

  if p_order is not null then
    select
      count(*) filter (where counted_at is not null)::int,
      coalesce(sum(bag_count) filter (where counted_at is not null), 0)::int
    into v_orders, v_bags
    from public.orders
    where id = p_order;
  elsif p_user is not null then
    select
      count(*) filter (where counted_at is not null)::int,
      coalesce(sum(bag_count) filter (where counted_at is not null), 0)::int
    into v_orders, v_bags
    from public.orders
    where user_id = p_user
      and (p_from is null or (counted_at at time zone 'utc')::date >= p_from)
      and (p_to is null or (counted_at at time zone 'utc')::date <= p_to);
  else
    select
      count(*) filter (where counted_at is not null)::int,
      coalesce(sum(bag_count) filter (where counted_at is not null), 0)::int
    into v_orders, v_bags
    from public.orders
    where (p_from is null or (counted_at at time zone 'utc')::date >= p_from)
      and (p_to is null or (counted_at at time zone 'utc')::date <= p_to);
  end if;

  with completed as (
    select
      s.assigned_driver_id as driver_id,
      s.service_date,
      s.kind,
      s.order_id,
      coalesce(o.user_id, ro.user_id) as owner_id
    from public.stops s
    left join public.orders o on o.id = s.order_id
    left join public.retail_orders ro on ro.id = s.retail_order_id
    where s.status = 'completed'
      and s.assigned_driver_id is not null
      and (p_from is null or s.service_date >= p_from)
      and (p_to is null or s.service_date <= p_to)
  ),
  days as (
    select
      driver_id,
      service_date,
      count(*) filter (where kind in ('laundry_pickup', 'laundry_return')) as laundry_stops,
      count(*) filter (where kind in ('retail_store_pickup', 'retail_dropoff')) as retail_stops,
      count(*) filter (where kind = 'retail_store_pickup') as store_pickups,
      count(*) as completed_stops,
      count(*) filter (
        where (p_order is not null and order_id = p_order)
           or (p_order is null and p_user is not null and owner_id = p_user)
           or (p_order is null and p_user is null)
      ) as subject_stops,
      count(*) filter (
        where kind in ('laundry_pickup', 'laundry_return')
          and (
            (p_order is not null and order_id = p_order)
            or (p_order is null and p_user is not null and owner_id = p_user)
            or (p_order is null and p_user is null)
          )
      ) as subject_laundry
    from completed
    group by driver_id, service_date
  ),
  dual as (
    select
      days.*,
      public.impact_day_saved_m(days.driver_id, days.service_date) as saved_m
    from days
    where days.laundry_stops >= 1
      and days.retail_stops >= 1
      and (
        (p_user is null and p_order is null)
        or days.subject_stops > 0
      )
  )
  select
    -- store_stops_shared counts store pickups only. retail_stops still decides
    -- whether the day is dual for miles.
    coalesce(sum(
      case
        when (p_user is null and p_order is null) or subject_laundry > 0 then store_pickups
        else 0
      end
    ), 0)::int,
    count(*)::int,
    count(*) filter (where not v_depot or saved_m is null)::int,
    coalesce(sum(
      case
        when not v_depot or saved_m is null then 0
        when p_user is null and p_order is null then saved_m::numeric
        when completed_stops > 0 then saved_m::numeric * subject_stops / completed_stops
        else 0
      end
    ), 0)
  into v_store, v_dual, v_pending, v_meters
  from dual;

  v_store := coalesce(v_store, 0);
  v_dual := coalesce(v_dual, 0);
  v_pending := coalesce(v_pending, 0);
  v_meters := coalesce(v_meters, 0);
  v_miles := round(v_meters / 1609.344, 2);
  v_co2 := round(v_miles * v_factor / 1000, 2);
  -- A null depot must not look like a measured zero. Zero is reserved for a
  -- configured depot whose distance row is missing or whose routes tie.
  v_hide := (not v_depot) and v_pending > 0;

  return jsonb_build_object(
    'bags_washed', v_bags,
    'orders_counted', v_orders,
    'store_stops_shared', v_store,
    'dual_days', v_dual,
    'miles_saved', case when v_hide then null else v_miles end,
    'co2_kg', case when v_hide then null else v_co2 end,
    'dual_days_pending_distance', v_pending,
    'depot_configured', v_depot,
    'as_of', now(),
    'factor', jsonb_build_object(
      'key', 'co2_g_per_vehicle_mile',
      'value', v_factor,
      'unit', coalesce(v_unit, 'g CO2 / vehicle mile'),
      'source', coalesce(v_source, ''),
      'source_url', coalesce(v_url, '')
    )
  );
end;
$$;

drop function if exists public.washhq_confirmed();
alter table public.depots drop column if exists is_placeholder;
comment on table public.depots is
  'Route start and end. washhq.lat and washhq.lng stay null until the real WashHQ address is confirmed. Miles saved stay unmeasured until both are set.';
