-- Rolls back 0068. Photos already added stay in the bucket, and products keep their links to them.
drop policy if exists "a store adds its product photos" on storage.objects;
drop function if exists public.can_add_product_photo(text);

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
    select p_store, p_source, btrim(r.external_id), btrim(r.name), nullif(left(btrim(r.description), 1000), ''), r.price_cents, nullif(btrim(r.image_url), ''), r.stock
    from jsonb_to_recordset(p_rows) as r(external_id text, name text, description text, price_cents integer, image_url text, stock integer)
    on conflict (store_id, source, external_id) do update set
      name = excluded.name, description = excluded.description, price_cents = excluded.price_cents, image_url = excluded.image_url, stock = excluded.stock, synced_at = now()
    returning (x.xmax = 0) as is_new
  )
  select count(*) filter (where is_new)::integer, count(*) filter (where not is_new)::integer from saved;
end;
$$;

-- The bucket goes only when it's empty, so nothing a store added is lost.
do $$
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.buckets b where b.id = 'product-photos' and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
end $$;
