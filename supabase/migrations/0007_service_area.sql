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

-- Same route rows the seed uses, plus Huntington Beach (no row existed).
-- Paths stay empty here; seed may fill geometry. Tracking uses route_id, not the path.
insert into public.routes (id, name, city, service_day, load_type, path)
values
  ('oc-irvine-north', 'OC · Irvine North', 'Irvine', 2, 'dual', '[]'),
  ('oc-santaana-central', 'OC · Santa Ana Central', 'Santa Ana', 3, 'dual', '[]'),
  ('oc-tustin-legacy', 'OC · Tustin Legacy', 'Tustin', 4, 'laundry', '[]'),
  ('oc-newport-coast', 'OC · Newport Coast', 'Newport Beach', 5, 'dual', '[]'),
  ('oc-costamesa-westside', 'OC · Costa Mesa Westside', 'Costa Mesa', 1, 'dual', '[]'),
  ('oc-huntington-beach', 'OC · Huntington Beach', 'Huntington Beach', 3, 'dual', '[]')
on conflict (id) do nothing;

insert into public.service_area_zips (zip, city, active, label, route_id) values
  ('92602', 'Irvine', true, 'Irvine', 'oc-irvine-north'),
  ('92603', 'Irvine', true, 'Irvine', 'oc-irvine-north'),
  ('92604', 'Irvine', true, 'Irvine', 'oc-irvine-north'),
  ('92606', 'Irvine', true, 'Irvine', 'oc-irvine-north'),
  ('92612', 'Irvine', true, 'Irvine', 'oc-irvine-north'),
  ('92614', 'Irvine', true, 'Irvine', 'oc-irvine-north'),
  ('92617', 'Irvine', true, 'Irvine', 'oc-irvine-north'),
  ('92618', 'Irvine', true, 'Irvine', 'oc-irvine-north'),
  ('92620', 'Irvine', true, 'Irvine', 'oc-irvine-north'),
  ('92660', 'Newport Beach', true, 'Newport Beach', 'oc-newport-coast'),
  ('92661', 'Newport Beach', true, 'Newport Beach', 'oc-newport-coast'),
  ('92662', 'Newport Beach', true, 'Newport Beach', 'oc-newport-coast'),
  ('92663', 'Newport Beach', true, 'Newport Beach', 'oc-newport-coast'),
  ('92625', 'Corona del Mar', true, 'Corona del Mar', 'oc-newport-coast'),
  ('92657', 'Newport Coast', true, 'Newport Coast', 'oc-newport-coast'),
  ('92626', 'Costa Mesa', true, 'Costa Mesa', 'oc-costamesa-westside'),
  ('92627', 'Costa Mesa', true, 'Costa Mesa', 'oc-costamesa-westside'),
  ('92646', 'Huntington Beach', true, 'Huntington Beach', 'oc-huntington-beach'),
  ('92647', 'Huntington Beach', true, 'Huntington Beach', 'oc-huntington-beach'),
  ('92648', 'Huntington Beach', true, 'Huntington Beach', 'oc-huntington-beach'),
  ('92649', 'Huntington Beach', true, 'Huntington Beach', 'oc-huntington-beach');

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

  if v_dow is distinct from v_service_day then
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

drop trigger if exists orders_require_service_area on public.orders;
create trigger orders_require_service_area
  before insert or update on public.orders
  for each row execute procedure public.enforce_order_service_area();

-- Retail is same-day on any weekday. The ZIP must be in the pilot.
-- The weekday is never consulted here.
create or replace function public.enforce_retail_service_area()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_route text;
begin
  if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id then
    return new;
  end if;

  select z.route_id into v_route
  from public.addresses a
  join public.service_area_zips z on z.zip = a.zip and z.active
  where a.user_id = new.user_id
  order by a.created_at
  limit 1;

  if coalesce(auth.role(), '') in ('authenticated', 'anon') and v_route is null then
    raise exception 'This address is not in the Rapidual service area' using errcode = '23514';
  end if;

  if v_route is not null then
    new.route_id := v_route;
  end if;
  return new;
end;
$$;

drop trigger if exists retail_orders_require_service_area on public.retail_orders;
create trigger retail_orders_require_service_area
  before insert or update on public.retail_orders
  for each row execute procedure public.enforce_retail_service_area();

