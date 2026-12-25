-- Rollback for 0077. Drops the quote coverage functions and the quote switch.
-- Safe to run when 0077 was never applied.
drop function if exists public.quote_pickup_context(uuid, timestamptz);
drop function if exists public.quote_pickup_coverage(text, timestamptz);
drop function if exists public.routing_quote_enabled();
delete from public.app_settings where key = 'routing_quote';
