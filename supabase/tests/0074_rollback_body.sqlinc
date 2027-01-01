-- Rollback for 0074. Drops departure, the event log, and the arrival setting.
-- Safe to run when 0074 was never applied. Does not drop arrived_at.
drop table if exists public.routing_stop_events;
alter table public.stops drop column if exists departed_at;
delete from public.app_settings where key = 'routing_arrival';
