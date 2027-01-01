-- 0124: WashHQ's bench. How each customer likes their laundry, a one-tap flag for a stain, damage, or a missing
-- item, and one event when an order is ready to go back. That event is what dispatch reads, and what lets a customer
-- add something from a store to the same trip.
-- Adds only. Two switches, both off: app_settings 'plant_station' and 'laundry_add_on'.

insert into public.app_settings (key, value) values
  ('plant_station', '{"enabled": false, "testers": []}'::jsonb), ('laundry_add_on', '{"enabled": false, "testers": []}'::jsonb) on conflict (key) do nothing;
create or replace function private.switch_on(p_key text, p_user uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((select coalesce((s.value -> 'enabled')::boolean, false) or coalesce(s.value -> 'testers' ? p_user::text, false) from public.app_settings s where s.key = p_key), false) $$;
create or replace function private.on_the_bench()
returns boolean language sql stable security definer set search_path = public
as $$ select (public.is_washhq() or public.is_admin()) and private.switch_on('plant_station', auth.uid()) $$;

-- ── Only what WashHQ can really do ─────────────────────────
-- Regular or no scent, cold or warm, hang dry. Hypoallergenic, hot, and delicates apart came out before anyone could pick them.
update public.delivery_profiles set detergent = case detergent when 'hypoallergenic' then 'scent_free' else detergent end, water = case water when 'hot' then 'warm' else water end, delicates = false
  where detergent = 'hypoallergenic' or water = 'hot' or delicates;
alter table public.delivery_profiles drop constraint if exists delivery_profiles_can_do;
alter table public.delivery_profiles add constraint delivery_profiles_can_do check (detergent <> 'hypoallergenic' and water <> 'hot' and not delicates);

-- ── Something's wrong with a bag ───────────────────────────
create table if not exists public.plant_flags (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  bag_id uuid references public.bags (id) on delete set null,
  kind text not null check (kind in ('stain', 'damage', 'missing_item', 'other')),
  note text check (length(note) <= 500),
  photo_path text check (length(photo_path) <= 300),
  made_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists plant_flags_order on public.plant_flags (order_id, created_at);
alter table public.plant_flags enable row level security;
revoke all on table public.plant_flags from public, anon, authenticated;
grant select on table public.plant_flags to authenticated;
grant all on table public.plant_flags to service_role;
drop policy if exists "staff read flags" on public.plant_flags;
create policy "staff read flags" on public.plant_flags for select to authenticated using (public.is_washhq() or public.is_admin());

alter table public.ops_alerts add column if not exists photo_path text;
alter table public.ops_alerts drop constraint if exists ops_alerts_kind_check;
alter table public.ops_alerts add constraint ops_alerts_kind_check check (kind in ('late_stop', 'stuck_driver', 'failed_payment', 'refund_mismatch', 'low_rating', 'plant_flag'));
-- The regular scan closes what it no longer finds. It doesn't look for these, so a person closes them. The Reports list shows their photo.
do $$
declare
  v_src text := pg_get_functiondef('public.refresh_ops_alerts(timestamptz)'::regprocedure);
  v_list text := pg_get_functiondef('public.problem_reports(boolean, integer)'::regprocedure);
begin
  if position('''plant_flag''' in v_src) = 0 then
    if position('and kind <> ''low_rating''' in v_src) = 0 then raise exception 'refresh_ops_alerts is not the version this migration knows'; end if;
    execute replace(v_src, 'and kind <> ''low_rating''', 'and kind not in (''low_rating'', ''plant_flag'')');
  end if;
  if position('a.photo_path' in v_list) = 0 then
    if position('a.issue, a.details, null::text, a.status' in v_list) = 0 then raise exception 'problem_reports is not the version this migration knows'; end if;
    execute replace(v_list, 'a.issue, a.details, null::text, a.status', 'a.issue, a.details, a.photo_path, a.status');
  end if;
end;
$$;

/* One tap, and a photo if they took one. It's on the Reports list and on every admin's phone before they put the bag down. */
create or replace function public.flag_order(p_order uuid, p_kind text, p_note text default null, p_photo text default null, p_bag uuid default null)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := gen_random_uuid();
  v_name text;
  v_tag text;
  v_words text;
begin
  if not private.on_the_bench() then raise exception 'Only WashHQ can flag a bag.' using errcode = '42501', hint = 'said'; end if;
  if p_kind is null or p_kind not in ('stain', 'damage', 'missing_item', 'other') then raise exception 'Say what''s wrong' using errcode = '22023'; end if;
  if length(btrim(p_note)) > 500 then raise exception 'Keep the note under 500 letters.' using errcode = '22023', hint = 'said'; end if;
  -- Only a photo they took. A path is a claim about a file until it's theirs.
  if p_photo is not null and p_photo !~ ('^' || auth.uid()::text || '/plant/[A-Za-z0-9._-]+$') then raise exception 'That photo isn''t yours to add' using errcode = '42501'; end if;
  select p.full_name into v_name from public.orders o join public.profiles p on p.id = o.user_id where o.id = p_order and exists (select 1 from public.bags b where b.order_id = o.id and b.custody in ('at_washhq', 'counted', 'washing', 'ready'));
  if not found then raise exception 'That order isn''t at WashHQ.' using errcode = 'P0001', hint = 'said'; end if;
  if p_bag is not null then
    select b.tag_id into v_tag from public.bags b where b.id = p_bag and b.order_id = p_order;
    if not found then raise exception 'That bag isn''t on this order' using errcode = '22023'; end if;
  end if;
  insert into public.plant_flags (id, order_id, bag_id, kind, note, photo_path, made_by) values (v_id, p_order, p_bag, p_kind, nullif(btrim(p_note), ''), p_photo, auth.uid());
  v_words := concat_ws(' ', 'WashHQ found', case p_kind when 'stain' then 'a stain' when 'damage' then 'damage' when 'missing_item' then 'something missing' else 'a problem' end,
    'on laundry order #' || upper(right(p_order::text, 4)) || coalesce(', bag ' || v_tag, '') || '.', nullif(btrim(p_note), ''));
  perform private.ops_upsert_alert('plant:' || v_id, 'plant_flag', 'other', v_words, p_order, null, null, null, null, v_name);
  update public.ops_alerts set photo_path = p_photo where fingerprint = 'plant:' || v_id;
  perform private.tell(p.id, 'WashHQ flagged a bag', v_words, '/reports', 'plant-' || v_id || '-' || p.id) from public.profiles p where p.is_admin and p.id <> auth.uid();
  return v_id;
end;
$$;
/* Closing it on the Reports list clears it from the bench. */
create or replace function private.plant_flag_answered()
returns trigger language plpgsql security definer set search_path = public
as $$ begin update public.plant_flags set resolved_at = new.resolved_at where id = substr(new.fingerprint, 7)::uuid; return null; end; $$;
drop trigger if exists ops_alerts_plant on public.ops_alerts;
create trigger ops_alerts_plant after update of status on public.ops_alerts for each row when (new.kind = 'plant_flag' and new.status is distinct from old.status) execute function private.plant_flag_answered();

-- ── Ready to go back ───────────────────────────────────────
create table if not exists public.return_handoffs (
  order_id uuid primary key references public.orders (id) on delete cascade,
  bags integer not null check (bags > 0),
  ready_at timestamptz not null default now(),
  ready_by uuid references auth.users (id) on delete set null
);
create index if not exists return_handoffs_at on public.return_handoffs (ready_at);
alter table public.return_handoffs enable row level security;
revoke all on table public.return_handoffs from public, anon, authenticated;
grant select on table public.return_handoffs to authenticated;
grant all on table public.return_handoffs to service_role;
drop policy if exists "staff read handoffs" on public.return_handoffs;
create policy "staff read handoffs" on public.return_handoffs for select to authenticated using (public.is_washhq() or public.is_admin());

/* What dispatch asks: which clean orders can go on a route that day, and who has them. Admins, and the server. */
create or replace function public.ready_returns(p_date date)
returns table (order_id uuid, stop_id uuid, bags integer, ready_at timestamptz, assigned_driver_id uuid, lat double precision, lng double precision)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or coalesce(auth.role(), '') = 'service_role') then raise exception 'Only dispatch can read this' using errcode = '42501'; end if;
  return query select h.order_id, s.id, h.bags, h.ready_at, s.assigned_driver_id, s.lat::double precision, s.lng::double precision
    from public.return_handoffs h join public.stops s on s.order_id = h.order_id and s.kind = 'laundry_return' and s.status = 'pending'
    where s.service_date <= p_date order by h.ready_at, h.order_id;
end;
$$;

-- ── Something from a store, on the same trip ───────────────
-- Apple only allows an offer by push to someone who asked for them. Everyone else sees it in the app, and nowhere else.
create table if not exists public.offer_choices (
  user_id uuid primary key references auth.users (id) on delete cascade,
  push boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.offer_choices enable row level security;
revoke all on table public.offer_choices from public, anon, authenticated;
grant select on table public.offer_choices to authenticated;
grant all on table public.offer_choices to service_role;
drop policy if exists "own offer choice" on public.offer_choices;
create policy "own offer choice" on public.offer_choices for select to authenticated using (user_id = auth.uid());
create or replace function public.set_offer_push(p_on boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  insert into public.offer_choices (user_id, push) values (auth.uid(), coalesce(p_on, false)) on conflict (user_id) do update set push = excluded.push, updated_at = now();
end;
$$;
/* Their next laundry stop, when a store on sale is on its way and nothing's been added yet. Null when there's nothing to offer. */
create or replace function private.add_on_for(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  s public.stops;
begin
  if not (private.switch_on('laundry_add_on', p_user) and private.same_day_on(p_user)) then return null; end if;
  s := private.next_laundry_stop(p_user);
  if s.id is null or exists (select 1 from public.shop_orders o where o.laundry_order_id = s.order_id and o.state not in ('canceled', 'expired')) then return null; end if;
  if not exists (select 1 from public.stores b where b.status = 'live' and private.chain_shown(b.chain_id) and private.branch_detour(b.id, s.id) <= (private.same_day('bundle_detour_miles') #>> '{}')::numeric) then return null; end if;
  return jsonb_build_object('order_id', s.order_id, 'date', s.service_date, 'kind', s.kind, 'fee_cents', private.same_day_int('bundle_cents'),
    'ready', exists (select 1 from public.return_handoffs h where h.order_id = s.order_id));
end;
$$;
create or replace function public.my_add_on()
returns jsonb language sql stable security definer set search_path = public
as $$ select jsonb_build_object('on', private.switch_on('laundry_add_on', auth.uid()), 'push', coalesce((select c.push from public.offer_choices c where c.user_id = auth.uid()), false), 'offer', private.add_on_for(auth.uid())) $$;

/* The last bag is clean. Says so once, for dispatch and for the customer. */
create or replace function private.order_ready()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid;
  v_offer jsonb;
  v_bags integer;
begin
  if not private.switch_on('plant_station', auth.uid()) then return null; end if;
  -- One at a time for each order, so two bags finished together are still one event.
  select o.user_id into v_user from public.orders o where o.id = new.order_id for update;
  if exists (select 1 from public.bags b where b.order_id = new.order_id and b.custody <> 'ready') then return null; end if;
  select count(*) into v_bags from public.bags b where b.order_id = new.order_id;
  insert into public.return_handoffs (order_id, bags, ready_by) values (new.order_id, v_bags, auth.uid()) on conflict (order_id) do nothing;
  if not found then return null; end if;
  v_offer := private.add_on_for(v_user);
  if v_offer ->> 'order_id' = new.order_id::text and v_offer ->> 'kind' = 'laundry_return' and exists (select 1 from public.offer_choices c where c.user_id = v_user and c.push) then
    perform private.tell(v_user, 'Your laundry is clean', 'Want something from a store with it? Delivery is $' || to_char((v_offer ->> 'fee_cents')::numeric / 100, 'FM990.00') || ' on the same trip.', '/(tabs)/marketplace', 'add-on-' || new.order_id);
  end if;
  return null;
exception when others then
  -- A clean bag is clean whatever happens here.
  raise warning 'order_ready: % %', sqlstate, sqlerrm;
  return null;
end;
$$;
drop trigger if exists bags_order_ready on public.bags;
create trigger bags_order_ready after update of custody on public.bags for each row when (new.custody = 'ready' and old.custody is distinct from new.custody) execute function private.order_ready();

/* The bench: every order here or on its way in, how they like it, and what's been flagged. */
create or replace function public.plant_board()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not private.on_the_bench() then return jsonb_build_object('on', false, 'orders', '[]'::jsonb); end if;
  return jsonb_build_object('on', true, 'orders', coalesce((
    select jsonb_agg(jsonb_build_object('order_id', o.id,
      'detergent', coalesce(o.preferences ->> 'detergent', 'standard'), 'water', coalesce(o.preferences ->> 'waterTemp', 'warm'), 'hang_dry', coalesce(o.preferences ->> 'fold', '') = 'hang_dry', 'note', nullif(btrim(o.preferences ->> 'notes'), ''),
      'ready_at', h.ready_at, 'goes_back', r.service_date, 'driver', split_part(d.full_name, ' ', 1),
      'flags', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'note', f.note, 'tag', b.tag_id, 'at', f.created_at, 'resolved', f.resolved_at is not null) order by f.created_at) from public.plant_flags f left join public.bags b on b.id = f.bag_id where f.order_id = o.id), '[]')) order by o.created_at)
    from public.orders o
    left join public.return_handoffs h on h.order_id = o.id
    left join lateral (select s.service_date, s.assigned_driver_id from public.stops s where s.order_id = o.id and s.kind = 'laundry_return' order by s.service_date desc limit 1) r on true
    left join public.profiles d on d.id = r.assigned_driver_id
    where exists (select 1 from public.bags b where b.order_id = o.id and b.custody in ('picked_up', 'at_washhq', 'counted', 'washing', 'ready'))), '[]'));
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['private.switch_on(text, uuid)', 'private.on_the_bench()', 'private.plant_flag_answered()', 'private.add_on_for(uuid)', 'private.order_ready()',
    'public.flag_order(uuid, text, text, text, uuid)', 'public.ready_returns(date)', 'public.set_offer_push(boolean)', 'public.my_add_on()', 'public.plant_board()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['flag_order(uuid, text, text, text, uuid)', 'ready_returns(date)', 'set_offer_push(boolean)', 'my_add_on()', 'plant_board()'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  grant execute on function public.ready_returns(date) to service_role;
end;
$$;
