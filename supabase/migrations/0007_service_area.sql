-- Customer addresses: normalized ZIP, verification source, pilot gate, waitlist.
--
-- addresses.zip is stored as five digits (CHECK ^[0-9]{5}$). A BEFORE trigger
-- normalizes ZIP+4 and whitespace, then rejects ZIPs that are not an active
-- row in service_area_zips. Authenticated clients must set
-- addresses.verified_source to mapbox_search. lat/lng are the pin the
-- customer confirmed. geocoded_lat/geocoded_lng are the Mapbox point.
-- mapbox_id is the Mapbox feature id. service_role can read verified_source.
--
-- This migration does not change 0005_dispatch_bags.sql. The coordinate
-- fallback in create_laundry_custody stays with Routing.
--
-- ROLLBACK: supabase/rollbacks/0007_service_area.sql
-- Do not apply this file to the hosted project from CI or from an agent.

-- ── Pilot ZIPs (21 residential; PO-box ZIPs 92628 and 92615 excluded) ──
create table public.service_area_zips (
  zip        text primary key,
  city       text not null,
  active     boolean not null default true,
  label      text,
  route_id   text references public.routes (id),
  updated_at timestamptz not null default now(),
  constraint service_area_zips_zip_format check (zip ~ '^[0-9]{5}$')
);

comment on table public.service_area_zips is
  'Pilot booking allowlist. Change rows here to grow or shrink the area without an app release.';

insert into public.service_area_zips (zip, city, active, label) values
  ('92602', 'Irvine', true, 'Irvine'),
  ('92603', 'Irvine', true, 'Irvine'),
  ('92604', 'Irvine', true, 'Irvine'),
  ('92606', 'Irvine', true, 'Irvine'),
  ('92612', 'Irvine', true, 'Irvine'),
  ('92614', 'Irvine', true, 'Irvine'),
  ('92617', 'Irvine', true, 'Irvine'),
  ('92618', 'Irvine', true, 'Irvine'),
  ('92620', 'Irvine', true, 'Irvine'),
  ('92660', 'Newport Beach', true, 'Newport Beach'),
  ('92661', 'Newport Beach', true, 'Newport Beach'),
  ('92662', 'Newport Beach', true, 'Newport Beach'),
  ('92663', 'Newport Beach', true, 'Newport Beach'),
  ('92625', 'Corona del Mar', true, 'Corona del Mar'),
  ('92657', 'Newport Coast', true, 'Newport Coast'),
  ('92626', 'Costa Mesa', true, 'Costa Mesa'),
  ('92627', 'Costa Mesa', true, 'Costa Mesa'),
  ('92646', 'Huntington Beach', true, 'Huntington Beach'),
  ('92647', 'Huntington Beach', true, 'Huntington Beach'),
  ('92648', 'Huntington Beach', true, 'Huntington Beach'),
  ('92649', 'Huntington Beach', true, 'Huntington Beach');

create index service_area_zips_route_id_idx on public.service_area_zips (route_id);

-- ── Address coordinates and verification ───────────────────
alter table public.addresses
  add column verified_source text,
  add column geocoded_lat double precision,
  add column geocoded_lng double precision,
  add column mapbox_id text;

alter table public.addresses
  add constraint addresses_zip_format check (zip ~ '^[0-9]{5}$');

comment on column public.addresses.zip is
  'Normalized 5-digit US ZIP. ZIP+4 is reduced before storage.';
comment on column public.addresses.lat is
  'Confirmed pickup pin latitude. Not device GPS and not a fixed fallback.';
comment on column public.addresses.lng is
  'Confirmed pickup pin longitude. Not device GPS and not a fixed fallback.';
comment on column public.addresses.verified_source is
  'Coordinate source. mapbox_search means a Mapbox geocode the customer confirmed. Readable by service_role.';
comment on column public.addresses.geocoded_lat is
  'Latitude returned by the geocoder, before the customer moved the pin.';
comment on column public.addresses.geocoded_lng is
  'Longitude returned by the geocoder, before the customer moved the pin.';
