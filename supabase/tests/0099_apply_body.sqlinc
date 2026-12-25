-- 0093 must be applied first. 0094 through 0098 are held by other open pull requests.
--
-- Auditable carbon telemetry: co-routed multi-stop meters versus solo-trip
-- meters, stored per order, rolled up per customer and platform-wide.
-- Safe to run twice. Rolling back drops only what this file adds.
--
-- Formula solo_minus_corouted_share.v1:
--   saved_m = solo_m - attributed_m
--   attributed meters are the driver-day combined meters split by solo share
--   miles = saved_m / 1609.344
--   co2_kg = miles * co2_g_per_vehicle_mile / 1000
--
-- routing_carbon_telemetry.enabled stays false. Customer miles and CO2 stay
-- null while that switch is off or depots.washhq.is_placeholder is true
-- (Irvine, CA 92614). Placeholder measurements are stored for audit and are
-- never published. Fixture rows are not stored. This file does not change
-- app screens and does not create offers.

insert into public.app_settings (key, value)
values (
  'routing_carbon_telemetry',
  jsonb_build_object('enabled', false)
)
on conflict (key) do nothing;

create table if not exists public.carbon_route_days (
  id                  uuid primary key default gen_random_uuid(),
  driver_key          text not null,
  driver_id           uuid,
  service_date        date not null,
  depot_placeholder   boolean not null default true,
  depot_lat           double precision not null,
  depot_lng           double precision not null,
  matrix_source       text not null check (matrix_source in ('mapbox', 'fallback')),
  formula             text not null,
  allocation          text not null,
  combined_m          integer not null check (combined_m >= 0),
  solo_m              integer not null check (solo_m >= 0),
  saved_m             integer not null,
  combined_miles      numeric not null check (combined_miles >= 0),
  solo_miles          numeric not null check (solo_miles >= 0),
  miles_saved         numeric not null,
  co2_kg              numeric not null,
  order_count         integer not null check (order_count >= 0),
  computed_at         timestamptz not null default now(),
  unique (driver_key, service_date)
);

comment on table public.carbon_route_days is
  'One driver-day of co-routed meters versus the sum of solo-trip meters. saved_m may be negative. Customer figures are not published from this table while depot_placeholder is true. Fixture measurements are not stored.';
comment on column public.carbon_route_days.driver_key is
  'Driver id, or an empty string when the hosted stops have no assigned driver.';
comment on column public.carbon_route_days.saved_m is
  'solo_m - combined_m. A negative figure is kept.';

create table if not exists public.carbon_order_telemetry (
  id                  uuid primary key default gen_random_uuid(),
  order_key           text not null,
  order_kind          text not null check (order_kind in ('laundry', 'retail', 'shop')),
  order_id            uuid not null,
  customer_id         uuid,
  driver_key          text not null,
  driver_id           uuid,
  service_date        date not null,
  depot_placeholder   boolean not null default true,
  matrix_source       text not null check (matrix_source in ('mapbox', 'fallback')),
  formula             text not null,
  allocation          text not null,
  stop_ids            text[] not null,
  solo_m              integer not null check (solo_m >= 0),
  attributed_m        integer not null check (attributed_m >= 0),
  saved_m             integer not null,
  solo_miles          numeric not null check (solo_miles >= 0),
  attributed_miles    numeric not null check (attributed_miles >= 0),
  miles_saved         numeric not null,
  co2_kg              numeric not null,
  computed_at         timestamptz not null default now(),
  unique (order_key, service_date)
);

comment on table public.carbon_order_telemetry is
  'One order on one service date. solo_m is the dedicated round trip. attributed_m is that order share of the co-routed day. saved_m = solo_m - attributed_m. Customer figures stay unpublished while depot_placeholder is true.';
comment on column public.carbon_order_telemetry.customer_id is
  'Who ordered. Null when the account is gone. No foreign key, so a measured order outlives the account.';
comment on column public.carbon_order_telemetry.saved_m is
  'solo_m - attributed_m. Reconstructable from the stored meters.';

