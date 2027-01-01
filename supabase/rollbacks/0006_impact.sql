-- Rollback for supabase/migrations/0006_impact.sql
-- Run by hand. Do not put this file in supabase/migrations.

drop policy if exists "admin reads distances" on public.route_day_distances;
drop policy if exists "admin updates depots" on public.depots;
drop policy if exists "read depots" on public.depots;
drop policy if exists "read impact factors" on public.impact_factors;

drop function if exists public.impact_network(date, date);
drop function if exists public.impact_for_order(uuid);
drop function if exists public.impact_for_user(uuid);
drop function if exists public.impact_metrics(uuid, uuid, date, date);
drop function if exists public.impact_day_saved_m(uuid, date);
drop view if exists public.impact_driver_days;
drop table if exists public.route_day_distances;
drop table if exists public.depots;
drop table if exists public.impact_factors;
