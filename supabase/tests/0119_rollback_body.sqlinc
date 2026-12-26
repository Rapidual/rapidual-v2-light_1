-- Undoes 0119. Store orders go out on the laundry days again. Stops already made keep their day.
create or replace function public.keep_stops_on_service_days()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind <> 'laundry_pickup' and new.status = 'pending' and not public.is_service_day(new.service_date) then
    new.service_date := public.next_service_day(new.service_date);
  end if;
  return new;
end;
$$;
revoke all on function public.keep_stops_on_service_days() from public, anon, authenticated;
do $$
begin
  execute replace(pg_get_functiondef('private.price_shop_order(uuid, uuid, jsonb)'::regprocedure), 'when not private.is_shop_day(', 'when not public.is_service_day(');
  execute replace(pg_get_functiondef('public.shop_today(text)'::regprocedure), 'and private.is_shop_day(c.t::date)', 'and public.closed_date_name(c.t::date) is null');
end;
$$;
drop function if exists public.shop_days();
drop function if exists private.next_shop_day(date);
drop function if exists private.is_shop_day(date);
update public.app_settings set value = value - 'days' where key = 'shop';