create table if not exists public.carbon_customer_rollups (
  customer_id         uuid primary key,
  saved_m             integer not null,
  orders_measured     integer not null check (orders_measured >= 0),
  as_of               timestamptz not null default now()
);

comment on table public.carbon_customer_rollups is
  'Publishable per-customer meters. Built only from carbon_order_telemetry rows whose depot_placeholder is false. Home reads this through carbon_home().';

create table if not exists public.carbon_platform_rollup (
  id                  text primary key default 'network' check (id = 'network'),
  saved_m             integer not null default 0,
  orders_measured     integer not null default 0 check (orders_measured >= 0),
  as_of               timestamptz not null default now()
);

comment on table public.carbon_platform_rollup is
  'Publishable platform-wide meters. Built only from carbon_order_telemetry rows whose depot_placeholder is false.';

insert into public.carbon_platform_rollup (id, saved_m, orders_measured)
values ('network', 0, 0)
on conflict (id) do nothing;

create index if not exists carbon_order_telemetry_customer_idx
  on public.carbon_order_telemetry (customer_id, service_date);
create index if not exists carbon_order_telemetry_order_idx
  on public.carbon_order_telemetry (order_kind, order_id);
create index if not exists carbon_order_telemetry_date_idx
  on public.carbon_order_telemetry (service_date);
create index if not exists carbon_route_days_date_idx
  on public.carbon_route_days (service_date);

alter table public.carbon_route_days enable row level security;
alter table public.carbon_order_telemetry enable row level security;
alter table public.carbon_customer_rollups enable row level security;
alter table public.carbon_platform_rollup enable row level security;

revoke all on table public.carbon_route_days from public, anon, authenticated;
revoke all on table public.carbon_order_telemetry from public, anon, authenticated;
revoke all on table public.carbon_customer_rollups from public, anon, authenticated;
revoke all on table public.carbon_platform_rollup from public, anon, authenticated;
grant select, insert, update, delete on table public.carbon_route_days to service_role;
grant select, insert, update, delete on table public.carbon_order_telemetry to service_role;
grant select, insert, update, delete on table public.carbon_customer_rollups to service_role;
grant select, insert, update, delete on table public.carbon_platform_rollup to service_role;
grant select on table public.carbon_route_days to authenticated;
grant select on table public.carbon_order_telemetry to authenticated;
grant select on table public.carbon_customer_rollups to authenticated;
grant select on table public.carbon_platform_rollup to authenticated;

drop policy if exists "admin reads carbon route days" on public.carbon_route_days;
create policy "admin reads carbon route days" on public.carbon_route_days
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin reads carbon order telemetry" on public.carbon_order_telemetry;
create policy "admin reads carbon order telemetry" on public.carbon_order_telemetry
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin reads carbon customer rollups" on public.carbon_customer_rollups;
create policy "admin reads carbon customer rollups" on public.carbon_customer_rollups
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin reads carbon platform rollup" on public.carbon_platform_rollup;
create policy "admin reads carbon platform rollup" on public.carbon_platform_rollup
  for select to authenticated
  using (public.is_admin());

create or replace function public.carbon_telemetry_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select (value ->> 'enabled')::boolean
    from public.app_settings
    where key = 'routing_carbon_telemetry'
  ), false);
$$;

comment on function public.carbon_telemetry_enabled() is
  'True only when routing_carbon_telemetry.enabled is true. Default false.';

create or replace function public.carbon_customer_ready()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.carbon_telemetry_enabled() and public.washhq_confirmed();
$$;

comment on function public.carbon_customer_ready() is
  'True only when the telemetry switch is on and the real WashHQ address is set. Customer miles stay unpublished otherwise.';

