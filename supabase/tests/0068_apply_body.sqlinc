-- 0067 must be applied first.
--
-- A store can add a photo to a product from its phone. Photos are public, because
-- shoppers see them, so each one goes in a folder named for its store and only the
-- people who run that store can add to it. The app takes the location and camera
-- details out before it sends one.

insert into storage.buckets (id, name, public) values ('product-photos', 'product-photos', true)
on conflict (id) do nothing;
-- Photos only, 5 MB each. Older copies of the storage schema don't have these columns.
do $$
begin
  if (select count(*) from information_schema.columns where table_schema = 'storage' and table_name = 'buckets'
      and column_name in ('file_size_limit', 'allowed_mime_types')) = 2 then
    execute $q$update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png'] where id = 'product-photos'$q$;
  end if;
end $$;

/* The folder is the store's id. Anything else in its place is nobody's folder. */
create or replace function public.can_add_product_photo(p_path text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.stores s where s.id::text = split_part(p_path, '/', 1) and public.runs_store(s.id))
    and p_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png)$';
$$;
revoke all on function public.can_add_product_photo(text) from public, anon;
grant execute on function public.can_add_product_photo(text) to authenticated, service_role;

-- Adding only. Nobody can list the bucket, and a photo is never written over.
drop policy if exists "a store adds its product photos" on storage.objects;
create policy "a store adds its product photos" on storage.objects
  for insert to authenticated with check (bucket_id = 'product-photos' and public.can_add_product_photo(name));

/* The same as 0053, except for the photo. */
create or replace function public.save_products(p_store uuid, p_source text, p_rows jsonb)
returns table (added integer, updated integer)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.runs_store(p_store) and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'Send 1 to 500 products at a time' using errcode = '22023', hint = 'size';
  end if;
  if (select count(*) <> count(distinct r ->> 'external_id') from jsonb_array_elements(p_rows) r) then
    raise exception 'Two products have the same id' using errcode = '22023', hint = 'duplicate';
  end if;
  -- Two uploads for one store take turns.
  perform pg_advisory_xact_lock(hashtextextended('save_products:' || p_store::text, 0));
  if (select count(*) from public.products x where x.store_id = p_store) + jsonb_array_length(p_rows) > 20000 then
    raise exception 'Call us about a catalog this large' using errcode = 'P0001', hint = 'limit';
  end if;
  return query
  with saved as (
    insert into public.products as x (store_id, source, external_id, name, description, price_cents, image_url, stock)
    select p_store, p_source, btrim(r.external_id), btrim(r.name), nullif(left(btrim(r.description), 1000), ''), r.price_cents,
      -- A file with no photo keeps the one the store added here. An empty one ('') takes it off.
      case when p_source = 'csv' and r.image_url is null
        then (select o.image_url from public.products o where o.store_id = p_store and o.source = p_source and o.external_id = btrim(r.external_id))
        else nullif(btrim(r.image_url), '') end,
      r.stock
    from jsonb_to_recordset(p_rows) as r(external_id text, name text, description text, price_cents integer, image_url text, stock integer)
    on conflict (store_id, source, external_id) do update set
      name = excluded.name, description = excluded.description, price_cents = excluded.price_cents, image_url = excluded.image_url, stock = excluded.stock, synced_at = now()
    returning (x.xmax = 0) as is_new
  )
  select count(*) filter (where is_new)::integer, count(*) filter (where not is_new)::integer from saved;
end;
$$;
