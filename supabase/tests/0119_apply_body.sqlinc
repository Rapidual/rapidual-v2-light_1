-- The days store orders go out, apart from the days laundry does.
--
-- Until now both followed app_settings.pickup_windows.days, so stores could only deliver Monday to Friday.
-- Nothing changes until the shop setting has a "days" list. 0 is Sunday. To deliver every day:
--   update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key = 'shop';
-- To go back to the laundry week:
--   update public.app_settings set value = value - 'days' where key = 'shop';
-- Closed dates (0045) are closed for both, whatever the list says.
--
-- 0118 is held by an open pull request. Apply after 0093. Safe to run twice.
-- Rollback: supabase/rollbacks/0119_store_delivery_days.sql

create or replace function private.is_shop_day(p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when jsonb_typeof(private.shop_setting('days')) = 'array'
      then public.closed_date_name(p_date) is null and private.shop_setting('days') @> to_jsonb(extract(dow from p_date)::int)
    else public.is_service_day(p_date)
  end;
$$;

/* The first day after this one that stores deliver. An empty list never matches, so it falls back to the next day, as next_service_day() does. */
create or replace function private.next_shop_day(p_date date)
returns date
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select p_date + n from generate_series(1, 60) n where private.is_shop_day(p_date + n) order by n limit 1), p_date + 1);
$$;

/* The weekdays stores deliver, for the app to say. Closed dates aren't in it. */
create or replace function public.shop_days()
returns integer[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(d order by d), '{}') from generate_series(0, 6) d
  where coalesce(
    case when jsonb_typeof(private.shop_setting('days')) = 'array' then private.shop_setting('days') end,
    (select s.value -> 'days' from public.app_settings s where s.key = 'pickup_windows' and jsonb_typeof(s.value -> 'days') = 'array'),
    '[0, 1, 2, 3, 4, 5, 6]'
  ) @> to_jsonb(d);
$$;

revoke all on function private.is_shop_day(date), private.next_shop_day(date) from public, anon, authenticated;
revoke all on function public.shop_days() from public, anon;
grant execute on function public.shop_days() to authenticated, service_role;

-- ── Checkout ───────────────────────────────────────────────
do $$
declare
  v_src text := pg_get_functiondef('private.price_shop_order(uuid, uuid, jsonb)'::regprocedure);
begin
  -- Already done by an earlier run.
  if position('private.is_shop_day(' in v_src) > 0 then
    return;
  end if;
  if position('when not public.is_service_day(' in v_src) = 0 then
    raise exception 'price_shop_order() is not the version this migration knows';
  end if;
  execute replace(v_src, 'when not public.is_service_day(', 'when not private.is_shop_day(');
end;
$$;

-- ── "Get it today" ─────────────────────────────────────────
-- 0093 checked closed dates but not the weekday, so a Saturday promised a delivery that checkout refused.
do $$
declare
  v_src text := pg_get_functiondef('public.shop_today(text)'::regprocedure);
begin
  if position('private.is_shop_day(' in v_src) > 0 then
    return;
  end if;
  if position('and public.closed_date_name(c.t::date) is null' in v_src) = 0 then
    raise exception 'shop_today() is not the version this migration knows';
  end if;
  execute replace(v_src, 'and public.closed_date_name(c.t::date) is null', 'and private.is_shop_day(c.t::date)');
end;
$$;

-- ── The driver's stops ─────────────────────────────────────
-- A store order's stops follow the store days. Everything else follows the laundry week, as before.
create or replace function public.keep_stops_on_service_days()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'laundry_pickup' or new.status <> 'pending' then
    return new;
  end if;
  if new.shop_order_id is not null then
    if not private.is_shop_day(new.service_date) then
      new.service_date := private.next_shop_day(new.service_date);
    end if;
  elsif not public.is_service_day(new.service_date) then
    new.service_date := public.next_service_day(new.service_date);
  end if;
  return new;
end;
$$;
revoke all on function public.keep_stops_on_service_days() from public, anon, authenticated;
