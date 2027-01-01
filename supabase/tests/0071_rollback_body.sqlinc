-- Rollback for 0071. Drops routing plan tables and the insertion flag.
-- Safe to run when 0071 was never applied.
drop function if exists public.routing_insertion_enabled();
drop table if exists public.route_plan_stops;
drop table if exists public.route_plans;
delete from public.app_settings where key = 'routing_insertion';