create or replace function public.refresh_carbon_rollups()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.carbon_customer_rollups;
  insert into public.carbon_customer_rollups (customer_id, saved_m, orders_measured, as_of)
  select
    customer_id,
    coalesce(sum(saved_m), 0)::int,
    count(*)::int,
    max(computed_at)
  from public.carbon_order_telemetry
  where customer_id is not null
    and depot_placeholder = false
  group by customer_id;

  insert into public.carbon_platform_rollup (id, saved_m, orders_measured, as_of)
  select
    'network',
    coalesce(sum(saved_m), 0)::int,
    count(*)::int,
    coalesce(max(computed_at), now())
  from public.carbon_order_telemetry
  where depot_placeholder = false
  on conflict (id) do update
    set saved_m = excluded.saved_m,
        orders_measured = excluded.orders_measured,
        as_of = excluded.as_of;
end;
$$;

comment on function public.refresh_carbon_rollups() is
  'Rebuilds customer and platform rollups from publishable order telemetry. Placeholder rows are left out.';

create or replace function public.carbon_factor()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'key', 'co2_g_per_vehicle_mile',
    'value', coalesce(f.value, 400),
    'unit', coalesce(f.unit, 'g CO2 / vehicle mile'),
    'source', coalesce(f.source, ''),
    'source_url', coalesce(f.source_url, '')
  )
  from public.impact_factors f
  where f.key = 'co2_g_per_vehicle_mile'
  order by f.effective_from desc
  limit 1;
$$;

create or replace function public.carbon_payload(
  p_saved_m integer,
  p_orders integer,
  p_as_of timestamptz
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ready boolean := public.carbon_customer_ready();
  v_factor jsonb := coalesce(public.carbon_factor(), jsonb_build_object(
    'key', 'co2_g_per_vehicle_mile',
    'value', 400,
    'unit', 'g CO2 / vehicle mile',
    'source', '',
    'source_url', ''
  ));
  v_miles numeric;
  v_co2 numeric;
  v_orders integer := coalesce(p_orders, 0);
begin
  if not v_ready or v_orders <= 0 or p_saved_m is null then
    return jsonb_build_object(
      'customer_metrics', case when v_ready then 'ready' else 'coming_soon' end,
      'enabled', public.carbon_telemetry_enabled(),
      'depot_configured', public.washhq_confirmed(),
      'miles_saved', null,
      'co2_kg', null,
      'orders_measured', case when v_ready then v_orders else 0 end,
      'as_of', case when v_ready then p_as_of else null end,
      'factor', v_factor
    );
  end if;
  v_miles := round(p_saved_m / 1609.344, 2);
  v_co2 := round(v_miles * coalesce((v_factor ->> 'value')::numeric, 400) / 1000, 2);
  return jsonb_build_object(
    'customer_metrics', 'ready',
    'enabled', true,
    'depot_configured', true,
    'miles_saved', v_miles,
    'co2_kg', v_co2,
    'orders_measured', v_orders,
    'as_of', p_as_of,
    'factor', v_factor
  );
end;
$$;

comment on function public.carbon_payload(integer, integer, timestamptz) is
  'Customer-facing carbon snapshot. miles_saved and co2_kg stay null unless carbon_customer_ready() is true and at least one publishable order exists.';

create or replace function public.carbon_for_user(p_user uuid default auth.uid())
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user uuid := coalesce(p_user, auth.uid());
  v_saved integer;
  v_orders integer;
  v_as_of timestamptz;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    if auth.uid() is null or (v_user is distinct from auth.uid() and not public.is_admin()) then
      raise exception 'Cannot read another member carbon' using errcode = '42501';
    end if;
  end if;
  if v_user is null then
    raise exception 'Cannot read another member carbon' using errcode = '42501';
  end if;
  if not public.carbon_customer_ready() then
    return public.carbon_payload(null, 0, null);
  end if;
  select saved_m, orders_measured, as_of
    into v_saved, v_orders, v_as_of
  from public.carbon_customer_rollups
  where customer_id = v_user;
  return public.carbon_payload(v_saved, coalesce(v_orders, 0), v_as_of);
end;
$$;

comment on function public.carbon_for_user(uuid) is
  'Home read for one customer. Fast rollup lookup. Placeholder numbers never leak.';

create or replace function public.carbon_home()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.carbon_for_user(auth.uid());
$$;

comment on function public.carbon_home() is
  'Home screen carbon read for the signed-in customer. Same payload as carbon_for_user().';

create or replace function public.carbon_order_owner(p_order uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select user_id from public.orders where id = p_order),
    (select user_id from public.retail_orders where id = p_order),
    (select user_id from public.shop_orders where id = p_order)
  );