comment on column public.addresses.mapbox_id is
  'Mapbox feature id for the verified street address.';

create index if not exists addresses_user_id_idx on public.addresses (user_id);
create index if not exists addresses_zip_idx on public.addresses (zip);
create index if not exists addresses_route_id_idx on public.addresses (route_id);

grant select on table public.addresses to service_role;

-- ── Waitlist ───────────────────────────────────────────────
create table public.waitlist (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references auth.users (id) on delete cascade,
  email        text,
  phone        text,
  zip          text not null,
  address_line text,
  lat          double precision,
  lng          double precision,
  consent      boolean not null,
  created_at   timestamptz not null default now(),
  notified_at  timestamptz,
  constraint waitlist_zip_format check (zip ~ '^[0-9]{5}$'),
  constraint waitlist_email_format check (
    email is null or email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  constraint waitlist_contact check (email is not null or phone is not null),
  constraint waitlist_consent check (consent = true),
  constraint waitlist_coords check (
    (lat is null and lng is null) or (lat is not null and lng is not null)
  )
);

comment on table public.waitlist is
  'People outside the pilot who asked to be told when we reach their ZIP. No public read.';

create unique index waitlist_email_zip_uidx
  on public.waitlist (lower(email), zip)
  where email is not null;
create unique index waitlist_phone_zip_uidx
  on public.waitlist (phone, zip)
  where phone is not null;
create index waitlist_user_id_idx on public.waitlist (user_id);
create index waitlist_zip_idx on public.waitlist (zip);

-- ── Normalize and gate addresses ───────────────────────────
create or replace function public.enforce_address_service_area()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_raw text;
  v_zip text;
begin
  v_raw := btrim(coalesce(new.zip, ''), E' \n\r\t');
  if v_raw ~ '^[0-9]{5}-[0-9]{4}$' or v_raw ~ '^[0-9]{5}$' then
    v_zip := left(v_raw, 5);
  else
    raise exception 'Enter a 5-digit ZIP' using errcode = '23514';
  end if;
  new.zip := v_zip;

  if not exists (
    select 1 from public.service_area_zips z
    where z.zip = new.zip and z.active
  ) then
    raise exception 'Address ZIP is outside the pilot service area' using errcode = '23514';
  end if;

  if new.line1 ~* '(^|[^a-z])p\.?\s*o\.?\s*box([^a-z]|$)|post\s+office\s+box' then
    raise exception 'PO boxes cannot be a pickup address' using errcode = '23514';
  end if;

  if new.lat is null or new.lng is null or (new.lat = 0 and new.lng = 0)
     or new.lat < 33.40 or new.lat > 33.95
     or new.lng < -118.20 or new.lng > -117.40 then
    raise exception 'Pickup coordinates are outside the Orange County pilot' using errcode = '23514';
  end if;

  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and new.verified_source is distinct from 'mapbox_search' then
    raise exception 'A pickup address must be verified with Mapbox' using errcode = '23514';
  end if;

  if coalesce(auth.role(), '') in ('authenticated', 'anon') and auth.uid() is not null then
    new.user_id := auth.uid();
  end if;

  return new;
end;
$$;

drop trigger if exists addresses_enforce_service_area on public.addresses;
create trigger addresses_enforce_service_area
  before insert or update on public.addresses
  for each row execute procedure public.enforce_address_service_area();

-- ── Orders cannot book outside the pilot ───────────────────
create or replace function public.enforce_order_service_area()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_zip text;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and new.address_id is null then
    raise exception 'A pickup address in the pilot service area is required' using errcode = '23514';
  end if;

  if new.address_id is null then
    return new;
  end if;

  select a.zip into v_zip from public.addresses a where a.id = new.address_id;
  if v_zip is null or not exists (
    select 1 from public.service_area_zips z where z.zip = v_zip and z.active
  ) then
    raise exception 'This address is not in the Rapidual service area' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists orders_require_service_area on public.orders;
create trigger orders_require_service_area
  before insert or update of address_id on public.orders
  for each row execute procedure public.enforce_order_service_area();

-- Laundry stops tied to an out-of-area address are rejected. Stops whose
-- order has no address are left alone (Routing owns the 0005 coordinate fallback).
create or replace function public.enforce_stop_service_area()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_address uuid;
  v_zip text;
begin
  if new.kind not in ('laundry_pickup', 'laundry_return') or new.order_id is null then
    return new;
  end if;
  select o.address_id into v_address from public.orders o where o.id = new.order_id;
  if v_address is null then
    return new;
  end if;
  select a.zip into v_zip from public.addresses a where a.id = v_address;
  if v_zip is null or not exists (
    select 1 from public.service_area_zips z where z.zip = v_zip and z.active
  ) then
    raise exception 'Stop address is outside the pilot service area' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists stops_require_service_area on public.stops;
create trigger stops_require_service_area
  before insert or update on public.stops
  for each row execute procedure public.enforce_stop_service_area();

-- ── Read API. The table decides, not the client constant. ──
create or replace function public.check_service_area(
  p_zip text,
  p_lat double precision default null,
  p_lng double precision default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_raw text;
  v_zip text;
  v_city text;
  v_active boolean;
begin
  if coalesce(auth.role(), '') = 'anon'
     or (coalesce(auth.role(), '') = 'authenticated' and auth.uid() is null) then
    raise exception 'Sign in to check the service area' using errcode = '42501';
  end if;

  v_raw := btrim(coalesce(p_zip, ''), E' \n\r\t');
  if v_raw ~ '^[0-9]{5}-[0-9]{4}$' or v_raw ~ '^[0-9]{5}$' then
    v_zip := left(v_raw, 5);
  else
    return jsonb_build_object(
      'in_service_area', false,
      'zip', null,
      'city', null,
      'reason', 'invalid_zip'
    );
  end if;

  if p_lat is not null and p_lng is not null and (
    p_lat = 0 and p_lng = 0
    or p_lat < 33.40 or p_lat > 33.95
    or p_lng < -118.20 or p_lng > -117.40
  ) then
    return jsonb_build_object(
      'in_service_area', false,
      'zip', v_zip,
      'city', null,
      'reason', 'outside_bounds'
    );
  end if;

  select z.city, z.active into v_city, v_active
  from public.service_area_zips z
  where z.zip = v_zip;

  if v_active is true then
    return jsonb_build_object(
      'in_service_area', true,
      'zip', v_zip,
      'city', v_city,
      'reason', 'in_area'
    );
  end if;

  return jsonb_build_object(
    'in_service_area', false,
    'zip', v_zip,
    'city', v_city,
    'reason', 'out_of_area'
  );
end;
$$;

create or replace function public.join_waitlist(
  p_email text,
  p_phone text,
  p_zip text,
  p_address_line text,
  p_lat double precision,
  p_lng double precision
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_phone text;
  v_raw text;
  v_zip text;
  v_id uuid;
  v_owner uuid;
begin
  if v_uid is null or coalesce(auth.role(), '') not in ('authenticated') then
    raise exception 'Sign in to join the waitlist' using errcode = '42501';
  end if;

  v_raw := btrim(coalesce(p_zip, ''), E' \n\r\t');
  if v_raw ~ '^[0-9]{5}-[0-9]{4}$' or v_raw ~ '^[0-9]{5}$' then
    v_zip := left(v_raw, 5);
  else
    return jsonb_build_object('status', 'invalid', 'reason', 'zip');
  end if;

  v_email := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_phone := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '');
  if v_phone is not null and length(v_phone) = 11 and left(v_phone, 1) = '1' then
    v_phone := substring(v_phone from 2);
  end if;
  if v_phone is not null and length(v_phone) <> 10 then
    return jsonb_build_object('status', 'invalid', 'reason', 'phone');
  end if;
  if v_email is not null and v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    return jsonb_build_object('status', 'invalid', 'reason', 'email');
  end if;
  if v_email is null and v_phone is null then
    return jsonb_build_object('status', 'invalid', 'reason', 'contact');
  end if;

  select w.id, w.user_id into v_id, v_owner
  from public.waitlist w
  where w.zip = v_zip
    and (
      w.user_id = v_uid
      or (v_email is not null and lower(w.email) = v_email)
      or (v_phone is not null and w.phone = v_phone)
    )
  limit 1;

  if v_id is not null then
    return jsonb_build_object(
      'status', 'exists',
      'id', case when v_owner = v_uid then v_id else null end,
      'zip', v_zip
    );
  end if;

  insert into public.waitlist (user_id, email, phone, zip, address_line, lat, lng, consent)
  values (v_uid, v_email, v_phone, v_zip, nullif(btrim(coalesce(p_address_line, '')), ''), p_lat, p_lng, true)
  returning id into v_id;

  return jsonb_build_object('status', 'created', 'id', v_id, 'zip', v_zip);
exception
  when unique_violation then
    return jsonb_build_object('status', 'exists', 'id', null, 'zip', v_zip);
end;
$$;

revoke all on function public.check_service_area(text, double precision, double precision) from public, anon;
revoke all on function public.join_waitlist(text, text, text, text, double precision, double precision) from public, anon;
grant execute on function public.check_service_area(text, double precision, double precision) to authenticated, service_role;
grant execute on function public.join_waitlist(text, text, text, text, double precision, double precision) to authenticated, service_role;

-- ── RLS ────────────────────────────────────────────────────
alter table public.service_area_zips enable row level security;
alter table public.waitlist enable row level security;

revoke all on table public.service_area_zips from public, anon, authenticated;
grant select on table public.service_area_zips to authenticated, service_role;

revoke all on table public.waitlist from public, anon, authenticated;
grant select, insert on table public.waitlist to anon, authenticated;
grant select, insert, update, delete on table public.waitlist to service_role;

create policy "read service area" on public.service_area_zips
  for select to authenticated
  using (true);

create policy "anon inserts waitlist" on public.waitlist
  for insert to anon
  with check (user_id is null);

create policy "users insert own waitlist" on public.waitlist
  for insert to authenticated
  with check (user_id = auth.uid());

create policy "users read own waitlist" on public.waitlist
  for select to authenticated
  using (user_id = auth.uid());

-- ── Pickup days and windows ────────────────────────────────
-- routes.service_day is one weekday per route. service_area_zips.route_id
-- can point a ZIP at a route, but no pilot ZIP is linked yet.
-- Until Routing sets those route ids, available_pickup_days uses
-- pickup_schedule_defaults: Monday–Saturday, four windows.
-- Weekday numbers match routes.service_day (0 = Sunday … 6 = Saturday).

create table public.pickup_schedule_defaults (
  id           int generated always as identity primary key,
  weekday      smallint not null check (weekday between 0 and 6),
  window_start time not null,
  window_end   time not null,
  label        text not null,
  sort         smallint not null,
  unique (weekday, window_start)
);

comment on table public.pickup_schedule_defaults is
  'Default pickup weekdays and windows. Used when a pilot ZIP has no service_area_zips.route_id. Not a client constant.';

insert into public.pickup_schedule_defaults (weekday, window_start, window_end, label, sort)
select day.weekday, win.window_start, win.window_end, win.label, win.sort
from (values (1), (2), (3), (4), (5), (6)) as day (weekday)
cross join (
  values
    (time '08:00', time '11:00', '8–11 AM', 1),
    (time '11:00', time '14:00', '11 AM–2 PM', 2),
    (time '14:00', time '17:00', '2–5 PM', 3),
    (time '17:00', time '20:00', '5–8 PM', 4)
) as win (window_start, window_end, label, sort);

create index pickup_schedule_defaults_weekday_idx
  on public.pickup_schedule_defaults (weekday, sort);

alter table public.pickup_schedule_defaults enable row level security;
revoke all on table public.pickup_schedule_defaults from public, anon, authenticated;
grant select on table public.pickup_schedule_defaults to authenticated, service_role;

create policy "read pickup schedule defaults" on public.pickup_schedule_defaults
  for select to authenticated
  using (true);

create or replace function public.available_pickup_days(p_address uuid, p_count int default 6)
returns table (
  service_date    date,
  window_label    text,
  starts_at       timestamptz,
  ends_at         timestamptz,
  route_id        text,
  route_name      text,
  schedule_source text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_zip text;
  v_route text;
  v_route_name text;
  v_service_day int;
  v_source text;
  v_today date;
  v_date date;
  v_found int := 0;
  v_limit int;
begin
  if coalesce(auth.role(), '') = 'anon'
     or (coalesce(auth.role(), '') = 'authenticated' and auth.uid() is null) then
    raise exception 'Sign in to see pickup days' using errcode = '42501';
  end if;

  select a.user_id, a.zip into v_owner, v_zip
  from public.addresses a
  where a.id = p_address;

  if v_owner is null then
    raise exception 'Address not found' using errcode = '42501';
  end if;

  if coalesce(auth.role(), '') = 'authenticated'
     and v_owner is distinct from auth.uid()
     and not public.is_admin() then
    raise exception 'Cannot read another member address' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.service_area_zips z
    where z.zip = v_zip and z.active
  ) then
    return;
  end if;

  select z.route_id, r.name, r.service_day
    into v_route, v_route_name, v_service_day
  from public.service_area_zips z
  left join public.routes r on r.id = z.route_id
  where z.zip = v_zip and z.active;

  if v_route is not null and v_service_day is not null then
    v_source := 'route';
  else
    v_route := null;
    v_route_name := null;
    v_service_day := null;
    v_source := 'default';
  end if;

  v_limit := least(greatest(coalesce(p_count, 6), 1), 14);
  v_today := (now() at time zone 'America/Los_Angeles')::date;
  v_date := v_today;

  while v_found < v_limit and v_date < v_today + 70 loop
    v_date := v_date + 1;
    if v_source = 'route' and extract(dow from v_date)::int is distinct from v_service_day then
      continue;
    end if;
    if not exists (
      select 1 from public.pickup_schedule_defaults d
      where d.weekday = extract(dow from v_date)::int
    ) then
      continue;
    end if;

    return query
      select
        v_date,
        d.label,
        ((v_date + d.window_start) at time zone 'America/Los_Angeles'),
        ((v_date + d.window_end) at time zone 'America/Los_Angeles'),
        v_route,
        v_route_name,
        v_source
      from public.pickup_schedule_defaults d
      where d.weekday = extract(dow from v_date)::int
      order by d.sort, d.window_start;

    v_found := v_found + 1;
  end loop;
end;
$$;

revoke all on function public.available_pickup_days(uuid, int) from public, anon;
grant execute on function public.available_pickup_days(uuid, int) to authenticated, service_role;

comment on function public.available_pickup_days(uuid, int) is
  'Next pickup days and windows for an address. Uses the route service day when service_area_zips.route_id is set; otherwise Monday–Saturday from pickup_schedule_defaults.';

-- B-24: a driver may read only the address on an order they are assigned
-- right now. Completed and delivered work does not keep that access.
-- Retail assignment no longer exposes every address for that customer.
create index if not exists orders_address_id_idx on public.orders (address_id);
create index if not exists stops_driver_order_active_idx
  on public.stops (assigned_driver_id, order_id)
  where status in ('pending', 'enroute', 'exception');

create or replace function public.driver_can_read_address(p_address uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin()
    or exists (
      select 1
      from public.orders o
      join public.stops s on s.order_id = o.id
      where o.address_id = p_address
        and s.assigned_driver_id = auth.uid()
        and s.status is distinct from 'completed'
        and o.stage is distinct from 'delivered'
    );
$$;

revoke all on function public.driver_can_read_address(uuid) from public, anon;
grant execute on function public.driver_can_read_address(uuid) to authenticated;

drop policy if exists "assigned driver reads addresses" on public.addresses;
create policy "assigned driver reads addresses" on public.addresses
  for select to authenticated
  using (public.driver_can_read_address(id));

comment on function public.driver_can_read_address(uuid) is
  'B-24. True for an admin, or for a driver with a non-completed stop on a non-delivered order that references this address.';
