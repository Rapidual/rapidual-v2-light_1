-- Undoes 0144. Tags that came off stay off. WashHQ's count can add them back.
drop trigger if exists stops_fell_short on public.stops;
drop function if exists private.pickup_fell_short();
