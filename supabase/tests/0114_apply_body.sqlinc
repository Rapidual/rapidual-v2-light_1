-- Real-data unit economics: configurable cost assumptions and idempotent daily rollups.
--
-- Main ends at 0113. Open pull requests still hold 0102–0104, 0107–0109, and 0112. This file is 0114.
--
-- Wash cost per bag, Stripe fee rate, and CAC start unset. The engine flags a
-- missing cost instead of inventing a number. Daily rollups store null margin
-- and coming_soon CO2 until those inputs exist.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0114_unit_economics_metrics.sql

insert into public.app_settings (key, value)
values ('unit_economics_engine', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.unit_economics_engine()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select (value ->> 'enabled')::boolean
    from public.app_settings
    where key = 'unit_economics_engine'
  ), false);
$$;

revoke all on function public.unit_economics_engine() from public, anon;
grant execute on function public.unit_economics_engine() to authenticated, service_role;

create table if not exists public.economics_cost_assumptions (
  id                        uuid primary key default gen_random_uuid(),
  effective_on              date not null,
  wash_cost_per_bag_cents   integer check (wash_cost_per_bag_cents is null or wash_cost_per_bag_cents >= 0),
  stripe_fee_bps            integer check (stripe_fee_bps is null or stripe_fee_bps between 0 and 1000),
  stripe_fee_fixed_cents    integer check (stripe_fee_fixed_cents is null or stripe_fee_fixed_cents >= 0),
  cac_cents                 integer check (cac_cents is null or cac_cents >= 0),
  notes                     text check (notes is null or length(notes) between 2 and 300),
  created_at                timestamptz not null default now(),
  unique (effective_on)
);

comment on table public.economics_cost_assumptions is
  'Effective-dated unit-economics costs. Null means unset. The engine never fills a missing wash cost, Stripe fee, or CAC with a guess.';
comment on column public.economics_cost_assumptions.wash_cost_per_bag_cents is
  'Real WashHQ wash cost per counted bag, in cents. Leave null until the invoice rate is known.';
comment on column public.economics_cost_assumptions.stripe_fee_bps is
  'Stripe percent fee in basis points. Leave null until the live rate is confirmed.';
comment on column public.economics_cost_assumptions.cac_cents is
  'Acquisition spend per new customer, in cents. Leave null until CAC is measured.';

insert into public.economics_cost_assumptions (
  effective_on, wash_cost_per_bag_cents, stripe_fee_bps, stripe_fee_fixed_cents, cac_cents, notes
) values (
  '2026-12-10', null, null, null, null, 'Unset until Thomas plugs in real WashHQ and Stripe figures'
) on conflict (effective_on) do nothing;

create table if not exists public.economics_daily_rollups (
  service_date               date primary key,
  orders                     integer not null check (orders >= 0),
  gmv_cents                  integer not null,
  net_revenue_cents          integer,
  total_costs_cents          integer,
  contribution_margin_cents  integer,
  combined_route_share       numeric,
  active_zips                integer not null check (active_zips >= 0),
  co2_grams_saved            integer,
  co2_status                 text not null check (co2_status in ('ready', 'coming_soon')),
  missing_inputs             text[] not null default '{}',
  computed_at                timestamptz not null default now()
);

comment on table public.economics_daily_rollups is
  'One Pacific service date of unit-economics totals. Upsert on service_date is idempotent. contribution_margin_cents stays null while a cost input is missing. co2_grams_saved stays null and co2_status stays coming_soon until WashHQ is confirmed and Mapbox telemetry is stored.';
comment on column public.economics_daily_rollups.co2_grams_saved is
  'Real CO2 grams saved versus solo trips. Null while WashHQ is a placeholder or route telemetry is missing.';

alter table public.economics_cost_assumptions enable row level security;
alter table public.economics_daily_rollups enable row level security;

revoke all on table public.economics_cost_assumptions from public, anon, authenticated;
revoke all on table public.economics_daily_rollups from public, anon, authenticated;
grant select, insert, update, delete on table public.economics_cost_assumptions to service_role;
grant select, insert, update, delete on table public.economics_daily_rollups to service_role;
grant select on table public.economics_cost_assumptions to authenticated;
grant select on table public.economics_daily_rollups to authenticated;

drop policy if exists "admin reads economics cost assumptions" on public.economics_cost_assumptions;
create policy "admin reads economics cost assumptions" on public.economics_cost_assumptions
  for select to authenticated
  using (public.is_admin());

drop policy if exists "admin reads economics daily rollups" on public.economics_daily_rollups;
create policy "admin reads economics daily rollups" on public.economics_daily_rollups
  for select to authenticated
  using (public.is_admin());

create or replace function public.economics_assumptions_on(p_day date)
returns public.economics_cost_assumptions
language sql
stable
security definer
set search_path = public
as $$
  select *
  from public.economics_cost_assumptions
  where effective_on <= p_day
  order by effective_on desc
  limit 1;
$$;

revoke all on function public.economics_assumptions_on(date) from public, anon, authenticated;
grant execute on function public.economics_assumptions_on(date) to service_role;

create or replace function public.upsert_economics_daily_rollup(
  p_service_date date,
  p_orders integer,
  p_gmv_cents integer,
  p_net_revenue_cents integer,
  p_total_costs_cents integer,
  p_contribution_margin_cents integer,
  p_combined_route_share numeric,
  p_active_zips integer,
  p_co2_grams_saved integer,
  p_co2_status text,
  p_missing_inputs text[]
) returns public.economics_daily_rollups
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.economics_daily_rollups;
begin
  if p_co2_status is null or p_co2_status not in ('ready', 'coming_soon') then
    raise exception 'co2_status must be ready or coming_soon' using errcode = '22023';
  end if;
  if p_co2_status = 'coming_soon' and p_co2_grams_saved is not null then
    raise exception 'coming_soon CO2 cannot store a gram figure' using errcode = '22023';
  end if;
  insert into public.economics_daily_rollups (
    service_date, orders, gmv_cents, net_revenue_cents, total_costs_cents,
    contribution_margin_cents, combined_route_share, active_zips,
    co2_grams_saved, co2_status, missing_inputs, computed_at
  ) values (
    p_service_date, p_orders, p_gmv_cents, p_net_revenue_cents, p_total_costs_cents,
    p_contribution_margin_cents, p_combined_route_share, p_active_zips,
    case when p_co2_status = 'ready' then p_co2_grams_saved else null end,
    p_co2_status, coalesce(p_missing_inputs, '{}'), now()
  )
  on conflict (service_date) do update set
    orders = excluded.orders,
    gmv_cents = excluded.gmv_cents,
    net_revenue_cents = excluded.net_revenue_cents,
    total_costs_cents = excluded.total_costs_cents,
    contribution_margin_cents = excluded.contribution_margin_cents,
    combined_route_share = excluded.combined_route_share,
    active_zips = excluded.active_zips,
    co2_grams_saved = excluded.co2_grams_saved,
    co2_status = excluded.co2_status,
    missing_inputs = excluded.missing_inputs,
    computed_at = excluded.computed_at
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.upsert_economics_daily_rollup(date, integer, integer, integer, integer, integer, numeric, integer, integer, text, text[]) from public, anon, authenticated;
grant execute on function public.upsert_economics_daily_rollup(date, integer, integer, integer, integer, integer, numeric, integer, integer, text, text[]) to service_role;
