-- Rollback for 0054. Each route goes back to one weekday, the one in routes.service_day.
-- Pickups booked on another weekday stay booked. Call those customers, or run this only when there are none.
drop function if exists public.set_pickup_weekdays(text, integer[]);
drop function if exists public.pickup_weekdays();
delete from public.app_settings where key = 'pickup_weekdays';

create or replace function public.is_extra_pickup_day(p_route text, p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select s.value @> jsonb_build_array(jsonb_build_object('route', p_route, 'date', p_date))
    from public.app_settings s
    where s.key = 'extra_pickup_days' and jsonb_typeof(s.value) = 'array'
  ), false);
$$;
comment on function public.is_extra_pickup_day(text, date) is
  'True when app_settings.extra_pickup_days gives this route a pickup on this date, on top of its weekday.';
