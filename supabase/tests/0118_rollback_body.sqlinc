-- Rolls back 0118. Tracking tokens, feedback, the rate-limit table, and the flag go.

drop function if exists public.revoke_order_tracking_token(text);
drop function if exists public.issue_order_tracking_token(text, uuid, text, timestamptz, text);
drop function if exists public.tracking_link_allow(text, text, text);
drop function if exists public.public_tracking_links_enabled();

drop table if exists public.tracking_link_feedback;
drop table if exists public.order_tracking_tokens;
drop table if exists private.tracking_link_hits;

delete from public.app_settings where key = 'public_tracking_links';
