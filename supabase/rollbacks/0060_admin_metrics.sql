-- Rollback for 0060. No data is deleted, and the on-demand settings stay as they are.
drop function if exists public.set_on_demand_tester(text, text, boolean);
drop function if exists public.set_on_demand(boolean, boolean);
drop function if exists public.on_demand_board();
drop function if exists public.business_metrics(integer);
