-- Bringing a retailer on, end to end: the rest of the Orange County chains (off), a file that can be
-- checked before it's saved, photos copied into our own storage, what we won't sell, and a checklist
-- for each branch. Builds on 0120. Nothing here turns anything on.

-- ── The chains ─────────────────────────────────────────────
-- Only a launch chain can go on sale. The rest are here so their branches can be loaded and checked first.
alter table public.chains add column if not exists launch boolean not null default false;
update public.chains set launch = true where id in ('target', 'cvs', 'sephora', 'best_buy', 'home_depot', 'dicks');
insert into public.chains (id, name, category, sort) values
  ('walmart', 'Walmart', 'Everyday', 20), ('costco', 'Costco', 'Everyday', 21), ('kohls', 'Kohl''s', 'Clothing', 22), ('nordstrom', 'Nordstrom', 'Clothing', 23),
  ('nordstrom_rack', 'Nordstrom Rack', 'Clothing', 24), ('macys', 'Macy''s', 'Clothing', 25), ('ulta', 'Ulta Beauty', 'Beauty', 26), ('lowes', 'Lowe''s', 'Home', 27),
  ('harbor_freight', 'Harbor Freight', 'Home', 28), ('apple', 'Apple Store', 'Tech', 29), ('rei', 'REI', 'Sports', 30), ('bass_pro', 'Bass Pro Shops', 'Sports', 31),
  ('big_five', 'Big 5 Sporting Goods', 'Sports', 32), ('walgreens', 'Walgreens', 'Health', 33)
on conflict (id) do nothing;

create or replace function private.chain_shown(p_chain text)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.chains c where c.id = p_chain and c.status = 'live' and c.launch
    and exists (select 1 from public.stores s where s.chain_id = c.id and s.status = 'live')
    and exists (select 1 from public.chain_items i where i.chain_id = c.id and i.status = 'live'));
