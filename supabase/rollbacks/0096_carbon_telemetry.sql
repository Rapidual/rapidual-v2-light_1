-- Rollback for 0096. Drops carbon telemetry tables, reads, and the off-by-default switch.
-- Safe to run when 0096 was never applied.

drop function if exists public.carbon_network(date, date);
drop function if exists public.carbon_for_order(uuid);
drop function if exists public.carbon_home();
drop function if exists public.carbon_for_user(uuid);
drop function if exists public.carbon_payload(integer, integer, timestamptz);
drop function if exists public.carbon_factor();
drop function if exists public.refresh_carbon_rollups();
drop function if exists public.carbon_order_owner(uuid);
drop function if exists public.carbon_customer_ready();
drop function if exists public.carbon_telemetry_enabled();

drop table if exists public.carbon_platform_rollup;
drop table if exists public.carbon_customer_rollups;
drop table if exists public.carbon_order_telemetry;
drop table if exists public.carbon_route_days;

delete from public.app_settings where key = 'routing_carbon_telemetry';
