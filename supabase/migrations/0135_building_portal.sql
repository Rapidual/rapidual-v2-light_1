-- A page for a building's front desk: what's coming, what they took in, where the driver should leave it, and what their residents saved.
-- The desk sees a unit and a hand-off. Never a name, a phone number, a price, a store, or what's in a bag. And only for residents who
-- chose the front desk, the doorman, or the valet. Someone who has it left at their own door isn't on the desk's list.
-- Off: app_settings 'building_portal'.
insert into public.app_settings (key, value) values ('building_portal', '{"enabled": false, "testers": []}') on conflict (key) do nothing;

create table if not exists private.buildings (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 80),
  line1 text not null check (length(btrim(line1)) between 3 and 120),
  city text not null check (length(btrim(city)) between 2 and 60),
  zip text not null check (zip ~ '^[0-9]{5}$'),
  door_key text not null unique,
  units integer check (units between 2 and 5000),
  code text references private.partner_codes (code),
  driver_note text check (length(driver_note) <= 160),
  active boolean not null default true,
  made_by uuid,
  made_at timestamptz not null default now()
);
create table if not exists private.building_members (
  building_id uuid not null references private.buildings (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  added_by uuid,
  at timestamptz not null default now(),
  primary key (building_id, user_id)
);
create index if not exists building_members_user on private.building_members (user_id);
/* What the desk did with one stop's bags. Counted by hand, so it can differ from ours, and then we hear. */
create table if not exists private.desk_handoffs (
  stop_id uuid not null references public.stops (id) on delete cascade,
  building_id uuid not null references private.buildings (id) on delete cascade,
  event text not null check (event in ('from_home', 'to_driver', 'from_driver', 'to_home')),
  bags integer not null check (bags between 1 and 40),
  by_id uuid references auth.users (id) on delete set null,
  at timestamptz not null default now(),
  primary key (stop_id, event)
);
create index if not exists desk_handoffs_building on private.desk_handoffs (building_id, at);
create table if not exists private.desk_spots (
  stop_id uuid primary key references public.stops (id) on delete cascade,
  spot text not null check (length(btrim(spot)) between 2 and 60),
  code text check (length(code) <= 20),
  by_id uuid references auth.users (id) on delete set null,
  at timestamptz not null default now()
);
do $$
declare
  t text;
begin
  foreach t in array array['buildings', 'building_members', 'desk_handoffs', 'desk_spots'] loop
    execute format('alter table private.%I enable row level security', t);
    execute format('revoke all on table private.%I from public, anon, authenticated', t);
  end loop;
end;
$$;

/* "1000 Coast Highway, Apt 4" and "1000 coast hwy." are one door. */
create or replace function private.door_key(p_line1 text, p_zip text)
returns text language plpgsql immutable set search_path = public
as $$
declare
  v text := lower(coalesce(p_line1, ''));
  r text[];
begin
  v := regexp_replace(v, '(,|\s)\s*(#|apt\.?|apartment|unit|suite|ste\.?|no\.?)\s*[a-z0-9-]+\s*$', '');
  v := btrim(regexp_replace(regexp_replace(v, '[^a-z0-9 ]', ' ', 'g'), '\s+', ' ', 'g'));
  foreach r slice 1 in array array[['street', 'st'], ['drive', 'dr'], ['avenue', 'ave'], ['boulevard', 'blvd'], ['road', 'rd'], ['lane', 'ln'], ['court', 'ct'], ['place', 'pl'], ['circle', 'cir'], ['parkway', 'pkwy'], ['highway', 'hwy'], ['terrace', 'ter'], ['north', 'n'], ['south', 's'], ['east', 'e'], ['west', 'w']] loop
    v := regexp_replace(v, '\m' || r[1] || '\M', r[2], 'g');
  end loop;
  return v || '|' || left(coalesce(p_zip, ''), 5);
end;
$$;
create or replace function private.unit_of(p_line1 text, p_line2 text)
returns text language sql immutable set search_path = public
as $$ select nullif(left(btrim(regexp_replace(coalesce(nullif(btrim(p_line2), ''), (regexp_match(p_line1, '(?:,|\s)\s*(?:#|apt\.?|apartment|unit|suite|ste\.?|no\.?)\s*([a-z0-9-]+)\s*$', 'i'))[1], ''), '^(#|apt\.?|apartment|unit|suite|ste\.?|no\.?)\s*', '', 'i')), 20), '') $$;

create or replace function private.desk_works_at(p_building uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select public.is_admin() or (private.switch_on('building_portal', auth.uid()) and exists (select 1 from private.building_members m join private.buildings b on b.id = m.building_id where m.building_id = p_building and m.user_id = auth.uid() and b.active)) $$;

/* Every stop at one building's door. "desk" is whether the resident has things handed over there. */
create or replace function private.building_stops(p_building uuid, p_from date, p_to date)
returns table (stop_id uuid, kind text, status text, day date, seq integer, driver_id uuid, who uuid, unit text, desk boolean, bags integer, order_id uuid, shop_order_id uuid, arrived_at timestamptz, completed_at timestamptz)
language sql stable security definer set search_path = public
as $$
  with b as (select x.door_key, x.zip from private.buildings x where x.id = p_building)
  select s.id, s.kind::text, s.status::text, s.service_date, s.seq, s.assigned_driver_id, o.user_id, private.unit_of(a.line1, a.line2),
      exists (select 1 from public.delivery_profiles d where d.address_id = a.id and (d.handoff = 'doorman' or d.entry in ('doorman', 'concierge', 'valet'))), coalesce(o.bag_count, s.expected_bag_count), o.id, null::uuid, s.arrived_at, s.completed_at
    from b join public.addresses a on a.zip = b.zip and private.door_key(a.line1, a.zip) = b.door_key join public.stops s on s.address_id = a.id join public.orders o on o.id = s.order_id
    where s.kind in ('laundry_pickup', 'laundry_return') and s.service_date between p_from and p_to
  union all
  select s.id, 'store', s.status::text, s.service_date, s.seq, s.assigned_driver_id, x.user_id, private.unit_of(x.line1, x.line2), x.handoff is not distinct from 'doorman', coalesce(s.parcel_count, 1), null, x.id, s.arrived_at, s.completed_at
    from b join public.shop_orders x on x.zip = b.zip and private.door_key(x.line1, x.zip) = b.door_key join public.stops s on s.shop_order_id = x.id and s.kind = 'retail_dropoff'
    where s.service_date between p_from and p_to;
$$;

/* Where they work. Empty for everyone else, and while it's off. */
create or replace function public.my_buildings()
returns jsonb language sql stable security definer set search_path = public
as $$ select coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'line1', b.line1, 'city', b.city, 'driver_note', b.driver_note) order by b.name)
  from private.building_members m join private.buildings b on b.id = m.building_id where m.user_id = auth.uid() and b.active and private.switch_on('building_portal', auth.uid())), '[]') $$;

