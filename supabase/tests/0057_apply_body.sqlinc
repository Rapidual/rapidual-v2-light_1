-- On-demand pickup, part 3: offering a job to one driver at a time.
--
-- The search runs in the database, every 5 seconds. It never waits for a phone or
-- another company's server. Minutes and miles here are estimates from the straight
-- line between two points. They rank drivers and set pay, and are never shown to a
-- customer as an ETA.
--
-- Exactly one driver wins. accept_offer() locks the job, and three unique indexes
-- stand behind it: one open offer for a job, one for a driver, one accepted per trip.

create table if not exists public.job_offers (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  leg text not null check (leg in ('pickup', 'return')),
  driver_id uuid not null references public.profiles (id) on delete cascade,
  state text not null default 'open' check (state in ('open', 'accepted', 'declined', 'expired', 'withdrawn', 'dropped')),
  expires_at timestamptz not null,
  answered_at timestamptz,
  -- What the driver earns for the trip, before tips. Fixed when it's offered.
  pay_cents integer not null check (pay_cents > 0),
  -- How long this trip adds to what the driver is already doing.
  added_minutes numeric(6, 1) not null,
  added_miles numeric(6, 1) not null,
  trip_minutes numeric(6, 1) not null,
  trip_miles numeric(6, 1) not null,
  -- The driver was already on a route, so the minutes and miles are what this adds to it.
  on_route boolean not null default false,
  -- Straight-line miles from the driver to the first door.
  away_miles numeric(6, 1) not null,
  created_at timestamptz not null default now()
);
create unique index if not exists job_offers_one_open_job on public.job_offers (job_id) where state = 'open';
create unique index if not exists job_offers_one_open_driver on public.job_offers (driver_id) where state = 'open';
create unique index if not exists job_offers_one_winner on public.job_offers (job_id, leg) where state = 'accepted';
create index if not exists job_offers_job on public.job_offers (job_id, created_at);
alter table public.job_offers enable row level security;
revoke all on table public.job_offers from public, anon, authenticated;
grant select on table public.job_offers to authenticated;
grant all on table public.job_offers to service_role;
drop policy if exists "own offers or admin" on public.job_offers;
create policy "own offers or admin" on public.job_offers for select to authenticated using (driver_id = auth.uid() or public.is_admin());
do $$ begin
  alter publication supabase_realtime add table public.job_offers;
exception when duplicate_object then null;
end $$;

-- Why each search picked who it picked. Ids only.
create table if not exists private.dispatch_log (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.jobs (id) on delete cascade,
  leg text not null,
  online integer not null,
  nearby integer not null,
  picked uuid,
  added_minutes numeric(6, 1),
  at timestamptz not null default now()
);
create index if not exists dispatch_log_job on private.dispatch_log (job_id, at);
revoke all on table private.dispatch_log from public, anon, authenticated;

-- When the search for a return driver started. The job itself stays "ready".
alter table public.jobs add column if not exists return_search_at timestamptz;

