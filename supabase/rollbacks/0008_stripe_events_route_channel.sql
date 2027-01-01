-- Rollback for supabase/migrations/0008_stripe_events_route_channel.sql
-- Run by hand. Do not put this file in supabase/migrations.
-- Removes the private broadcast triggers and the stripe event lease.

drop trigger if exists bags_broadcast_change on public.bags;
drop trigger if exists orders_broadcast_change on public.orders;
drop function if exists public.broadcast_bag_change();
drop function if exists public.broadcast_order_change();

-- Same guard as the migration. Hosted postgres is not a member of
-- supabase_realtime_admin and can drop these policies directly.
do $$ begin
  if pg_has_role(current_user, 'supabase_realtime_admin', 'MEMBER') then
    execute 'set role supabase_realtime_admin';
  end if;
end $$;

drop policy if exists "order members receive order channels" on realtime.messages;
drop policy if exists "assigned driver sends route location" on realtime.messages;
drop policy if exists "route members receive location" on realtime.messages;

reset role;

drop function if exists public.can_read_order_channel(text);
drop function if exists public.order_channel_id(text);
drop function if exists public.can_subscribe_route_location(text);
drop function if exists public.can_publish_route_location(text);
drop function if exists public.route_channel_id(text);

drop function if exists public.release_stripe_event(text, uuid);
drop function if exists public.complete_stripe_event(text, uuid);
drop function if exists public.claim_stripe_event(text, text);
drop table if exists public.stripe_events;
