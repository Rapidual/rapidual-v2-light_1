-- Rolls back 0113. Existing driver applications, checks, and payouts stay.

drop function if exists public.finalize_driver_prop22_period(uuid, date, integer, numeric, integer, integer, integer, integer);
drop function if exists public.apply_driver_checkr_event(text, text, text, text, timestamptz);
drop function if exists public.driver_compliance_may_receive_offers(uuid);
drop table if exists public.driver_prop22_periods;
drop table if exists public.prop22_rate_schedules;
drop table if exists public.driver_background_checks;
drop table if exists public.driver_compliance_docs;
drop function if exists public.driver_compliance_prop22();
delete from public.app_settings where key = 'driver_compliance_prop22';
