-- Drive mode on the routing engine, and offers for several stops at once.
--
-- Both are off. drive_routing.enabled shows a driver their planned order and arrival
-- times. drive_routing.offers lets an admin offer a group of stops, and stays off until
-- the Prop 22 question is settled. Pay is empty on purpose: nobody has set it.
--
-- The plan lives in route_plans and route_plan_stops (0071, the routing engine). This file
-- doesn't need them: until they exist there's simply no plan. Safe to run again.

insert into public.app_settings (key, value)
values ('drive_routing', '{"enabled": false, "offers": false, "offer_seconds": 60}')
on conflict (key) do update set value = excluded.value || public.app_settings.value;

create or replace function private.drive_routing(p_key text)
returns jsonb
language sql stable security definer set search_path = public
as $$ select value -> p_key from public.app_settings where key = 'drive_routing' $$;
revoke all on function private.drive_routing(text) from public, anon, authenticated;

-- A driver's own plan for a day, and no one else's. Times are minutes from midnight, Pacific.
-- The engine's eta is when they could be there, and the wait is until the customer's window opens. The time we show is both.
create or replace function public.my_route_plan(p_date date default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_day date := coalesce(p_date, (now() at time zone 'America/Los_Angeles')::date);
  v_plan jsonb;
begin
  if not public.is_driver() then
    raise exception 'Drivers only' using errcode = '42501';
  end if;
  if coalesce((private.drive_routing('enabled'))::boolean, false) is not true then
    return jsonb_build_object('enabled', false, 'offers', false, 'plan', null);
  end if;
  if to_regclass('public.route_plans') is not null and to_regclass('public.route_plan_stops') is not null then
    execute $q$
      select jsonb_build_object('computed_at', p.computed_at, 'source', p.matrix_source, 'feasible', p.feasible,
        'stops', coalesce((
          select jsonb_agg(jsonb_build_object('id', s.stop_id, 'kind', s.kind, 'seq', s.seq, 'eta_min', s.eta_min + coalesce(s.wait_min, 0), 'late_min', s.late_min,
            'leg_meters', s.leg_meters, 'leg_seconds', s.leg_seconds, 'load_bags', s.load_bags, 'load_parcels', s.load_parcels) order by s.seq)
          from public.route_plan_stops s where s.plan_id = p.id), '[]'::jsonb))
      from public.route_plans p where p.driver_id = $1 and p.service_date = $2 $q$
    into v_plan using auth.uid(), v_day;
  end if;
  return jsonb_build_object('enabled', true, 'offers', coalesce((private.drive_routing('offers'))::boolean, false), 'plan', v_plan);
end;
$$;
revoke all on function public.my_route_plan(date) from public, anon;
grant execute on function public.my_route_plan(date) to authenticated, service_role;

-- ── Offers for a group of stops ──
create table if not exists public.route_offers (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles (id) on delete cascade,
  service_date date not null,
  stop_ids uuid[] not null check (cardinality(stop_ids) between 1 and 20),
  -- From rank-route-insertion. Null means it wasn't worked out, and the card leaves it out.
  added_minutes integer check (added_minutes >= 0),
  added_meters integer check (added_meters >= 0),
  -- Nobody has set what a group of stops pays. The card says so.
  pay_cents integer check (pay_cents >= 0),
  state text not null default 'open' check (state in ('open', 'accepted', 'declined', 'expired', 'withdrawn')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  answered_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null
);
comment on table public.route_offers is 'Several stops offered to one driver as one card. Read and answered only through functions.';
create unique index if not exists route_offers_one_open on public.route_offers (driver_id) where state = 'open';
alter table public.route_offers enable row level security;
revoke all on table public.route_offers from public, anon, authenticated;
grant select on table public.route_offers to authenticated;
grant all on table public.route_offers to service_role;
drop policy if exists "admin reads route offers" on public.route_offers;
create policy "admin reads route offers" on public.route_offers for select to authenticated using (public.is_admin());

create or replace function public.offer_stops(p_driver uuid, p_stops uuid[], p_added_minutes integer default null, p_added_meters integer default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_day date;
  v_stops uuid[];
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  if coalesce((private.drive_routing('offers'))::boolean, false) is not true then
    raise exception 'Offers to drivers are off' using errcode = 'P0001', hint = 'off';
  end if;
  if not exists (select 1 from public.driver_shifts s where s.driver_id = p_driver and s.ended_at is null) then
    raise exception 'That driver isn''t online' using errcode = 'P0001', hint = 'offline';
  end if;
  -- A store order moves as one: every pickup and the drop.
  select array_agg(distinct s.id), min(s.service_date) into v_stops, v_day
  from public.stops s
  where s.id = any (p_stops)
     or s.shop_order_id in (select x.shop_order_id from public.stops x where x.id = any (p_stops) and x.shop_order_id is not null)
     or s.retail_order_id in (select x.retail_order_id from public.stops x where x.id = any (p_stops) and x.retail_order_id is not null);
  if v_stops is null or not (p_stops <@ v_stops) then
    raise exception 'One of those stops is gone' using errcode = 'P0001', hint = 'gone';
  end if;
  if exists (select 1 from public.stops s where s.id = any (v_stops) and (s.assigned_driver_id is not null or s.status <> 'pending' or s.service_date <> v_day)) then
    raise exception 'One of those stops already has a driver, or is on another day' using errcode = 'P0001', hint = 'taken';
  end if;
  update public.route_offers set state = 'expired', answered_at = now() where driver_id = p_driver and state = 'open' and expires_at <= now();
  insert into public.route_offers (driver_id, service_date, stop_ids, added_minutes, added_meters, expires_at, created_by)
  values (p_driver, v_day, v_stops, p_added_minutes, p_added_meters, now() + make_interval(secs => (private.drive_routing('offer_seconds') #>> '{}')::int), auth.uid())
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'That driver is already looking at an offer' using errcode = 'P0001', hint = 'busy';
end;
$$;
revoke all on function public.offer_stops(uuid, uuid[], integer, integer) from public, anon;
grant execute on function public.offer_stops(uuid, uuid[], integer, integer) to authenticated, service_role;

-- What the card shows. Cities and counts only. The addresses come with accepting.
create or replace function public.my_route_offer()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('id', o.id, 'service_date', o.service_date, 'added_minutes', o.added_minutes, 'added_meters', o.added_meters, 'pay_cents', o.pay_cents,
    'seconds_left', greatest(0, extract(epoch from o.expires_at - now()))::int,
    'laundry_pickups', count(*) filter (where s.kind = 'laundry_pickup'), 'laundry_returns', count(*) filter (where s.kind = 'laundry_return'),
    'store_pickups', count(*) filter (where s.kind = 'retail_store_pickup'), 'store_drops', count(*) filter (where s.kind = 'retail_dropoff'),
    'bags', coalesce(sum(s.expected_bag_count), 0), 'cities', coalesce(jsonb_agg(distinct z.city) filter (where z.city is not null), '[]'::jsonb))
  from public.route_offers o
  join public.stops s on s.id = any (o.stop_ids)
  left join public.service_area_zips z on z.zip = s.zip
  where o.driver_id = auth.uid() and o.state = 'open' and o.expires_at > now()
    and coalesce((private.drive_routing('offers'))::boolean, false)
  group by o.id
$$;
revoke all on function public.my_route_offer() from public, anon;
grant execute on function public.my_route_offer() to authenticated, service_role;

create or replace function public.answer_route_offer(p_offer uuid, p_accept boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  o public.route_offers;
  v_driver uuid := auth.uid();
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text := current_setting('request.jwt.claim.role', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_seq integer;
begin
  select * into o from public.route_offers where id = p_offer and driver_id = v_driver for update;
  if o.id is null then
    raise exception 'That offer isn''t yours' using errcode = '42501';
  end if;
  -- The same answer twice, after losing signal, is one answer.
  if o.state = 'accepted' and p_accept then return jsonb_build_object('ok', true); end if;
  if o.state = 'declined' and not p_accept then return jsonb_build_object('ok', true); end if;
  if o.state <> 'open' then return jsonb_build_object('ok', false, 'reason', 'gone'); end if;
  if not p_accept then
    update public.route_offers set state = 'declined', answered_at = now() where id = o.id;
    return jsonb_build_object('ok', true);
  end if;
  if o.expires_at <= now() then
    update public.route_offers set state = 'expired', answered_at = now() where id = o.id;
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  if coalesce((private.drive_routing('offers'))::boolean, false) is not true then
    update public.route_offers set state = 'withdrawn', answered_at = now() where id = o.id;
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  if not exists (select 1 from public.driver_shifts s where s.driver_id = v_driver and s.ended_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'offline');
  end if;
  -- All of them, or none. Dispatch may have given one away while this was on screen.
  perform 1 from public.stops s where s.id = any (o.stop_ids) order by s.id for update;
  if (select count(*) from public.stops s where s.id = any (o.stop_ids) and s.assigned_driver_id is null and s.status = 'pending' and s.service_date = o.service_date) <> cardinality(o.stop_ids) then
    update public.route_offers set state = 'withdrawn', answered_at = now() where id = o.id;
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  v_seq := private.next_seq_on(v_driver, o.service_date);
  -- The driver tapped Accept, but it's the server that assigns. The guard on stops lets only that through.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
  update public.stops s set assigned_driver_id = v_driver, seq = v_seq + r.n - 1
  from (select x.id, row_number() over (order by array_position(o.stop_ids, x.id))::int as n from public.stops x where x.id = any (o.stop_ids)) r
  where s.id = r.id and s.assigned_driver_id is null;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true), set_config('request.jwt.claim.role', coalesce(v_role, ''), true), set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  update public.route_offers set state = 'accepted', answered_at = now() where id = o.id;
  -- Taking the offer is accepting the stops. They aren't asked again on the route.
  update public.stops set accepted_at = now() where id = any (o.stop_ids) and assigned_driver_id = v_driver and accepted_at is null;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.answer_route_offer(uuid, boolean) from public, anon;
grant execute on function public.answer_route_offer(uuid, boolean) to authenticated, service_role;
