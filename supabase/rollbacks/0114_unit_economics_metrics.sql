-- Rolls back 0114. Orders, payments, and route measurements stay.

drop function if exists public.upsert_economics_daily_rollup(date, integer, integer, integer, integer, integer, numeric, integer, integer, text, text[]);
drop function if exists public.economics_assumptions_on(date);
drop table if exists public.economics_daily_rollups;
drop table if exists public.economics_cost_assumptions;
drop function if exists public.unit_economics_engine();
delete from public.app_settings where key = 'unit_economics_engine';