$$;

create or replace function public.carbon_for_order(p_order uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_saved integer;
  v_orders integer;
  v_as_of timestamptz;
begin
  v_owner := public.carbon_order_owner(p_order);
  if v_owner is null then
    raise exception 'Cannot read another member carbon' using errcode = '42501';
  end if;
  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and (auth.uid() is null or (v_owner is distinct from auth.uid() and not public.is_admin())) then
    raise exception 'Cannot read another member carbon' using errcode = '42501';
  end if;
  if not public.carbon_customer_ready() then
    return public.carbon_payload(null, 0, null);
  end if;
  select coalesce(sum(saved_m), 0)::int, count(*)::int, max(computed_at)
    into v_saved, v_orders, v_as_of
  from public.carbon_order_telemetry
  where order_id = p_order
    and depot_placeholder = false;
  return public.carbon_payload(v_saved, coalesce(v_orders, 0), v_as_of);
end;
$$;

comment on function public.carbon_for_order(uuid) is
  'Per-order carbon read. Sums publishable service dates for that laundry, retail, or shop order.';

create or replace function public.carbon_network(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_saved integer;
  v_orders integer;
  v_as_of timestamptz;
begin
  if coalesce(auth.role(), '') = 'anon'
     or (coalesce(auth.role(), '') = 'authenticated' and auth.uid() is null) then
    raise exception 'Cannot read another member carbon' using errcode = '42501';
  end if;
  if not public.carbon_customer_ready() then
    return public.carbon_payload(null, 0, null);
  end if;
  if p_from is null and p_to is null then
    select saved_m, orders_measured, as_of
      into v_saved, v_orders, v_as_of
    from public.carbon_platform_rollup
    where id = 'network';
    return public.carbon_payload(v_saved, coalesce(v_orders, 0), v_as_of);
  end if;
  select coalesce(sum(saved_m), 0)::int, count(*)::int, max(computed_at)
    into v_saved, v_orders, v_as_of
  from public.carbon_order_telemetry
  where depot_placeholder = false
    and (p_from is null or service_date >= p_from)
    and (p_to is null or service_date <= p_to);
  return public.carbon_payload(v_saved, coalesce(v_orders, 0), v_as_of);
end;
$$;

comment on function public.carbon_network(date, date) is
  'Platform-wide carbon read. Unfiltered calls use the stored rollup. Placeholder numbers never leak.';

revoke all on function public.carbon_telemetry_enabled() from public, anon, authenticated;
revoke all on function public.carbon_customer_ready() from public, anon, authenticated;
revoke all on function public.refresh_carbon_rollups() from public, anon, authenticated;
revoke all on function public.carbon_factor() from public, anon, authenticated;
revoke all on function public.carbon_payload(integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.carbon_order_owner(uuid) from public, anon, authenticated;
grant execute on function public.carbon_telemetry_enabled() to service_role;
grant execute on function public.carbon_customer_ready() to service_role;
grant execute on function public.refresh_carbon_rollups() to service_role;
grant execute on function public.carbon_factor() to service_role;
grant execute on function public.carbon_payload(integer, integer, timestamptz) to service_role;
grant execute on function public.carbon_order_owner(uuid) to service_role;

revoke all on function public.carbon_for_user(uuid) from public, anon;
revoke all on function public.carbon_home() from public, anon;
revoke all on function public.carbon_for_order(uuid) from public, anon;
revoke all on function public.carbon_network(date, date) from public, anon;
grant execute on function public.carbon_for_user(uuid) to authenticated, service_role;
grant execute on function public.carbon_home() to authenticated, service_role;
grant execute on function public.carbon_for_order(uuid) to authenticated, service_role;
grant execute on function public.carbon_network(date, date) to authenticated, service_role;
