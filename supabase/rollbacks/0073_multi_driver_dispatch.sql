-- Rollback for 0073. Drops the dispatch day table and the intake setting.
-- Safe to run when 0073 was never applied.
drop table if exists public.routing_dispatch_days;
delete from public.app_settings where key = 'routing_dispatch';
