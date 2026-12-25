-- Rollback for 0076. Drops the Matrix cache, monthly counter, and claim function.
-- Safe to run when 0076 was never applied.
drop function if exists public.claim_routing_matrix_elements(text, integer, integer);
drop table if exists public.routing_matrix_cache;
drop table if exists public.routing_mapbox_usage;