$$;
create or replace function public.set_chain(p_chain text, p_status text, p_logo_path text default null, p_logo_rights text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_status = 'live' then
    if not exists (select 1 from public.chains where id = p_chain and launch) then raise exception 'This one isn''t part of the launch. Add it to the launch first.' using errcode = '22023', hint = 'said'; end if;
    if not exists (select 1 from public.stores where chain_id = p_chain and status = 'live') then raise exception 'Confirm at least one branch first.' using errcode = '22023', hint = 'said'; end if;
    if not exists (select 1 from public.chain_items where chain_id = p_chain and status = 'live') then raise exception 'Put at least one item on sale first.' using errcode = '22023', hint = 'said'; end if;
  end if;
  update public.chains set status = p_status, logo_path = coalesce(p_logo_path, logo_path), logo_rights = coalesce(nullif(btrim(p_logo_rights), ''), logo_rights) where id = p_chain;
end;
$$;
create or replace function public.set_chain_launch(p_chain text, p_on boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  update public.chains set launch = p_on, status = case when not p_on and status = 'live' then 'paused' else status end where id = p_chain;
  if not found then raise exception 'No such retailer.' using errcode = '22023', hint = 'said'; end if;
end;
$$;

-- ── What we won't sell ─────────────────────────────────────
/* Null when it's fine, or why not, ready to show. By name and by the file's own category, and careful: something
   harmless that's refused can be looked at by a person, and something that isn't can't be taken back. */
create or replace function private.blocked_item(p_name text, p_detail text, p_category text, p_weight_lb numeric)
returns text language plpgsql immutable set search_path = public
as $$
declare
  n text := lower(concat_ws(' ', p_name, p_detail));
  c text := lower(coalesce(p_category, ''));
begin
  if n ~ '\m(rx only|prescription only|requires a prescription)\M' or c ~ '\mprescription' then return 'It needs a prescription.'; end if;
  if n ~ '(pseudoephedrine|\mephedrine|\msudafed\M(?! ?pe)|claritin-?d|allegra-?d|zyrtec-?d|aleve-?d|advil cold (&|and) sinus)' then return 'It''s kept behind the counter, with an ID check.'; end if;
  if n ~ '(dextromethorphan|\mdxm\M|\mdm\M|robitussin|delsym|nyquil|dayquil|coricidin|theraflu|triaminic)' then return 'It''s a cough medicine California won''t sell to anyone under 18.'; end if;
  if n ~ '(nicotine|nicorette|nicoderm|tobacco|cigar|\mvap(e|es|ing|or pen)\M|\mzyn\M|e-?cig|hookah|rolling papers)' or c ~ '(tobacco|vap(e|ing)|smoking)' then return 'It''s tobacco or nicotine.'; end if;
  if n ~ '(\mcbd\M|cannabis|\mthc\M|kratom|\mdelta-?8)' then return 'It''s cannabis, CBD, or kratom.'; end if;
  if c ~ '(alcohol|beer|\mwines?\M|spirits|liquor)' and c !~ '(glass|barware|rack|cooler|rubbing)'
    or n ~ '(vodka|tequila|mezcal|bourbon|whiske?y|champagne|prosecco|hard seltzer|\mabv\M|pinot|cabernet|chardonnay|sauvignon|merlot|\mros[eé] wine)' and n !~ '(glass|mug|stein|decanter|stone|stopper|opener|flute|barrel plank|candle|scented|flavou?red (chips|sauce)|bbq|sauce)'
    or n ~ '\m(beer|wine)\M' and n !~ '(root beer|ginger beer|glass|mug|stein|opener|koozie|rack|stopper|aerator|cooler|fridge|bag|tote|carrier|charm|holder|tumbler|vinegar|wine (red|colou?r)|pong)' then return 'It''s alcohol.'; end if;
  if n ~ '(ammunition|\mammo\M|firearm|\mpistol|\mrifle|shotgun|handgun|\mbb gun|airsoft|pellet gun|crossbow|pepper spray|bear spray|stun gun|\mtaser|switchblade|firework|sparkler)' or c ~ '(ammunition|firearm|\mguns?\M)' then return 'It''s a weapon, or sold like one.'; end if;
  if n ~ '(spray paint|etching cream|butane|propane|gasoline|kerosene|lighter fluid|charcoal starter|muriatic|pool chlorine|car battery)' then return 'It''s age-checked or not safe to drive around with.'; end if;
  if c ~ '\m(grocery|groceries|produce|dairy|frozen|deli|bakery|meat|seafood|snacks?|candy|beverages?|food)\M' and c !~ '(pet|dog|cat|food (storage|prep|processor|scale)|bakeware|snack (container|cup|bag))' then return 'It''s grocery, and we don''t carry that yet.'; end if;
  if p_weight_lb > 40 then return 'It''s over 40 pounds.'; end if;
  if n ~ '\m(sofa|couch|sectional|mattress|refrigerator|dishwasher|washing machine|clothes dryer|treadmill|elliptical|kayak|paddle ?board|dresser|bookcase|armoire|bed frame|dining table|patio set|gazebo|canopy bed|plywood|drywall|lumber|water heater|gas grill|snow blower|riding mower|lawn mower|basketball hoop|trampoline|swing set)\M' and n !~ '(cover|pad\M|protector|topper|cleaner|magnet|part\M|filter|handle|leash|paddle\M|bag\M|sheet|toy|dollhouse|knob|pull\M)'
    or n ~ '\m(4[3-9]|[5-9][0-9]|1[01][0-9])( ?"|-? ?inch| ?in\.?)[^a-z]*(class|tv|smart|4k|oled|qled|monitor)' then return 'It''s too big for a car.'; end if;
  return null;
end;
$$;
/* What in a file wouldn't be taken, before anything is saved. p_rows is what save_chain_items() takes, with the whole category path. */
create or replace function public.review_chain_items(p_chain text, p_rows jsonb)
returns table (i integer, reason text) language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Send 500 items or fewer at a time' using errcode = '22023', hint = 'said'; end if;
  return query select (r.n - 1)::integer, private.blocked_item(r.v ->> 'name', r.v ->> 'detail', coalesce(r.v ->> 'path', r.v ->> 'category'), nullif(r.v ->> 'weight_lb', '')::numeric)
    from jsonb_array_elements(p_rows) with ordinality r(v, n)
    where private.blocked_item(r.v ->> 'name', r.v ->> 'detail', coalesce(r.v ->> 'path', r.v ->> 'category'), nullif(r.v ->> 'weight_lb', '')::numeric) is not null order by 1;
end;
$$;

-- ── The items ──────────────────────────────────────────────
-- Where a photo came from, and what was wrong with it. The photo itself is copied to our storage before anyone sees it.
alter table public.chain_items add column if not exists image_source text check (image_source ~ '^https://[^[:space:]]+$' and length(image_source) <= 1000);
alter table public.chain_items add column if not exists image_problem text check (length(image_problem) <= 200);
-- The link the photo that's up came from. A photo someone took counts for the link it replaced, so a feed doesn't undo it.
alter table public.chain_items add column if not exists image_from text;
alter table public.chain_items add column if not exists image_waiting boolean generated always as (image_source is not null and image_problem is null and image_source is distinct from image_from) stored;
create or replace function private.photo_from() returns trigger language plpgsql set search_path = public
as $$ begin new.image_from := new.image_source; new.image_problem := null; return new; end; $$;
drop trigger if exists chain_items_photo_from on public.chain_items;
create trigger chain_items_photo_from before update of image_path on public.chain_items for each row when (new.image_path is not null and new.image_path is distinct from old.image_path) execute function private.photo_from();
create or replace function public.save_chain_items(p_chain text, p_rows jsonb)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
  v_bad text;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Send 1 to 500 items at a time' using errcode = '22023', hint = 'said'; end if;
  select (p_rows -> r.i ->> 'name') || ': ' || r.reason into v_bad from public.review_chain_items(p_chain, p_rows) r limit 1;
  if v_bad is not null then raise exception '%', v_bad using errcode = '22023', hint = 'said'; end if;
  insert into public.chain_items as x (chain_id, sku, name, detail, category, price_cents, product_url, max_qty, otc, image_source)
  select p_chain, btrim(r.sku), btrim(r.name), nullif(btrim(r.detail), ''), coalesce(nullif(btrim(r.category), ''), 'Popular'), r.price_cents, btrim(r.product_url), coalesce(r.max_qty, 4), p_chain in ('cvs', 'walgreens'), nullif(btrim(r.image_url), '')
  from jsonb_to_recordset(p_rows) r(sku text, name text, detail text, category text, price_cents integer, product_url text, max_qty integer, image_url text)
  on conflict (chain_id, sku) do update set name = excluded.name, detail = excluded.detail, category = excluded.category, price_cents = excluded.price_cents, product_url = excluded.product_url, max_qty = excluded.max_qty, price_checked_on = current_date, updated_at = now(),
    -- A new link, or one that didn't work, is looked at again. The photo already up stays until then.
    image_source = coalesce(excluded.image_source, x.image_source), image_problem = case when excluded.image_source is null then x.image_problem end;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
/* What copying a photo came to: a file in our storage, or why there isn't one. */
create or replace function public.set_item_image(p_item uuid, p_path text, p_problem text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if (p_path is null) = (p_problem is null) then raise exception 'Give a photo or a problem' using errcode = '22023'; end if;
  update public.chain_items set image_path = coalesce(p_path, image_path), image_problem = p_problem, image_rights = case when p_path is not null then coalesce(image_rights, 'From the retailer''s product feed') else image_rights end, updated_at = now() where id = p_item;
end;
$$;
/* Everything in the list that has a photo and isn't up yet. */
create or replace function public.publish_chain_items(p_chain text, p_items uuid[])
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  update public.chain_items set status = 'live', updated_at = now() where chain_id = p_chain and id = any(p_items) and image_path is not null and status <> 'live';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ── The branches ───────────────────────────────────────────
-- Where the driver goes inside, and which parts a person has checked, each with the day: {"place": "2026-12-27", ...}
alter table public.stores add column if not exists pickup_notes text check (length(pickup_notes) <= 300);
alter table public.stores add column if not exists checked jsonb not null default '{}';

drop function if exists public.save_branch(text, text, text, text, double precision, double precision, jsonb, text, text);
/* Adds a branch, or changes one. What changed has to be checked again, and only that. Loading the same file twice changes nothing. */
create or replace function public.save_branch(p_chain text, p_line1 text, p_city text, p_zip text, p_lat double precision, p_lng double precision, p_hours jsonb, p_phone text default null, p_source text default null, p_pickup text default null)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_kind text := case when p_chain in ('sephora', 'ulta') then 'beauty' when p_chain in ('home_depot', 'lowes', 'harbor_freight') then 'home' when p_chain in ('dicks', 'rei', 'bass_pro', 'big_five') then 'sports' when p_chain in ('kohls', 'nordstrom', 'nordstrom_rack', 'macys') then 'clothing' else 'other' end;
  v_phone text := nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10), '');
  v_pickup text := nullif(btrim(p_pickup), '');
  v_place boolean; v_hours boolean; v_notes boolean;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_hours) is distinct from 'array' then raise exception 'Send its hours as a list' using errcode = '22023', hint = 'said'; end if;
  select id into v_id from public.stores where chain_id = p_chain and lower(line1) = lower(btrim(p_line1)) and zip = p_zip;
  if v_id is null then
    insert into public.stores (chain_id, name, category, phone, line1, city, zip, lat, lng, status, source_url, pickup_notes)
    select c.id, c.name || ' ' || btrim(p_city), v_kind, v_phone, btrim(p_line1), btrim(p_city), p_zip, p_lat, p_lng, 'draft', p_source, v_pickup from public.chains c where c.id = p_chain returning id into v_id;
    if v_id is null then raise exception 'No such retailer.' using errcode = '22023', hint = 'said'; end if;
  else
    select abs(s.lat - p_lat) > 0.0005 or abs(s.lng - p_lng) > 0.0005,
      -- A file with no hours doesn't wipe the ones we have.
      jsonb_array_length(p_hours) > 0 and (select jsonb_agg(jsonb_build_array(h.weekday, h.opens, h.closes) order by h.weekday) from public.store_hours h where h.store_id = s.id)
        is distinct from (select jsonb_agg(jsonb_build_array(h.weekday, h.opens, h.closes) order by h.weekday) from jsonb_to_recordset(p_hours) h(weekday smallint, opens time, closes time)),
      v_pickup is not null and v_pickup is distinct from s.pickup_notes
    into v_place, v_hours, v_notes from public.stores s where s.id = v_id;
    update public.stores set lat = p_lat, lng = p_lng, phone = coalesce(v_phone, phone), source_url = coalesce(p_source, source_url), pickup_notes = coalesce(v_pickup, pickup_notes),
      checked = checked - case when v_place then 'place' else '' end - case when v_hours then 'hours' else '' end - case when v_notes then 'pickup' else '' end,
      status = case when status = 'live' and (v_place or v_hours or v_notes) then 'draft' else status end,
      confirmed_at = case when v_place or v_hours or v_notes then null else confirmed_at end, confirmed_by = case when v_place or v_hours or v_notes then null else confirmed_by end, updated_at = now() where id = v_id;
    if not v_hours then return v_id; end if;
    delete from public.store_hours where store_id = v_id;
  end if;
  insert into public.store_hours (store_id, weekday, opens, closes) select v_id, h.weekday, h.opens, h.closes from jsonb_to_recordset(p_hours) h(weekday smallint, opens time, closes time);
  return v_id;
