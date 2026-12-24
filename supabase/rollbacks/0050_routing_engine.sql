-- Rollback for 0050. Drops routing plan tables and the insertion flag.
drop function if exists public.routing_insertion_enabled();
drop table if exists public.route_plan_stops;
drop table if exists public.route_plans;
delete from public.app_settings where key = 'routing_insertion';
