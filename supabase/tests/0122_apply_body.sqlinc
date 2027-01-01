-- 0122: what we remember for people who come back. How to get in at each address and how they like their
-- laundry, items they saved, a one-tap rating for store orders, and a problem report for one.
-- Adds only. Off until app_settings 'saved_details' says on, or names them as a tester.

insert into public.app_settings (key, value) values ('saved_details', '{"enabled": false, "testers": []}'::jsonb) on conflict (key) do nothing;
create or replace function private.saved_details_on(p_user uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((s.value -> 'enabled')::boolean, false) or coalesce(s.value -> 'testers' ? p_user::text, false) from public.app_settings s where s.key = 'saved_details' $$;
create or replace function public.saved_details()
returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(private.saved_details_on(auth.uid()), false) $$;

-- ── Each address's own details ─────────────────────────────
-- Apart from the address itself, because a driver can read that. A driver only ever sees these on their stop.
create table if not exists public.delivery_profiles (
  address_id uuid primary key references public.addresses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  entry text check (entry in ('gate', 'guard', 'valet', 'doorman', 'concierge')),
  gate_code text check (length(gate_code) <= 40),
  handoff text not null default 'door' check (handoff in ('door', 'doorman', 'hand')),
  spot text check (length(spot) <= 80),
  note text check (length(note) <= 300),
  detergent text not null default 'standard' check (detergent in ('standard', 'scent_free', 'hypoallergenic')),
  water text not null default 'warm' check (water in ('cold', 'warm', 'hot')),
  hang_dry boolean not null default false,
  delicates boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists delivery_profiles_user on public.delivery_profiles (user_id);
alter table public.delivery_profiles enable row level security;
revoke all on table public.delivery_profiles from public, anon, authenticated;
grant select on table public.delivery_profiles to authenticated;
grant all on table public.delivery_profiles to service_role;
drop policy if exists "own details" on public.delivery_profiles;
create policy "own details" on public.delivery_profiles for select to authenticated using (user_id = auth.uid());

/* What the driver reads at the door, a line each. Null when there's nothing to say. */
create or replace function private.door_words(p_address uuid)
returns text language sql stable security definer set search_path = public
as $$
  select nullif(concat_ws(E'\n',
    case d.entry when 'gate' then 'Gated entrance' when 'guard' then 'Guard at the gate. Say you''re with Rapidual' when 'valet' then 'Valet in front' when 'doorman' then 'Doorman at the entrance' when 'concierge' then 'Concierge desk' end,
    'Gate code ' || d.gate_code,
    case d.handoff when 'doorman' then 'Leave with the doorman or front desk' when 'hand' then 'Hand it to them' end,
    'Spot: ' || d.spot, d.note), '')
  from public.delivery_profiles d where d.address_id = p_address and private.saved_details_on(d.user_id)
$$;
create or replace function private.care_choices(p_address uuid)
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('detergent', d.detergent, 'waterTemp', d.water, 'fold', case when d.hang_dry then 'hang_dry' else 'standard' end, 'starchShirts', false, 'separateDelicates', d.delicates)
  from public.delivery_profiles d where d.address_id = p_address and private.saved_details_on(d.user_id)
$$;

/* Saves one address's details, and tells any driver still on the way there. */
create or replace function public.save_delivery_profile(p_address uuid, p_details jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_was text;
  v_now text;
  t text;
begin
  if not public.saved_details() then raise exception 'That isn''t open yet.' using errcode = '42501', hint = 'said'; end if;
  perform 1 from public.addresses a where a.id = p_address and a.user_id = auth.uid() and not public.address_removed(a.id);
  if not found then raise exception 'That address isn''t on your account.' using errcode = '42501', hint = 'said'; end if;
  if jsonb_typeof(p_details) is distinct from 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  foreach t in array array['gate_code:40:gate code', 'spot:80:spot', 'note:300:note'] loop
    if length(btrim(p_details ->> split_part(t, ':', 1))) > split_part(t, ':', 2)::integer then
      raise exception 'Keep the % under % letters.', split_part(t, ':', 3), split_part(t, ':', 2)::integer + 1 using errcode = '22023', hint = 'said';
    end if;
  end loop;
  v_was := private.door_words(p_address);
  insert into public.delivery_profiles as d (address_id, user_id, entry, gate_code, handoff, spot, note, detergent, water, hang_dry, delicates)
  values (p_address, auth.uid(), nullif(p_details ->> 'entry', ''), nullif(btrim(p_details ->> 'gate_code'), ''), coalesce(p_details ->> 'handoff', 'door'), nullif(btrim(regexp_replace(p_details ->> 'spot', '\s+', ' ', 'g')), ''), nullif(btrim(p_details ->> 'note'), ''),
    coalesce(p_details ->> 'detergent', 'standard'), coalesce(p_details ->> 'water', 'warm'), coalesce((p_details ->> 'hang_dry')::boolean, false), coalesce((p_details ->> 'delicates')::boolean, false))
  on conflict (address_id) do update set entry = excluded.entry, gate_code = excluded.gate_code, handoff = excluded.handoff, spot = excluded.spot, note = excluded.note,
    detergent = excluded.detergent, water = excluded.water, hang_dry = excluded.hang_dry, delicates = excluded.delicates, updated_at = now();
  v_now := private.door_words(p_address);
  if v_now is distinct from v_was then
    update public.stops s set notes = nullif(btrim(case when v_was is null then concat_ws(E'\n', s.notes, v_now) else replace(coalesce(s.notes, ''), v_was, coalesce(v_now, '')) end, E'\n '), '')
    where s.address_id = p_address and s.kind in ('laundry_pickup', 'laundry_return') and s.status in ('pending', 'enroute');
  end if;
  -- A pickup already booked gets them too, until a driver is on the way for it.
  update public.orders o set preferences = coalesce(o.preferences, '{}') || private.care_choices(p_address) where o.address_id = p_address and o.user_id = auth.uid() and o.stage = 'scheduled';
end;
$$;

-- New stops and new orders start with what's saved, however they were booked.
create or replace function private.stop_door_words()
returns trigger language plpgsql security definer set search_path = public
as $$ begin new.notes := nullif(concat_ws(E'\n', new.notes, private.door_words(new.address_id)), ''); return new; end; $$;
drop trigger if exists stops_door_words on public.stops;
create trigger stops_door_words before insert on public.stops for each row when (new.address_id is not null and new.kind in ('laundry_pickup', 'laundry_return') and new.status in ('pending', 'enroute')) execute function private.stop_door_words();
create or replace function private.order_care_choices()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_care jsonb := private.care_choices(new.address_id);
begin
  -- The app sends the plain ones when nobody chose. A choice made for this order stands.
  if v_care is not null and (coalesce(new.preferences, '{}') - 'notes') <@ '{"detergent": "standard", "fold": "standard", "waterTemp": "warm", "starchShirts": false, "separateDelicates": false}' then
    new.preferences := coalesce(new.preferences, '{}') || v_care;
  end if;
  return new;
end;
$$;
drop trigger if exists orders_care_choices on public.orders;
create trigger orders_care_choices before insert on public.orders for each row when (new.address_id is not null) execute function private.order_care_choices();

-- A gate code is for getting in once. When the stop is done it's gone from the stop and the order, and only their own saved details keep it.
create or replace function private.stop_forget_code()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  new.notes := nullif(btrim(regexp_replace(new.notes, '(^|\n)Gate code [^\n]*', '', 'g'), E'\n '), '');
  if new.shop_order_id is not null then update public.shop_orders set gate_code = null where id = new.shop_order_id and gate_code is not null; end if;
  return new;
end;
$$;
drop trigger if exists stops_forget_code on public.stops;
create trigger stops_forget_code before update of status on public.stops for each row when (new.status = 'completed' and old.status is distinct from 'completed' and new.kind in ('laundry_pickup', 'laundry_return', 'retail_dropoff') and new.notes ~ '(^|\n)Gate code ') execute function private.stop_forget_code();
create or replace function private.removed_address_forgets()
returns trigger language plpgsql security definer set search_path = public
as $$ begin delete from public.delivery_profiles where address_id = new.address_id; return null; end; $$;
drop trigger if exists removed_addresses_forget on private.removed_addresses;
create trigger removed_addresses_forget after insert on private.removed_addresses for each row execute function private.removed_address_forgets();

-- ── Items they saved ───────────────────────────────────────
create table if not exists public.saved_items (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id uuid not null references public.chain_items (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
create index if not exists saved_items_item on public.saved_items (item_id);
alter table public.saved_items enable row level security;
revoke all on table public.saved_items from public, anon, authenticated;
grant select on table public.saved_items to authenticated;
grant all on table public.saved_items to service_role;
drop policy if exists "own saved items" on public.saved_items;
create policy "own saved items" on public.saved_items for select to authenticated using (user_id = auth.uid());
create or replace function public.save_item(p_item uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.saved_details() then raise exception 'That isn''t open yet.' using errcode = '42501', hint = 'said'; end if;
  if not coalesce(p_on, false) then delete from public.saved_items where user_id = auth.uid() and item_id = p_item; return; end if;
  if not exists (select 1 from public.chain_items i where i.id = p_item and i.status = 'live' and public.can_see_chain(i.chain_id)) then raise exception 'That isn''t for sale anymore.' using errcode = 'P0001', hint = 'said'; end if;
  if (select count(*) from public.saved_items where user_id = auth.uid()) >= 200 then raise exception 'That''s a lot of favorites. Take one off first.' using errcode = 'P0001', hint = 'said'; end if;
  insert into public.saved_items (user_id, item_id) values (auth.uid(), p_item) on conflict do nothing;
end;
$$;

-- ── How it went ────────────────────────────────────────────
alter table public.shop_orders add column if not exists rating integer check (rating between 1 and 5);
alter table public.shop_orders add column if not exists rating_note text check (length(rating_note) <= 300);
alter table public.shop_orders add column if not exists rated_at timestamptz;
alter table public.ops_alerts drop constraint if exists ops_alerts_kind_check;
alter table public.ops_alerts add constraint ops_alerts_kind_check check (kind in ('late_stop', 'stuck_driver', 'failed_payment', 'refund_mismatch', 'low_rating'));
-- The regular scan closes what it no longer finds. It doesn't look for these, so a person closes them.
do $$
declare
  v_src text := pg_get_functiondef('public.refresh_ops_alerts(timestamptz)'::regprocedure);
begin
  if position('and kind <> ''low_rating''' in v_src) > 0 then return; end if;
  if position('and not (fingerprint = any (v_seen));' in v_src) = 0 then raise exception 'refresh_ops_alerts is not the version this migration knows'; end if;
  execute replace(v_src, 'and not (fingerprint = any (v_seen));', 'and kind <> ''low_rating'' and not (fingerprint = any (v_seen));');
end;
$$;
/* One or two stars. It goes on the Reports list, and every admin's phone hears once. */
create or replace function private.low_rating(p_order uuid, p_shop uuid, p_user uuid, p_stars integer, p_note text)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_code text := case when p_shop is null then upper(right(p_order::text, 4)) else private.shop_code(p_shop) end;
  v_words text := concat_ws(' ', p_stars || case p_stars when 1 then ' star' else ' stars' end, 'on', case when p_shop is null then 'laundry order #' else 'store order ' end || v_code || '.', nullif(btrim(p_note), ''));
begin
  perform private.ops_upsert_alert('low_rating:' || coalesce(p_order, p_shop), 'low_rating', 'other', v_words, p_order, null, p_shop, null, null, (select p.full_name from public.profiles p where p.id = p_user));
  perform private.tell(p.id, 'Someone had a bad delivery', v_words, '/reports', 'low-rating-' || coalesce(p_order, p_shop) || '-' || p.id) from public.profiles p where p.is_admin;
end;
$$;
create or replace function public.rate_shop_order(p_order uuid, p_stars integer, p_note text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'Pick 1 to 5 stars' using errcode = '22023'; end if;
  update public.shop_orders set rating = p_stars, rating_note = coalesce(nullif(left(btrim(p_note), 300), ''), rating_note), rated_at = now()
  where id = p_order and user_id = auth.uid() and kind = 'same_day' and delivery = 'delivered' and delivered_at > now() - interval '30 days';
  if not found then raise exception 'That order can''t be rated.' using errcode = 'P0001', hint = 'said'; end if;
  if p_stars <= 2 then perform private.low_rating(null, p_order, auth.uid(), p_stars, p_note); end if;
end;
$$;
create or replace function private.laundry_low_rating()
returns trigger language plpgsql security definer set search_path = public
as $$ begin perform private.low_rating(new.order_id, null, new.user_id, new.quality, new.comments); return null; end; $$;
drop trigger if exists ratings_low on public.ratings;
create trigger ratings_low after insert or update of quality, comments on public.ratings for each row when (new.quality <= 2) execute function private.laundry_low_rating();

-- ── A problem with a store order ───────────────────────────
alter table public.claims add column if not exists shop_order_id uuid references public.shop_orders (id) on delete set null;
create index if not exists claims_shop_order on public.claims (shop_order_id) where shop_order_id is not null;
/* Goes on the same Reports list, with the same email, as a laundry report. The items they tapped are named in the words, so nobody has to look them up. */
create or replace function public.report_shop_order(p_order uuid, p_issue text, p_details text default null, p_photo text default null, p_items uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  o public.shop_orders;
  v_id uuid;
  v_what text;
begin
  select * into o from public.shop_orders where id = p_order and user_id = auth.uid() and kind = 'same_day' and state = 'confirmed';
  if o.id is null then raise exception 'That order isn''t on your account.' using errcode = '42501', hint = 'said'; end if;
  if p_issue is null or p_issue not in ('missing', 'wrong_item', 'damage', 'late', 'other') then raise exception 'Say what went wrong' using errcode = '22023'; end if;
  select string_agg(i.name || ', ' || t.store_name, '; ' order by i.name) into v_what from public.shop_order_items i join public.shop_order_stores t on t.order_id = i.order_id and t.store_id = i.store_id where i.order_id = p_order and i.id = any (p_items);
  insert into public.claims (user_id, shop_order_id, issue, details, photo_path)
  values (auth.uid(), p_order, p_issue, concat_ws(E'\n', 'Store order ' || private.shop_code(p_order) || coalesce(': ' || v_what, ''), nullif(btrim(p_details), '')), p_photo) returning id into v_id;
  perform private.tell(p.id, 'A problem with a store order', private.shop_code(p_order) || coalesce(': ' || v_what, ''), '/reports', 'shop-report-' || v_id || '-' || p.id) from public.profiles p where p.is_admin;
  return v_id;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['saved_details_on(uuid)', 'door_words(uuid)', 'care_choices(uuid)', 'stop_door_words()', 'order_care_choices()', 'stop_forget_code()', 'removed_address_forgets()', 'low_rating(uuid, uuid, uuid, integer, text)', 'laundry_low_rating()'] loop
    execute format('revoke all on function private.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['saved_details()', 'save_delivery_profile(uuid, jsonb)', 'save_item(uuid, boolean)', 'rate_shop_order(uuid, integer, text)', 'report_shop_order(uuid, text, text, text, uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
