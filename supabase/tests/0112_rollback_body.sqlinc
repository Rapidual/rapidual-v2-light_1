-- Rolls back 0112. Existing bags, orders, and custody stay.

drop trigger if exists washhq_bag_events_no_update on public.washhq_bag_events;
drop function if exists private.washhq_events_append_only();
drop table if exists public.washhq_bag_events;
drop table if exists public.washhq_bag_state;
drop table if exists public.washhq_staging_bins;
drop function if exists public.washhq_station_enabled();
delete from public.app_settings where key = 'washhq_station';