/* Straight line, times 1.3 for real streets, at 22 miles an hour in town. */
create or replace function private.drive_miles(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
returns double precision
language sql
immutable
as $$
  select 1.3 * 3959 * 2 * asin(least(1, sqrt(
    sin(radians(p_lat2 - p_lat1) / 2) ^ 2 + cos(radians(p_lat1)) * cos(radians(p_lat2)) * sin(radians(p_lng2 - p_lng1) / 2) ^ 2)));
$$;
create or replace function private.drive_minutes(p_miles double precision)
returns double precision
language sql
immutable
as $$ select p_miles / 22.0 * 60 $$;

create or replace function private.offers_allowed(p_driver uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case private.on_demand('driver_offers') #>> '{}'
    when 'live' then true
    when 'test' then coalesce(private.on_demand('offer_drivers') ? p_driver::text, false)
    else false end;
$$;

/*
 * Drivers who could take a trip, best first. Fewest added minutes wins: a free
 * driver adds the drive there, and one on a route adds only the detour, so a
 * driver passing the street beats a closer one who would have to turn around.
 * A driver with nobody's laundry on board has room for 40 bags.
 */
create or replace function private.rank_drivers(p_job uuid, p_leg text)
returns table (driver_id uuid, on_route boolean, away_miles double precision, added_miles double precision, added_minutes double precision, trip_miles double precision, trip_minutes double precision)
language sql
stable
security definer
set search_path = public, extensions
as $$
  with j as (
    select job.*, d.lat as hq_lat, d.lng as hq_lng,
      case p_leg when 'pickup' then job.lat else d.lat end as from_lat, case p_leg when 'pickup' then job.lng else d.lng end as from_lng,
      case p_leg when 'pickup' then job.search_started_at else job.return_search_at end as since,
      (select a.search_miles from public.on_demand_areas a where a.zip = job.zip) as rings,
      private.drive_miles(job.lat, job.lng, d.lat, d.lng) as haul
    from public.jobs job cross join (select x.lat, x.lng from public.depots x where x.id = 'washhq') d
    where job.id = p_job and job.lat is not null
  ),
  near as (
    -- The circle widens every 30 seconds: 3 miles, then 6, then 10.
    select l.driver_id, l.lat, l.lng, st_distance(l.spot, st_setsrid(st_makepoint(j.from_lng, j.from_lat), 4326)::geography) / 1609.344 as away
    from j join public.driver_locations l on st_dwithin(l.spot, st_setsrid(st_makepoint(j.from_lng, j.from_lat), 4326)::geography,
      1609.344 * j.rings[least(cardinality(j.rings), 1 + floor(extract(epoch from now() - coalesce(j.since, now())) / 30)::integer)])
    where l.seen_at > now() - interval '90 seconds'
  ),
  able as (
    select n.*,
      -- The next place this driver is already going today.
      nx.lat is not null as busy, nx.lat as next_lat, nx.lng as next_lng,
      coalesce((select sum(coalesce(s.expected_bag_count, 1)) from public.stops s where s.assigned_driver_id = n.driver_id and s.order_id is not null
        and s.service_date = (now() at time zone 'America/Los_Angeles')::date and s.status in ('enroute', 'pending')), 0) as bags_on
    from near n cross join j
    left join lateral (
      select s.lat, s.lng from public.stops s where s.assigned_driver_id = n.driver_id and s.status in ('enroute', 'pending') and s.lat is not null
        and s.service_date = (now() at time zone 'America/Los_Angeles')::date order by (s.status = 'enroute') desc, s.seq, s.created_at limit 1
    ) nx on true
    where exists (select 1 from public.driver_shifts sh where sh.driver_id = n.driver_id and sh.ended_at is null)
      and exists (select 1 from public.profiles p where p.id = n.driver_id and p.is_driver)
      and private.offers_allowed(n.driver_id)
      and n.driver_id is distinct from j.user_id
      and not exists (select 1 from public.job_offers o where o.driver_id = n.driver_id and o.state = 'open')
      -- Asked once per search. "Keep looking" starts a new one.
      and not exists (select 1 from public.job_offers o where o.job_id = p_job and o.leg = p_leg and o.driver_id = n.driver_id and o.created_at >= coalesce(j.since, '-infinity'))
      -- One on-demand trip at a time.
      and not exists (select 1 from public.jobs b where b.mode = 'on_demand' and b.driver_id = n.driver_id and b.state in ('accepted', 'en_route', 'arrived'))
  ),
  priced as (
    select a.driver_id, a.away, a.busy, j.haul,
      private.drive_miles(a.lat, a.lng, j.from_lat, j.from_lng) as there,
      case when a.busy then private.drive_miles(a.lat, a.lng, j.from_lat, j.from_lng) + private.drive_miles(j.from_lat, j.from_lng, a.next_lat, a.next_lng) - private.drive_miles(a.lat, a.lng, a.next_lat, a.next_lng)
        else private.drive_miles(a.lat, a.lng, j.from_lat, j.from_lng) + j.haul end as extra
    from able a cross join j where a.bags_on + j.bags <= 40
  )
  select p.driver_id, p.busy, p.away, greatest(p.extra, 0), private.drive_minutes(greatest(p.extra, 0)) + 7,
    -- What the driver is paid for: the detour on a route, or the whole trip on its own.
    greatest(p.extra, 0), private.drive_minutes(greatest(p.extra, 0)) + 7
  from priced p
  -- Someone on a route isn't pulled more than 10 minutes out of the way.
  where not p.busy or private.drive_minutes(greatest(p.extra, 0)) <= 10
  order by 5, 3, 1
  limit 10;
$$;

create or replace function private.trip_pay(p_minutes double precision, p_miles double precision, p_night boolean)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select greatest(private.on_demand_int('pay_minimum_cents'),
    ceil(private.on_demand_int('pay_base_cents') + private.on_demand_int('pay_minute_cents') * p_minutes + private.on_demand_int('pay_mile_cents') * p_miles)::integer)
    + case when p_night then private.on_demand_int('pay_night_cents') else 0 end;
$$;

/* Offers one trip to the best driver. The caller holds the job's lock. Null when nobody fits right now. */
create or replace function private.offer_next(p_job uuid, p_leg text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  d record;
  v_id uuid;
begin
  if exists (select 1 from public.job_offers o where o.job_id = p_job and o.state = 'open') then
    return null;
  end if;
  for d in select * from private.rank_drivers(p_job, p_leg) loop
    begin
      insert into public.job_offers (job_id, leg, driver_id, expires_at, pay_cents, added_minutes, added_miles, trip_minutes, trip_miles, away_miles, on_route)
      values (p_job, p_leg, d.driver_id, clock_timestamp() + make_interval(secs => private.on_demand_int('offer_seconds')),
        private.trip_pay(d.trip_minutes, d.trip_miles, private.is_night(now())), d.added_minutes, d.added_miles, d.trip_minutes, d.trip_miles, d.away_miles, d.on_route)
      returning id into v_id;
      exit;
    exception when unique_violation then
      -- Another job just offered this driver something. Try the next one.
      v_id := null;
    end;
  end loop;
  if v_id is not null or not exists (select 1 from private.dispatch_log g where g.job_id = p_job and g.leg = p_leg and g.at > now() - interval '30 seconds' and g.picked is null) then
    insert into private.dispatch_log (job_id, leg, online, nearby, picked, added_minutes)
    select p_job, p_leg, (select count(*) from public.driver_locations l where l.seen_at > now() - interval '90 seconds'),
      (select count(*) from private.rank_drivers(p_job, p_leg)) + (v_id is not null)::integer, o.driver_id, o.added_minutes
    from (select 1) one left join public.job_offers o on o.id = v_id;
  end if;
  if v_id is not null then
    perform private.tell_driver_offer(v_id);
  end if;
  return v_id;
end;
$$;

/*
 * The urgent push, sent now and at any hour. It skips the queue on purpose: the
 * queue drains once a minute and holds pushes overnight, and an offer lasts 20
 * seconds. It names no person and no street. If it never arrives, the offer just
 * runs out, so a failed send can't stop the search.
 */
create or replace function private.tell_driver_offer(p_offer uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.post_push_http(jsonb_build_object('userId', o.driver_id, 'event', 'driver.offer', 'url', '/manifest',
    'facts', jsonb_build_object('payCents', o.pay_cents, 'tripMinutes', o.trip_minutes, 'expiresAt', o.expires_at)))
  from public.job_offers o where o.id = p_offer;
exception when others then
  raise warning 'offer push failed: % %', sqlstate, sqlerrm;
end;
$$;

/* Ends offers that ran out, on the server's clock. */
create or replace function private.expire_offers()
returns integer
language sql
security definer
set search_path = public
as $$
  with gone as (
    update public.job_offers set state = 'expired', answered_at = clock_timestamp() where state = 'open' and expires_at <= clock_timestamp() returning 1
  ) select count(*)::integer from gone;
$$;

/* Every 5 seconds. One job that fails doesn't stop the rest. */
create or replace function public.dispatch_tick()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v public.jobs;
  v_offers integer := 0;
begin
  -- Two ticks never overlap. The late one leaves.
  if not pg_try_advisory_xact_lock(hashtextextended('dispatch_tick', 0)) then
    return 0;
  end if;
  perform private.expire_offers();
  delete from public.driver_locations where seen_at < now() - interval '15 minutes';

  for r in
    select j.id from public.jobs j where j.mode = 'on_demand' and (
      j.state in ('requested', 'offering', 'no_driver', 'accepted', 'en_route')
      or (j.state = 'ready' and j.return_mode = 'on_demand'))
    order by j.created_at
  loop
    begin
      select * into v from public.jobs where id = r.id for update skip locked;
      continue when v.id is null;
      if v.state = 'requested' and v.hold_confirmed_at is null and v.created_at < now() - make_interval(secs => private.on_demand_int('hold_seconds')) then
        perform private.move_job(v.id, 'expired', 'server', null, 'no hold');
      elsif v.state = 'offering' then
        if private.offer_next(v.id, 'pickup') is not null then
          v_offers := v_offers + 1;
        elsif v.search_started_at < now() - make_interval(secs => private.on_demand_int('search_seconds')) and not exists (select 1 from public.job_offers o where o.job_id = v.id and o.state = 'open') then
          perform private.move_job(v.id, 'no_driver', 'server', null, 'nobody took it');
        end if;
      elsif v.state = 'no_driver' and v.updated_at < now() - make_interval(secs => private.on_demand_int('choose_seconds')) then
        perform private.move_job(v.id, 'expired', 'server', null, 'no choice made');
      elsif v.state in ('accepted', 'en_route') and v.matched_at < now() - interval '6 minutes'
        and not exists (select 1 from public.driver_locations l where l.driver_id = v.driver_id and l.seen_at > now() - interval '6 minutes') then
        -- Six minutes of silence before pickup. Nobody has the bags yet, so it's safe to ask someone else.
        perform private.release_driver(v.id, 'server', null, 'driver went silent');
      elsif v.state = 'ready' then
        -- Trips home keep the same hours as pickups. After hours, the search waits for morning.
        continue when public.closed_date_name((now() at time zone 'America/Los_Angeles')::date) is not null or not coalesce((
          select case when a.opens < a.closes then t.at >= a.opens and t.at < a.closes else t.at >= a.opens or t.at < a.closes end
          from public.on_demand_areas a, (select (now() at time zone 'America/Los_Angeles')::time as at) t where a.zip = v.zip), true);
        if not exists (select 1 from public.job_offers o where o.job_id = v.id and o.leg = 'return' and o.state = 'accepted') then
          if v.return_search_at is null then
            update public.jobs set return_search_at = now() where id = v.id;
          end if;
          if private.offer_next(v.id, 'return') is not null then
            v_offers := v_offers + 1;
          end if;
        end if;
      end if;
    exception when others then
      raise warning 'dispatch_tick: job % skipped: % %', r.id, sqlstate, sqlerrm;
    end;
  end loop;
  return v_offers;
end;
$$;

/* The server removes an order that never had bags. A driver can't delete one themselves. */
create or replace function private.remove_order(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text := current_setting('request.jwt.claim.role', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
  delete from public.orders where id = p_order;
  delete from private.on_demand_orders where order_id = p_order;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true), set_config('request.jwt.claim.role', coalesce(v_role, ''), true), set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
end;
$$;

/* Takes a driver off a pickup and starts the search again. The order made for them goes away, and its tags with it. */
create or replace function private.release_driver(p_job uuid, p_actor text, p_actor_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
  v_order uuid;
begin
  select * into v from public.jobs where id = p_job for update;
  v_order := v.order_id;
  update public.jobs set order_id = null where id = p_job;
  update public.job_offers set state = 'dropped' where job_id = p_job and leg = 'pickup' and state = 'accepted';
  perform private.move_job(p_job, 'offering', p_actor, p_actor_id, p_reason);
  if v_order is not null then
    perform private.remove_order(v_order);
  end if;
end;
$$;

-- ── The driver answers ─────────────────────────────────────
/*
 * Tapping twice, or again after losing signal, gives the same answer. A tap after
 * the time is up is too late, whatever the phone's clock says.
 */
create or replace function public.accept_offer(p_offer uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.job_offers;
  v public.jobs;
  v_order uuid;
begin
  select * into o from public.job_offers where id = p_offer and driver_id = auth.uid();
  if o.id is null then
    raise exception 'That offer isn''t yours' using errcode = '42501';
  end if;
  select * into v from public.jobs where id = o.job_id for update;
  -- Read again under the job's lock. The tick may have ended it while we waited.
  select * into o from public.job_offers where id = p_offer for update;
  if o.state = 'accepted' then
    return jsonb_build_object('ok', true, 'job_id', o.job_id, 'order_id', v.order_id);
  end if;
  if o.state <> 'open' or o.expires_at <= clock_timestamp() then
    if o.state = 'open' then
      update public.job_offers set state = 'expired', answered_at = clock_timestamp() where id = o.id;
    end if;
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  if not exists (select 1 from public.driver_shifts s where s.driver_id = auth.uid() and s.ended_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'offline');
  end if;

  if o.leg = 'pickup' then
    if v.state <> 'offering' then
      update public.job_offers set state = 'withdrawn', answered_at = clock_timestamp() where id = o.id;
      return jsonb_build_object('ok', false, 'reason', 'gone');
    end if;
    update public.job_offers set state = 'accepted', answered_at = clock_timestamp() where id = o.id;
    update public.jobs set driver_id = auth.uid() where id = v.id;
    perform private.move_job(v.id, 'accepted', 'driver', auth.uid());
    v_order := private.order_for_job(v.id, auth.uid());
    update public.jobs set order_id = v_order where id = v.id;
  else
    if v.state <> 'ready' then
      update public.job_offers set state = 'withdrawn', answered_at = clock_timestamp() where id = o.id;
      return jsonb_build_object('ok', false, 'reason', 'gone');
    end if;
    update public.job_offers set state = 'accepted', answered_at = clock_timestamp() where id = o.id;
    v_order := v.order_id;
    perform private.assign_return(v_order, auth.uid());
  end if;
  -- Taking the offer is accepting the stop. The driver isn't asked again on their route.
  update public.stops set accepted_at = now()
  where order_id = v_order and kind = (case o.leg when 'pickup' then 'laundry_pickup' else 'laundry_return' end)::public.stop_kind and assigned_driver_id = auth.uid() and accepted_at is null;
  return jsonb_build_object('ok', true, 'job_id', v.id, 'order_id', v_order);
end;
$$;

/* The server gives the return to this driver, for today. */
create or replace function private.assign_return(p_order uuid, p_driver uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text := current_setting('request.jwt.claim.role', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
  update public.stops set assigned_driver_id = p_driver, service_date = (now() at time zone 'America/Los_Angeles')::date, seq = private.next_stop_seq(p_driver)
  where order_id = p_order and kind = 'laundry_return' and status = 'pending';
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true), set_config('request.jwt.claim.role', coalesce(v_role, ''), true), set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
end;
$$;

/* No penalty, and no reason needed. The next driver is asked right away, not at the next tick. */
create or replace function public.decline_offer(p_offer uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.job_offers;
begin
  select * into o from public.job_offers where id = p_offer and driver_id = auth.uid();
  if o.id is null then
    raise exception 'That offer isn''t yours' using errcode = '42501';
  end if;
  perform 1 from public.jobs where id = o.job_id for update;
  update public.job_offers set state = 'declined', answered_at = clock_timestamp() where id = p_offer and state = 'open';
  if found and exists (select 1 from public.jobs j where j.id = o.job_id and j.state = (case o.leg when 'pickup' then 'offering' else 'ready' end)::public.job_state) then
    perform private.offer_next(o.job_id, o.leg);
  end if;
end;
$$;

/* Before the bags are picked up, a driver can hand the job back. */
create or replace function public.drop_job(p_job uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.jobs;
  v_order uuid;
begin
  select j.order_id into v_order from public.jobs j where j.id = p_job and j.driver_id = auth.uid();
  if v_order is not null then
    perform 1 from public.orders o where o.id = v_order for update;
  end if;
  select * into v from public.jobs where id = p_job and driver_id = auth.uid() and mode = 'on_demand' for update;
  if v.id is null then
    raise exception 'That job isn''t yours' using errcode = '42501';
  end if;
  if v.state not in ('accepted', 'en_route') then
    raise exception 'Call support to hand this one off' using errcode = 'P0001', hint = v.state::text;
  end if;
  perform private.release_driver(p_job, 'driver', auth.uid(), coalesce(nullif(left(btrim(p_reason), 120), ''), 'driver handed it back'));
end;
$$;

/* "I'm here." Within 200 meters by the last position we have, or with a reason. */
create or replace function public.arrive_at_job(p_job uuid, p_reason text default null)
returns public.job_state
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v public.jobs;
  v_reason text := nullif(left(btrim(p_reason), 120), '');
  v_meters double precision;
begin
  select * into v from public.jobs where id = p_job and driver_id = auth.uid() and mode = 'on_demand' for update;
  if v.id is null then
    raise exception 'That job isn''t yours' using errcode = '42501';
  end if;
  if v.state = 'arrived' then
    return v.state;
  end if;
  select st_distance(l.spot, st_setsrid(st_makepoint(v.lng, v.lat), 4326)::geography) into v_meters
  from public.driver_locations l where l.driver_id = auth.uid() and l.seen_at > now() - interval '2 minutes';
  if v_reason is null and coalesce(v_meters, 1e9) > 200 then
    raise exception 'You don''t look close enough yet' using errcode = 'P0001', hint = 'far';
  end if;
  if v.state = 'accepted' then
    v := private.move_job(p_job, 'en_route', 'driver', auth.uid(), 'arrived');
  end if;
  v := private.move_job(p_job, 'arrived', 'driver', auth.uid(), v_reason);
  return v.state;
end;
$$;

/* A canceled or taken job pulls its open offer back. */
create or replace function private.withdraw_offers()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.job_offers set state = 'withdrawn', answered_at = clock_timestamp() where job_id = new.id and state = 'open';
  return null;
end;
$$;
drop trigger if exists jobs_withdraw_offers on public.jobs;
create trigger jobs_withdraw_offers after update on public.jobs for each row
  when (new.state is distinct from old.state and new.state in ('canceled', 'expired', 'no_driver')) execute function private.withdraw_offers();

-- ── What each side sees ────────────────────────────────────
/* The driver's open offer. The street comes after they accept. */
create or replace function public.my_offer()
returns table (id uuid, leg text, pay_cents integer, trip_minutes numeric, trip_miles numeric, away_miles numeric, bags integer, city text, leave_at_door boolean, seconds_left numeric, on_route boolean)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.leg, o.pay_cents, o.trip_minutes, o.trip_miles, o.away_miles, j.bags, z.city, j.handoff = 'leave_at_door',
    greatest(0, extract(epoch from o.expires_at - clock_timestamp()))::numeric(6, 1), o.on_route
  from public.job_offers o join public.jobs j on j.id = o.job_id left join public.service_area_zips z on z.zip = j.zip
  where o.driver_id = auth.uid() and o.state = 'open' and o.expires_at > clock_timestamp();
$$;

/* The customer's driver, only while that driver is coming to them or carrying their bags. No driver, no row. */
create or replace function public.job_driver_position(p_job uuid)
returns table (first_name text, vehicle text, plate text, lat double precision, lng double precision, heading real, seen_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select split_part(btrim(coalesce(a.legal_name, p.full_name, 'Your driver')), ' ', 1),
    nullif(concat_ws(' ', a.vehicle_color, a.vehicle_make, a.vehicle_model), ''), a.vehicle_plate,
    l.lat, l.lng, l.heading, l.seen_at
  from public.jobs j
  join lateral (
    select case when j.state in ('accepted', 'en_route', 'arrived', 'picked_up') then j.driver_id
      when j.state = 'out_for_delivery' then (select s.assigned_driver_id from public.stops s where s.order_id = j.order_id and s.kind = 'laundry_return' limit 1) end as id
  ) d on d.id is not null
  join public.profiles p on p.id = d.id
  left join public.driver_applications a on a.user_id = d.id and a.status = 'approved'
  -- An old position isn't a position.
  left join public.driver_locations l on l.driver_id = d.id and l.seen_at > now() - interval '90 seconds'
  where j.id = p_job and (j.user_id = auth.uid() or public.is_admin());
$$;

do $$
declare
  f text;
begin
  foreach f in array array['drive_miles(double precision, double precision, double precision, double precision)', 'drive_minutes(double precision)', 'offers_allowed(uuid)', 'rank_drivers(uuid, text)',
    'trip_pay(double precision, double precision, boolean)', 'offer_next(uuid, text)', 'tell_driver_offer(uuid)', 'expire_offers()', 'release_driver(uuid, text, uuid, text)', 'remove_order(uuid)', 'assign_return(uuid, uuid)', 'withdraw_offers()'] loop
    execute format('revoke all on function private.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['accept_offer(uuid)', 'decline_offer(uuid)', 'drop_job(uuid, text)', 'arrive_at_job(uuid, text)', 'my_offer()', 'job_driver_position(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public.dispatch_tick() from public, anon, authenticated;
  grant execute on function public.dispatch_tick() to service_role;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available. Nobody will be offered a job.';
    return;
  end if;
  begin
    if not exists (select 1 from pg_extension where extname = 'pg_cron') then
      create extension pg_cron;
    end if;
  exception
    when others then
      raise warning 'pg_cron extension was not created: %', sqlerrm;
      return;
  end;
  perform cron.unschedule(jobid) from cron.job where jobname = 'dispatch-tick';
  perform cron.schedule('dispatch-tick', '5 seconds', 'select public.dispatch_tick()');
  -- Every run of every job leaves a log row, and this one runs 17,280 times a day. Keep three days.
  perform cron.unschedule(jobid) from cron.job where jobname = 'trim-cron-log';
  perform cron.schedule('trim-cron-log', '20 9 * * *', $cron$delete from cron.job_run_details where end_time < now() - interval '3 days'$cron$);
end;
$$;
