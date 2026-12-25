-- On-demand pickup, part 5: what the driver's app needs.
--
-- Reads for the trip in hand, and "I waited and there were no bags". Drivers still
-- can't read the jobs table: it has the customer's price, and jobs that aren't theirs.

/* Whether this driver could get an offer. The app shares their position with the search only when this is true. */
create or replace function public.can_take_offers()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_driver) and private.offers_allowed(auth.uid());
$$;

/* The driver's own on-demand trips that aren't finished: a pickup they took, or a return. */
create or replace function public.my_trips()
returns table (job_id uuid, leg text, state public.job_state, stop_id uuid, order_id uuid, pay_cents integer, handoff text, arrived_at timestamptz, wait_seconds_left integer, wait_fee_cents integer)
language sql
stable
security definer
set search_path = public
as $$
  select j.id, o.leg, j.state, s.id, j.order_id, o.pay_cents, j.handoff, j.arrived_at,
    case when o.leg = 'pickup' and j.state = 'arrived' then greatest(0, ceil(extract(epoch from j.arrived_at - now()) + private.on_demand_int('wait_seconds')))::integer end,
    private.on_demand_int('wait_fee_cents')
  from public.job_offers o
  join public.jobs j on j.id = o.job_id
  join public.stops s on s.order_id = j.order_id and s.kind = (case o.leg when 'pickup' then 'laundry_pickup' else 'laundry_return' end)::public.stop_kind
  where o.driver_id = auth.uid() and o.state = 'accepted' and s.assigned_driver_id = auth.uid() and s.status in ('pending', 'enroute')
    and (o.leg = 'return' or j.driver_id = auth.uid());
$$;

/*
 * The driver waited the full five minutes and there were no bags. The pickup ends,
 * and the customer pays the waiting fee, which goes to the driver. It charges
 * someone on the driver's word, so it needs an arrival the phone's location backed
 * up. If the driver typed a reason to arrive from far away, a person decides.
 */
create or replace function public.no_bags_at_door(p_job uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
  v_order uuid;
  v_left integer;
  v_fee integer := private.on_demand_int('wait_fee_cents');
begin
  select j.order_id into v_order from public.jobs j where j.id = p_job and j.driver_id = auth.uid();
  if v_order is not null then
    perform 1 from public.orders o where o.id = v_order for update;
  end if;
  select * into v from public.jobs where id = p_job and driver_id = auth.uid() and mode = 'on_demand' for update;
  if v.id is null then
    raise exception 'That job isn''t yours' using errcode = '42501';
  end if;
  if v.state = 'canceled' then
    return v.cancel_fee_cents;
  end if;
  if v.state <> 'arrived' then
    raise exception 'Say you''re here first' using errcode = 'P0001', hint = v.state::text;
  end if;
  v_left := ceil(extract(epoch from v.arrived_at - now()) + private.on_demand_int('wait_seconds'))::integer;
  if v_left > 0 then
    raise exception 'Give them a little longer' using errcode = 'P0001', hint = v_left::text;
  end if;
  if exists (select 1 from public.job_events e where e.job_id = p_job and e.to_state = 'arrived' and e.at >= v.matched_at and e.reason is not null) then
    raise exception 'Call support to close this one' using errcode = 'P0001', hint = 'support';
  end if;
  update public.jobs set cancel_fee_cents = v_fee where id = p_job;
  perform private.move_job(p_job, 'canceled', 'driver', auth.uid(), 'no bags at the door');
  if v_order is not null then
    perform private.remove_order(v_order);
  end if;
  return v_fee;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['can_take_offers()', 'my_trips()', 'no_bags_at_door(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