create or replace function public.desk_day(p_building uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not private.desk_works_at(p_building) then raise exception 'Ask us to add you to this building.' using errcode = '42501', hint = 'said'; end if;
  -- Yesterday, to finish what's still at the desk, and a week ahead.
  if p_day is null or p_day not between v_today - 1 and v_today + 7 then raise exception 'Pick a day this week.' using errcode = '22023', hint = 'said'; end if;
  return jsonb_build_object('day', p_day, 'today', v_today,
    'stops', coalesce((select jsonb_agg(jsonb_build_object('id', t.stop_id, 'unit', t.unit, 'kind', case t.kind when 'laundry_pickup' then 'pickup' when 'laundry_return' then 'return' else 'store' end,
        'state', case when t.status = 'completed' then 'done' when t.status = 'exception' then 'problem' when t.arrived_at is not null then 'here' when t.status = 'enroute' then 'coming' else 'planned' end,
        'from', case when t.kind = 'laundry_pickup' then o.scheduled_for end, 'by', private.stop_due(s), 'bags', t.bags, 'driver', case when t.status in ('enroute', 'completed') then split_part(d.full_name, ' ', 1) end,
        'spot', p.spot, 'spot_code', p.code, 'done_at', t.completed_at,
        'handoffs', coalesce((select jsonb_object_agg(h.event, jsonb_build_object('bags', h.bags, 'at', h.at)) from private.desk_handoffs h where h.stop_id = t.stop_id), '{}')) order by private.stop_due(s), t.unit)
      from private.building_stops(p_building, p_day, p_day) t join public.stops s on s.id = t.stop_id left join public.orders o on o.id = t.order_id left join public.profiles d on d.id = t.driver_id left join private.desk_spots p on p.stop_id = t.stop_id where t.desk), '[]'));
end;
$$;
/* A stop the desk may act on: at their building, and handed over at the desk. */
create or replace function private.desk_stop(p_building uuid, p_stop uuid)
returns public.stops language plpgsql stable security definer set search_path = public
as $$
declare
  s public.stops;
begin
  if not private.desk_works_at(p_building) then raise exception 'Ask us to add you to this building.' using errcode = '42501', hint = 'said'; end if;
  select x.* into s from public.stops x where x.id = p_stop and x.service_date between (now() at time zone 'America/Los_Angeles')::date - 7 and (now() at time zone 'America/Los_Angeles')::date + 7
    and exists (select 1 from private.building_stops(p_building, x.service_date, x.service_date) t where t.stop_id = x.id and t.desk);
  if s.id is null then raise exception 'That one isn''t at your desk.' using errcode = '42501', hint = 'said'; end if;
  return s;
end;
$$;
/* Bags in, bags out. The same one again corrects the count. */
create or replace function public.desk_record(p_building uuid, p_stop uuid, p_event text, p_bags integer)
returns void language plpgsql security definer set search_path = public
as $$
declare
  s public.stops := private.desk_stop(p_building, p_stop);
  v_pickup boolean := s.kind = 'laundry_pickup';
  v_ours integer; v_who uuid; v_url text; v_first boolean;
begin
  if p_event is null or p_event not in ('from_home', 'to_driver', 'from_driver', 'to_home') or (p_event in ('from_home', 'to_driver')) <> v_pickup then raise exception 'That doesn''t go with this one.' using errcode = '22023', hint = 'said'; end if;
  if p_bags is null or p_bags not between 1 and 40 then raise exception 'Count the bags, 1 to 40.' using errcode = '22023', hint = 'said'; end if;
  if p_event = 'from_driver' and s.status = 'pending' then raise exception 'The driver hasn''t set off yet.' using errcode = 'P0001', hint = 'said'; end if;
  if p_event = 'to_home' and not exists (select 1 from private.desk_handoffs h where h.stop_id = p_stop and h.event = 'from_driver') then raise exception 'Take it in from the driver first.' using errcode = 'P0001', hint = 'said'; end if;
  v_first := not exists (select 1 from private.desk_handoffs h where h.stop_id = p_stop and h.event = p_event);
  insert into private.desk_handoffs (stop_id, building_id, event, bags, by_id) values (p_stop, p_building, p_event, p_bags, auth.uid()) on conflict (stop_id, event) do update set bags = excluded.bags, by_id = excluded.by_id, at = now();
  select coalesce(o.user_id, x.user_id), case when o.id is not null then '/orders/' || o.id else '/shop/order/' || x.id end, coalesce(o.bag_count, s.parcel_count, s.expected_bag_count) into v_who, v_url, v_ours
    from (select 1) one left join public.orders o on o.id = s.order_id left join public.shop_orders x on x.id = s.shop_order_id;
  if p_event = 'from_driver' and v_first and v_who is not null then perform private.tell(v_who, case when s.kind = 'laundry_return' then 'Your laundry is at the front desk' else 'Your delivery is at the front desk' end, 'Pick it up when you''re ready.', v_url, 'desk-' || p_stop); end if;
  -- A count that isn't ours is worth a look while the driver is still close.
  if p_event in ('to_driver', 'from_driver') and v_ours is not null and p_bags <> v_ours then
    perform private.tell(a.id, 'A front desk counted ' || p_bags || ', and we have ' || v_ours, (select b.name from private.buildings b where b.id = p_building) || '. Check it with the driver.', '/buildings', 'desk-count-' || p_stop || '-' || p_event || '-' || p_bags || '-' || a.id) from public.profiles a where a.is_admin;
  end if;
end;
$$;
create or replace function public.desk_undo(p_building uuid, p_stop uuid, p_event text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  perform private.desk_stop(p_building, p_stop);
  if p_event = 'from_driver' and exists (select 1 from private.desk_handoffs h where h.stop_id = p_stop and h.event = 'to_home') then raise exception 'Undo giving it to them first.' using errcode = 'P0001', hint = 'said'; end if;
  delete from private.desk_handoffs h where h.stop_id = p_stop and h.event = p_event;
end;
$$;
create or replace function private.desk_line(p_spot text, p_code text)
returns text language sql immutable set search_path = public as $$ select 'Desk: ' || p_spot || coalesce(', code ' || p_code, '') $$;
/* Which locker or shelf, and its code, on this one stop. The driver hears there's something to read, not the code. */
create or replace function public.desk_spot(p_building uuid, p_stop uuid, p_spot text, p_code text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  s public.stops := private.desk_stop(p_building, p_stop);
  v_spot text := btrim(regexp_replace(coalesce(p_spot, ''), '\s+', ' ', 'g')); v_code text := nullif(btrim(regexp_replace(coalesce(p_code, ''), '\s+', ' ', 'g')), '');
begin
  if s.status not in ('pending', 'enroute') then raise exception 'That one''s already done.' using errcode = 'P0001', hint = 'said'; end if;
  if length(v_spot) not between 2 and 60 or length(coalesce(v_code, '')) > 20 then raise exception 'Say where, like Locker 12.' using errcode = '22023', hint = 'said'; end if;
  insert into private.desk_spots (stop_id, spot, code, by_id) values (p_stop, v_spot, v_code, auth.uid()) on conflict (stop_id) do update set spot = excluded.spot, code = excluded.code, by_id = excluded.by_id, at = now();
  update public.stops x set notes = concat_ws(E'\n', nullif(btrim(regexp_replace(coalesce(x.notes, ''), '(^|\n)Desk: [^\n]*', '', 'g'), E'\n '), ''), private.desk_line(v_spot, v_code)) where x.id = p_stop;
  if s.assigned_driver_id is not null then perform private.tell(s.assigned_driver_id, 'Where to leave it', 'The front desk added it to the stop.', '/stop/' || p_stop, 'desk-spot-' || p_stop || '-' || extract(epoch from clock_timestamp())::bigint); end if;
end;
$$;
/* Done means nobody needs the code again. */
create or replace function private.stop_forgets_desk()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  new.notes := nullif(btrim(regexp_replace(new.notes, '(^|\n)Desk: [^\n]*', '', 'g'), E'\n '), '');
  update private.desk_spots set code = null where stop_id = new.id and code is not null;
  return new;
end;
$$;
drop trigger if exists stops_forget_desk on public.stops;
create trigger stops_forget_desk before update of status on public.stops for each row when (new.status = 'completed' and old.status is distinct from 'completed' and new.notes ~ '(^|\n)Desk: ') execute function private.stop_forgets_desk();
/* How drivers check in at a building goes on every stop there. */
create or replace function private.stop_building_words()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_note text;
begin
  select b.driver_note into v_note from private.buildings b where b.active and nullif(btrim(b.driver_note), '') is not null and b.door_key = coalesce((select private.door_key(a.line1, a.zip) from public.addresses a where a.id = new.address_id), (select private.door_key(x.line1, x.zip) from public.shop_orders x where x.id = new.shop_order_id));
  if v_note is not null then new.notes := concat_ws(E'\n', new.notes, 'Building: ' || v_note); end if;
  return new;
end;
$$;
drop trigger if exists stops_door_zbuilding on public.stops;
create trigger stops_door_zbuilding before insert on public.stops for each row when (new.kind in ('laundry_pickup', 'laundry_return', 'retail_dropoff') and new.status in ('pending', 'enroute')) execute function private.stop_building_words();

/*
 * What a building's residents did with us. Real rows only. Under three homes it says so and gives no numbers, so it can't be read back
 * to one of them. A shared trip is a day one driver did laundry and store stops together with this building on the route. Miles and CO2
 * are the building's part of what that day measured, and stay empty until WashHQ's real address is set and the day was measured.
 */
create or replace function public.building_report(p_building uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  b private.buildings;
  v_homes integer; v_ever integer; r record; g record; c record; v_factor numeric;
begin
  if not private.desk_works_at(p_building) then raise exception 'Ask us to add you to this building.' using errcode = '42501', hint = 'said'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Choose up to a year.' using errcode = '22023', hint = 'said'; end if;
  select * into b from private.buildings x where x.id = p_building;
  select count(distinct t.who) filter (where t.day >= p_from), count(distinct t.who) into v_homes, v_ever from private.building_stops(p_building, '2020-01-01', p_to) t where t.status = 'completed';
  if v_ever < 3 then return jsonb_build_object('name', b.name, 'from', p_from, 'to', p_to, 'few', true, 'needs', 3); end if;
  select count(*) filter (where t.kind = 'laundry_pickup') as pickups, count(*) filter (where t.kind = 'laundry_return') as returns, count(*) filter (where t.kind = 'store') as stores, count(*) as stops, count(distinct (t.driver_id, t.day)) as visits, coalesce(sum(t.bags) filter (where t.kind = 'laundry_pickup'), 0) as bags
    into r from private.building_stops(p_building, p_from, p_to) t where t.status = 'completed' and t.driver_id is not null;
  select count(*) as trips, count(*) filter (where q.saved_m is null) as waiting, sum(q.saved_m::numeric * q.mine / q.stops) / 1609.344 as miles into g
    from (select t.day, t.stops, t.saved_m, (select count(*) from private.building_stops(p_building, t.day, t.day) x where x.status = 'completed' and x.driver_id = t.driver_id) as mine from private.shared_trips(p_from, p_to) t) q where q.mine > 0;
  select f.value into v_factor from public.impact_factors f where f.key = 'co2_g_per_vehicle_mile';
  -- Always one row, so a building with no code still has a report.
  select x.code, private.code_uses(x.code, x.priced, null, null) as uses, (select count(*) from private.partner_uses u join public.orders o on o.id = u.order_id where u.code = x.code and o.paid)::integer as paid into c from (select 1) one left join private.partner_codes x on x.code = b.code;
  return jsonb_build_object('name', b.name, 'from', p_from, 'to', p_to, 'few', false, 'homes', case when v_homes >= 3 then v_homes end, 'homes_ever', v_ever, 'units', b.units,
    'pickups', r.pickups, 'returns', r.returns, 'stores', r.stores, 'bags', r.bags, 'stops', r.stops, 'visits', r.visits,
    'desk', (select count(distinct h.stop_id) from private.desk_handoffs h join public.stops s on s.id = h.stop_id where h.building_id = p_building and s.service_date between p_from and p_to),
    'code', b.code, 'code_uses', case when b.code is not null then c.uses end, 'code_paid', case when b.code is not null then c.paid end,
    'trips', g.trips, 'trips_waiting', g.waiting, 'miles', round(g.miles, 1), 'co2_kg', round(g.miles * v_factor / 1000, 1), 'measured', public.washhq_confirmed());
end;
$$;

-- ── Ops ──
create or replace function public.admin_buildings()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  return jsonb_build_object('on', coalesce((select (s.value ->> 'enabled')::boolean from public.app_settings s where s.key = 'building_portal'), false), 'buildings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'line1', b.line1, 'city', b.city, 'zip', b.zip, 'units', b.units, 'code', b.code, 'driver_note', b.driver_note, 'active', b.active,
      'addresses', (select count(*) from public.addresses a where a.zip = b.zip and private.door_key(a.line1, a.zip) = b.door_key),
      'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'email', u.email) order by p.full_name) from private.building_members m join auth.users u on u.id = m.user_id left join public.profiles p on p.id = m.user_id where m.building_id = b.id), '[]'),
      -- What the desk counted that isn't what we have, this week.
      'counts', coalesce((select jsonb_agg(jsonb_build_object('stop_id', h.stop_id, 'unit', t.unit, 'day', t.day, 'theirs', h.bags, 'ours', t.bags, 'event', h.event) order by h.at desc) from private.desk_handoffs h join private.building_stops(b.id, v_today - 7, v_today) t on t.stop_id = h.stop_id where h.event in ('to_driver', 'from_driver') and h.bags is distinct from t.bags), '[]')) order by b.active desc, b.name)
    from private.buildings b), '[]'));