end;
$$;

/* One line of the checklist: 'place', 'hours', or 'pickup'. Unticking one takes the branch away from drivers. */
create or replace function public.check_branch(p_store uuid, p_what text, p_on boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_what not in ('place', 'hours', 'pickup') then raise exception 'Unknown check' using errcode = '22023'; end if;
  if p_on and p_what = 'hours' and not exists (select 1 from public.store_hours h where h.store_id = p_store) then raise exception 'Add its hours first.' using errcode = '22023', hint = 'said'; end if;
  if p_on and p_what = 'pickup' and not exists (select 1 from public.stores s join public.chains c on c.id = s.chain_id where s.id = p_store and coalesce(s.pickup_notes, c.pickup_help) is not null) then raise exception 'Say where the driver picks up first.' using errcode = '22023', hint = 'said'; end if;
  update public.stores set checked = case when p_on then checked || jsonb_build_object(p_what, (now() at time zone 'America/Los_Angeles')::date) else checked - p_what end,
    status = case when not p_on and status = 'live' then 'paused' else status end, updated_at = now() where id = p_store and chain_id is not null;
  if not found then raise exception 'No such branch.' using errcode = '22023', hint = 'said'; end if;
end;
$$;
/* What someone read on the store's own page, typed in while they're on the checklist. It counts as checked. */
create or replace function public.edit_branch(p_store uuid, p_hours jsonb default null, p_pickup text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if not exists (select 1 from public.stores where id = p_store and chain_id is not null) then raise exception 'No such branch.' using errcode = '22023', hint = 'said'; end if;
  if p_hours is not null then
    if jsonb_typeof(p_hours) <> 'array' or jsonb_array_length(p_hours) = 0 then raise exception 'Add its hours.' using errcode = '22023', hint = 'said'; end if;
    delete from public.store_hours where store_id = p_store;
    insert into public.store_hours (store_id, weekday, opens, closes) select p_store, h.weekday, h.opens, h.closes from jsonb_to_recordset(p_hours) h(weekday smallint, opens time, closes time);
    perform public.check_branch(p_store, 'hours', true);
  end if;
  if nullif(btrim(p_pickup), '') is not null then
    update public.stores set pickup_notes = btrim(p_pickup) where id = p_store;
    perform public.check_branch(p_store, 'pickup', true);
  end if;
end;
$$;
create or replace function public.confirm_branch(p_store uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_on and not exists (select 1 from public.stores s where s.id = p_store and s.checked ?& array['place', 'hours', 'pickup']) then raise exception 'Check its address, hours, and pickup spot first.' using errcode = '22023', hint = 'said'; end if;
  update public.stores set confirmed_at = case when p_on then now() else confirmed_at end, confirmed_by = case when p_on then auth.uid() else confirmed_by end, status = case when p_on then 'live' else 'paused' end, updated_at = now() where id = p_store and chain_id is not null;
  if not found then raise exception 'No such branch.' using errcode = '22023', hint = 'said'; end if;
end;
$$;
-- The driver reads the branch's own pickup note, or the retailer's when it has none.
do $$
declare
  v_src text := pg_get_functiondef('private.make_same_day_stops(uuid)'::regprocedure);
begin
  if position('coalesce(s.pickup_notes, c.pickup_help)' in v_src) > 0 then return; end if;
  if position('t.pickup_name, c.pickup_help)' in v_src) = 0 then raise exception 'make_same_day_stops() is not the version this migration knows'; end if;
  execute replace(v_src, 't.pickup_name, c.pickup_help)', 't.pickup_name, coalesce(s.pickup_notes, c.pickup_help))');
end;
$$;

do $$
declare
  f text;
begin
  revoke all on function private.blocked_item(text, text, text, numeric) from public, anon, authenticated;
  revoke all on function private.photo_from() from public, anon, authenticated;
  foreach f in array array['set_chain_launch(text, boolean)', 'review_chain_items(text, jsonb)', 'set_item_image(uuid, text, text)', 'publish_chain_items(text, uuid[])',
    'save_branch(text, text, text, text, double precision, double precision, jsonb, text, text, text)', 'check_branch(uuid, text, boolean)', 'edit_branch(uuid, jsonb, text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
