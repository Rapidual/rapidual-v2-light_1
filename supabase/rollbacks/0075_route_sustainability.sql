-- Rollback for 0075. Drops per-route sustainability measurements only.
-- Safe to run when 0075 was never applied.
drop table if exists public.route_sustainability;