-- New retail stops check the customer's ZIP only. Laundry day and hours
-- were already checked on the order. Updates never re-check, so turning a
-- ZIP off does not freeze a stop that is already on the road.
create or replace function public.enforce_stop_service_area()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_zip text;
begin
  if tg_op = 'UPDATE' then
    return new;
  end if;

  if new.kind in ('laundry_pickup', 'laundry_return') or new.retail_order_id is null then
    return new;
  end if;

  select a.zip into v_zip
  from public.retail_orders ro
  join public.addresses a on a.user_id = ro.user_id
  where ro.id = new.retail_order_id
  order by a.created_at
  limit 1;

  if coalesce(auth.role(), '') in ('authenticated', 'anon') and (
    v_zip is null or not exists (
      select 1 from public.service_area_zips z where z.zip = v_zip and z.active
    )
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

  select z.city, z.active into v_city, v_active
  from public.service_area_zips z
  where z.zip = v_zip;

  if v_active is not true then
    return jsonb_build_object(
      'in_service_area', false,
      'zip', v_zip,
      'city', v_city,
      'reason', 'out_of_area'
    );
  end if;

  -- A pilot ZIP with a pin outside Orange County is a bad pin, not a waitlist ZIP.
  if p_lat is not null and p_lng is not null and (
    (p_lat = 0 and p_lng = 0)
    or p_lat < 33.40 or p_lat > 33.95
    or p_lng < -118.20 or p_lng > -117.40
  ) then
    return jsonb_build_object(
      'in_service_area', false,
      'zip', v_zip,
      'city', v_city,
      'reason', 'outside_bounds'
    );
  end if;

  return jsonb_build_object(
    'in_service_area', true,
    'zip', v_zip,
    'city', v_city,
    'reason', 'in_area'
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

-- ── Service hours live in app_settings, not in the client ──
-- Days come from routes.service_day via service_area_zips.route_id.
-- Hours are this JSON so Routing can change them without an app release.

create table public.app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

comment on table public.app_settings is
  'Server configuration. pickup_windows holds the service hours used by available_pickup_days and order booking.';

-- Pilot default pending founder confirmation; single row, change without a release.
insert into public.app_settings (key, value) values (
  'pickup_windows',
  jsonb_build_object(
    'timezone', 'America/Los_Angeles',
    'windows', jsonb_build_array(
      jsonb_build_object('start', '08:00', 'end', '11:00', 'label', '8–11 AM', 'sort', 1),
      jsonb_build_object('start', '11:00', 'end', '14:00', 'label', '11 AM–2 PM', 'sort', 2),
      jsonb_build_object('start', '14:00', 'end', '17:00', 'label', '2–5 PM', 'sort', 3),
      jsonb_build_object('start', '17:00', 'end', '20:00', 'label', '5–8 PM', 'sort', 4)
    )
  )
);

alter table public.app_settings enable row level security;
revoke all on table public.app_settings from public, anon, authenticated;
grant select on table public.app_settings to authenticated, service_role;

create policy "read app settings" on public.app_settings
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
  v_windows jsonb;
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

  select z.route_id, r.name, r.service_day
    into v_route, v_route_name, v_service_day
  from public.service_area_zips z
  join public.routes r on r.id = z.route_id
  where z.zip = v_zip and z.active;

  if v_route is null or v_service_day is null then
    return;
  end if;

  select value -> 'windows' into v_windows
  from public.app_settings
  where key = 'pickup_windows';
  if v_windows is null then
    return;
  end if;

  v_limit := least(greatest(coalesce(p_count, 6), 1), 14);
  v_today := (now() at time zone 'America/Los_Angeles')::date;
  v_date := v_today;

  while v_found < v_limit and v_date < v_today + 90 loop
    v_date := v_date + 1;
    if extract(dow from v_date)::int is distinct from v_service_day then
      continue;
    end if;

    return query
      select
        v_date,
        w.label,
        ((v_date + w.window_start) at time zone 'America/Los_Angeles'),
        ((v_date + w.window_end) at time zone 'America/Los_Angeles'),
        v_route,
        v_route_name,
        'route'::text
      from (
        select
          elem ->> 'label' as label,
          (elem ->> 'start')::time as window_start,
          (elem ->> 'end')::time as window_end,
          coalesce((elem ->> 'sort')::int, 0) as sort
        from jsonb_array_elements(v_windows) elem
      ) w
      order by w.sort, w.window_start;

    v_found := v_found + 1;
  end loop;
end;
$$;

revoke all on function public.available_pickup_days(uuid, int) from public, anon;
grant execute on function public.available_pickup_days(uuid, int) to authenticated, service_role;

comment on function public.available_pickup_days(uuid, int) is
  'Next pickup days for an address. The weekday is routes.service_day for the ZIP route. The hours are app_settings.pickup_windows.';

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

-- B-60. Permissive owner policy stays. This restrictive policy also requires
-- the booked address to belong to the signed-in member.
create policy "book own address" on public.orders
  as restrictive
  for insert
  to authenticated
  with check (
    address_id is null
    or exists (
      select 1 from public.addresses a
      where a.id = address_id and a.user_id = auth.uid()
    )
  );

comment on function public.driver_can_read_address(uuid) is
  'B-24. True for an admin, or for a driver with a non-completed stop on a non-delivered order that references this address.';
