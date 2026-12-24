-- 0069 must be applied first.
--
-- After a store order is delivered, the customer can rate each store. The store sees
-- its average and what people wrote, with no name and no order.
alter table public.shop_order_stores
  add column if not exists rating smallint check (rating between 1 and 5),
  add column if not exists rating_note text check (length(rating_note) <= 300),
  add column if not exists rated_at timestamptz;

create or replace function public.rate_store(p_order uuid, p_store uuid, p_stars integer, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_stars is null or p_stars not between 1 and 5 then
    raise exception 'Pick 1 to 5 stars' using errcode = '22023', hint = 'stars';
  end if;
  update public.shop_order_stores t
  set rating = p_stars, rating_note = nullif(left(btrim(p_note), 300), ''), rated_at = now()
  from public.shop_orders o
  where o.id = t.order_id and t.order_id = p_order and t.store_id = p_store and t.state = 'confirmed'
    and o.user_id = auth.uid() and o.delivery = 'delivered' and o.delivered_at > now() - interval '30 days';
  if not found then
    raise exception 'That order can''t be rated' using errcode = 'P0001', hint = 'state';
  end if;
end;
$$;

create or replace function public.store_ratings(p_store uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.runs_store(p_store) and not public.is_admin() then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  return (select jsonb_build_object('average', round(avg(t.rating), 1), 'count', count(t.rating), 'notes',
    (select coalesce(jsonb_agg(jsonb_build_object('stars', n.rating, 'note', n.rating_note, 'at', n.rated_at) order by n.rated_at desc), '[]')
     from (select x.rating, x.rating_note, x.rated_at from public.shop_order_stores x where x.store_id = p_store and x.rating_note is not null order by x.rated_at desc limit 20) n))
  from public.shop_order_stores t where t.store_id = p_store);
end;
$$;

/* Someone who deletes their account takes their words with them. The stars stay in the average. */
create or replace function private.forget_store_notes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.shop_order_stores set rating_note = null where order_id = new.id and rating_note is not null;
  return null;
end;
$$;
drop trigger if exists shop_orders_forget_notes on public.shop_orders;
create trigger shop_orders_forget_notes after update of user_id on public.shop_orders for each row
  when (old.user_id is not null and new.user_id is null) execute function private.forget_store_notes();

revoke all on function public.rate_store(uuid, uuid, integer, text), public.store_ratings(uuid), private.forget_store_notes() from public, anon, authenticated;
grant execute on function public.rate_store(uuid, uuid, integer, text), public.store_ratings(uuid) to authenticated, service_role;