end;
$$;
create or replace function public.save_building(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := p_id; v_code text := nullif(upper(btrim(p ->> 'code')), ''); v_note text := nullif(btrim(regexp_replace(p ->> 'driver_note', '\s+', ' ', 'g')), ''); v_key text := private.door_key(p ->> 'line1', p ->> 'zip');
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if length(btrim(coalesce(p ->> 'name', ''))) < 2 or length(btrim(coalesce(p ->> 'line1', ''))) < 3 or length(btrim(coalesce(p ->> 'city', ''))) < 2 or coalesce(p ->> 'zip', '') !~ '^[0-9]{5}$' then raise exception 'Add its name and full address.' using errcode = '22023', hint = 'said'; end if;
  if not exists (select 1 from public.service_area_zips z where z.zip = p ->> 'zip' and z.active) then raise exception 'We don''t serve that ZIP yet.' using errcode = '22023', hint = 'said'; end if;
  if (p ->> 'units') is not null and (p ->> 'units')::integer not between 2 and 5000 then raise exception 'Units are 2 to 5,000, or blank.' using errcode = '22023', hint = 'said'; end if;
  if v_code is not null and not exists (select 1 from private.partner_codes c where c.code = v_code) then raise exception 'There''s no code %. Make it in Partner codes first.', v_code using errcode = '22023', hint = 'said'; end if;
  if exists (select 1 from private.buildings b where b.door_key = v_key and b.id is distinct from p_id) then raise exception 'That address is already a building.' using errcode = '22023', hint = 'said'; end if;
  if v_id is null then
    insert into private.buildings (name, line1, city, zip, door_key, units, code, driver_note, active, made_by) values (btrim(p ->> 'name'), btrim(p ->> 'line1'), btrim(p ->> 'city'), p ->> 'zip', v_key, (p ->> 'units')::integer, v_code, v_note, coalesce((p ->> 'active')::boolean, true), auth.uid()) returning id into v_id;
  else
    update private.buildings set name = btrim(p ->> 'name'), line1 = btrim(p ->> 'line1'), city = btrim(p ->> 'city'), zip = p ->> 'zip', door_key = v_key, units = (p ->> 'units')::integer, code = v_code, driver_note = v_note, active = coalesce((p ->> 'active')::boolean, active) where id = v_id;
    if not found then raise exception 'That building is gone.' using errcode = 'P0002', hint = 'said'; end if;
  end if;
  -- Stops already booked get it too.
  update public.stops s set notes = nullif(concat_ws(E'\n', nullif(btrim(regexp_replace(coalesce(s.notes, ''), '(^|\n)Building: [^\n]*', '', 'g'), E'\n '), ''), case when b.active then 'Building: ' || b.driver_note end), '')
    from private.buildings b, private.building_stops(v_id, (now() at time zone 'America/Los_Angeles')::date, (now() at time zone 'America/Los_Angeles')::date + 30) t where b.id = v_id and s.id = t.stop_id and s.status in ('pending', 'enroute');
  return v_id;
end;
$$;
create or replace function public.set_building_person(p_building uuid, p_email text, p_on boolean)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  select u.id into v_user from auth.users u where lower(u.email) = lower(btrim(p_email)) and u.email_confirmed_at is not null;
  if v_user is null then raise exception 'Nobody has an account with that email yet. Ask them to sign up in the app first.' using errcode = 'P0001', hint = 'said'; end if;
  if p_on then insert into private.building_members (building_id, user_id, added_by) values (p_building, v_user, auth.uid()) on conflict do nothing;
  else delete from private.building_members m where m.building_id = p_building and m.user_id = v_user; end if;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.door_key(text, text)', 'private.unit_of(text, text)', 'private.desk_works_at(uuid)', 'private.building_stops(uuid, date, date)', 'private.desk_stop(uuid, uuid)', 'private.desk_line(text, text)', 'private.stop_forgets_desk()', 'private.stop_building_words()',
    'public.my_buildings()', 'public.desk_day(uuid, date)', 'public.desk_record(uuid, uuid, text, integer)', 'public.desk_undo(uuid, uuid, text)', 'public.desk_spot(uuid, uuid, text, text)', 'public.building_report(uuid, date, date)', 'public.admin_buildings()', 'public.save_building(uuid, jsonb)', 'public.set_building_person(uuid, text, boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end;
$$;
grant execute on function public.my_buildings(), public.desk_day(uuid, date), public.desk_record(uuid, uuid, text, integer), public.desk_undo(uuid, uuid, text), public.desk_spot(uuid, uuid, text, text), public.building_report(uuid, date, date), public.admin_buildings(), public.save_building(uuid, jsonb), public.set_building_person(uuid, text, boolean) to authenticated;
