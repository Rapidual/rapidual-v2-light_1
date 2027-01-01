-- Rollback for 0072. Drops ETA learning tables and the arrival column.
-- Safe to run when 0072 was never applied.
drop table if exists public.routing_eta_model;
drop table if exists public.routing_eta_samples;
alter table public.stops drop column if exists arrived_at;
