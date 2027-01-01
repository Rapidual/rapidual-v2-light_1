-- Drops shifts and route acceptance. Refuses while there are shift hours to lose.
-- To drop them anyway: set rapidual.drop_driver_shifts = 'yes' first.
-- No transaction of its own. Run under psql -1.

do $$
begin
  if exists (select 1 from public.driver_shifts)
     and coalesce(current_setting('rapidual.drop_driver_shifts', true), '') <> 'yes'
  then
    raise exception 'driver_shifts has rows. Export them, then set rapidual.drop_driver_shifts to yes.';
  end if;
end;
$$;

drop function if exists public.accept_route(date);
drop trigger if exists stops_keep_acceptance on public.stops;
drop function if exists public.keep_stop_acceptance();
alter table public.stops drop column if exists accepted_at;
drop function if exists public.go_offline();
drop function if exists public.go_online();
drop table if exists public.driver_shifts;
