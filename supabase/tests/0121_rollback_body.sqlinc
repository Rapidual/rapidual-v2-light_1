-- Undoes 0121. Deletes the chains that aren't in the launch, with their branches and items, and forgets the checklists. Refuses if one of those was ever ordered from.
do $$
begin
  if exists (select 1 from public.shop_order_stores t join public.stores s on s.id = t.store_id where s.chain_id in ('walmart', 'costco', 'kohls', 'nordstrom', 'nordstrom_rack', 'macys', 'ulta', 'lowes', 'harbor_freight', 'apple', 'rei', 'bass_pro', 'big_five', 'walgreens')) then
    raise exception 'Someone ordered from one of these retailers. Keep this migration.';
  end if;
  execute replace(pg_get_functiondef('private.make_same_day_stops(uuid)'::regprocedure), 'coalesce(s.pickup_notes, c.pickup_help)', 'c.pickup_help');
end;
$$;
drop function if exists public.edit_branch(uuid, jsonb, text), public.check_branch(uuid, text, boolean), public.save_branch(text, text, text, text, double precision, double precision, jsonb, text, text, text),
  public.publish_chain_items(text, uuid[]), public.set_item_image(uuid, text, text), public.set_chain_launch(text, boolean);
create or replace function private.chain_shown(p_chain text)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.chains c where c.id = p_chain and c.status = 'live'
    and exists (select 1 from public.stores s where s.chain_id = c.id and s.status = 'live')
    and exists (select 1 from public.chain_items i where i.chain_id = c.id and i.status = 'live'));
$$;
create or replace function public.set_chain(p_chain text, p_status text, p_logo_path text default null, p_logo_rights text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_status = 'live' then
    if not exists (select 1 from public.stores where chain_id = p_chain and status = 'live') then raise exception 'Confirm at least one branch first.' using errcode = '22023', hint = 'said'; end if;
    if not exists (select 1 from public.chain_items where chain_id = p_chain and status = 'live') then raise exception 'Put at least one item on sale first.' using errcode = '22023', hint = 'said'; end if;
  end if;
  update public.chains set status = p_status, logo_path = coalesce(p_logo_path, logo_path), logo_rights = coalesce(nullif(btrim(p_logo_rights), ''), logo_rights) where id = p_chain;
end;
$$;
create or replace function public.save_chain_items(p_chain text, p_rows jsonb)
returns integer language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Send 1 to 500 items at a time' using errcode = '22023', hint = 'said'; end if;
  if p_chain = 'cvs' and exists (select 1 from jsonb_to_recordset(p_rows) r(name text) where r.name ~* '(pseudoephedrine|dextromethorphan|sudafed|robitussin|nyquil|dayquil|mucinex dm|nicotine|nicorette)') then
    raise exception 'That file has a medicine with an age or ID check. Take it out.' using errcode = '22023', hint = 'said';
  end if;
  insert into public.chain_items as x (chain_id, sku, name, detail, category, price_cents, product_url, max_qty, otc)
  select p_chain, btrim(r.sku), btrim(r.name), nullif(btrim(r.detail), ''), coalesce(nullif(btrim(r.category), ''), 'Popular'), r.price_cents, btrim(r.product_url), coalesce(r.max_qty, 4), p_chain = 'cvs'
  from jsonb_to_recordset(p_rows) r(sku text, name text, detail text, category text, price_cents integer, product_url text, max_qty integer)
  on conflict (chain_id, sku) do update set name = excluded.name, detail = excluded.detail, category = excluded.category, price_cents = excluded.price_cents, product_url = excluded.product_url, max_qty = excluded.max_qty, price_checked_on = current_date, updated_at = now();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
create or replace function public.save_branch(p_chain text, p_line1 text, p_city text, p_zip text, p_lat double precision, p_lng double precision, p_hours jsonb, p_phone text default null, p_source text default null)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_kind text := case p_chain when 'sephora' then 'beauty' when 'home_depot' then 'home' when 'dicks' then 'sports' else 'other' end;
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if jsonb_typeof(p_hours) is distinct from 'array' or jsonb_array_length(p_hours) = 0 then raise exception 'Add its hours.' using errcode = '22023', hint = 'said'; end if;
  select id into v_id from public.stores where chain_id = p_chain and lower(line1) = lower(btrim(p_line1)) and zip = p_zip;
  if v_id is null then
    insert into public.stores (chain_id, name, category, phone, line1, city, zip, lat, lng, status, source_url)
    select c.id, c.name || ' ' || btrim(p_city), v_kind, nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10), ''), btrim(p_line1), btrim(p_city), p_zip, p_lat, p_lng, 'draft', p_source from public.chains c where c.id = p_chain returning id into v_id;
    if v_id is null then raise exception 'No such retailer.' using errcode = '22023', hint = 'said'; end if;
  else
    update public.stores set status = case when status = 'live' then 'draft' else status end, confirmed_at = null, confirmed_by = null, lat = p_lat, lng = p_lng, phone = nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10), ''), source_url = coalesce(p_source, source_url), updated_at = now() where id = v_id;
    delete from public.store_hours where store_id = v_id;
  end if;
  insert into public.store_hours (store_id, weekday, opens, closes) select v_id, h.weekday, h.opens, h.closes from jsonb_to_recordset(p_hours) h(weekday smallint, opens time, closes time);
  return v_id;
end;
$$;
create or replace function public.confirm_branch(p_store uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  update public.stores set confirmed_at = case when p_on then now() else confirmed_at end, confirmed_by = case when p_on then auth.uid() else confirmed_by end, status = case when p_on then 'live' else 'paused' end, updated_at = now() where id = p_store and chain_id is not null;
  if not found then raise exception 'No such branch.' using errcode = '22023', hint = 'said'; end if;
end;
$$;
revoke all on function public.save_branch(text, text, text, text, double precision, double precision, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.save_branch(text, text, text, text, double precision, double precision, jsonb, text, text) to authenticated;
drop function if exists public.review_chain_items(text, jsonb), private.blocked_item(text, text, text, numeric);
delete from public.stores where chain_id in ('walmart', 'costco', 'kohls', 'nordstrom', 'nordstrom_rack', 'macys', 'ulta', 'lowes', 'harbor_freight', 'apple', 'rei', 'bass_pro', 'big_five', 'walgreens');
delete from public.chains where id in ('walmart', 'costco', 'kohls', 'nordstrom', 'nordstrom_rack', 'macys', 'ulta', 'lowes', 'harbor_freight', 'apple', 'rei', 'bass_pro', 'big_five', 'walgreens');
alter table public.stores drop column if exists checked, drop column if exists pickup_notes;
drop trigger if exists chain_items_photo_from on public.chain_items;
drop function if exists private.photo_from();
alter table public.chain_items drop column if exists image_waiting, drop column if exists image_from, drop column if exists image_problem, drop column if exists image_source;
alter table public.chains drop column if exists launch;
