-- Rollback for 0055. Every job and its history is deleted. Orders stay as they are.
-- Release open card holds first: they're found through jobs.
drop trigger if exists orders_zz_job on public.orders;
drop trigger if exists orders_zz_job_canceled on public.orders;
drop trigger if exists stops_zz_job on public.stops;
drop function if exists private.order_for_job(uuid, uuid);
drop function if exists private.next_stop_seq(uuid);
drop function if exists public.cancel_job(uuid, text, uuid, integer, text);
drop function if exists public.cancel_quote(uuid);
drop function if exists private.cancel_fee(public.jobs, timestamptz);
drop function if exists public.keep_looking(uuid);
drop function if exists public.confirm_job_hold(uuid);
drop function if exists public.open_job(uuid, uuid, integer, integer, integer, uuid, text, text, text, jsonb);
drop function if exists public.on_demand_status(uuid, timestamptz);
drop function if exists private.area_open_at(text, timestamptz);
drop function if exists private.is_night(timestamptz);
drop function if exists private.job_order_deleted();
drop function if exists private.jobs_follow_stops();
drop function if exists private.jobs_follow_orders();
drop function if exists private.follow_order(uuid);
drop function if exists private.job_state_for_stage(public.order_stage);
drop function if exists private.move_job(uuid, public.job_state, text, uuid, text);
drop function if exists private.job_actor(public.jobs);
drop function if exists private.job_move_allowed(public.job_state, public.job_state, text);
drop table if exists public.job_events;
drop table if exists public.jobs;
drop function if exists private.forget_job_person();
drop type if exists public.job_state;
drop table if exists public.on_demand_areas;
drop function if exists private.on_demand_int(text);
drop function if exists private.on_demand(text);
delete from public.app_settings where key = 'on_demand';

create or replace function public.enforce_order_service_area()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_zip text;
  v_route text;
  v_service_day int;
  v_local timestamp;
  v_dow int;
  v_tod time;
  v_windows jsonb;
begin
  -- Touching updated_at (a driver stop write does this) is not a new booking.
  if tg_op = 'UPDATE'
     and new.address_id is not distinct from old.address_id
     and new.scheduled_for is not distinct from old.scheduled_for then
    return new;
  end if;

  if new.address_id is null then
    if coalesce(auth.role(), '') in ('authenticated', 'anon') then
      raise exception 'A pickup address in the pilot service area is required' using errcode = '23514';
    end if;
    return new;
  end if;

  select a.user_id, a.zip into v_owner, v_zip
  from public.addresses a
  where a.id = new.address_id;

  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and v_owner is distinct from auth.uid()
     and not public.is_admin() then
    raise exception 'You can only book your own address' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.service_area_zips z
    where z.zip = v_zip and z.active
  ) then
    raise exception 'This address is not in the Rapidual service area' using errcode = '23514';
  end if;

  select z.route_id, r.service_day into v_route, v_service_day
  from public.service_area_zips z
  left join public.routes r on r.id = z.route_id
  where z.zip = v_zip and z.active;

  if v_route is null or v_service_day is null then
    raise exception 'This ZIP is not on a route yet' using errcode = '23514';
  end if;

  -- orders are laundry. 0005 copies orders.route_id onto the laundry stops.
  -- Retail uses enforce_retail_service_area and does not use this day gate.
  new.route_id := v_route;

  select value -> 'windows' into v_windows
  from public.app_settings
  where key = 'pickup_windows';

  v_local := new.scheduled_for at time zone 'America/Los_Angeles';
  v_dow := extract(dow from v_local)::int;
  v_tod := v_local::time;

  if v_local::date < (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'That pickup date is in the past' using errcode = '23514';
  end if;

  if public.closed_date_name(v_local::date) is not null then
    raise exception 'We are closed that day' using errcode = '23514';
  end if;

  if not public.is_service_day(v_local::date) then
    raise exception 'We do not pick up on that day' using errcode = '23514';
  end if;

  if v_dow is distinct from v_service_day and not public.is_extra_pickup_day(v_route, v_local::date) then
    raise exception 'That pickup day is not on this route' using errcode = '23514';
  end if;

  if v_windows is null or not exists (
    select 1
    from jsonb_array_elements(v_windows) w
    where (w ->> 'start')::time <= v_tod
      and v_tod < (w ->> 'end')::time
  ) then
    raise exception 'That pickup time is outside service hours' using errcode = '23514';
  end if;

  if v_local < (now() at time zone 'America/Los_Angeles') then
    raise exception 'That pickup time is in the past' using errcode = '23514';
  end if;

  return new;
end;
$$;
drop table if exists private.on_demand_orders;
