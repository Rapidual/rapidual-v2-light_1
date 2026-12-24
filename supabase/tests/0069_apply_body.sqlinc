-- 0068 must be applied first.
--
-- What sold best in one store, for the people who run it. Only orders the customer
-- paid for, less anything refunded.
create or replace function public.store_best_sellers(p_store uuid, p_days integer default 30)
returns table (name text, sold integer, cents integer)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.runs_store(p_store) and not public.is_admin() then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  return query
  select (array_agg(i.name order by o.placed_at desc))[1], sum(i.confirmed_qty - i.refunded_qty)::integer, sum((i.confirmed_qty - i.refunded_qty) * i.price_cents)::integer
  from public.shop_order_items i join public.shop_orders o on o.id = i.order_id
  where i.store_id = p_store and i.confirmed_qty > i.refunded_qty and o.placed_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 365))
    and exists (select 1 from private.shop_payments p where p.order_id = o.id and p.status = 'captured')
  -- A renamed product is still one product. A deleted one goes by its name.
  group by coalesce(i.product_id::text, i.name)
  order by 2 desc, 3 desc, 1 limit 5;
end;
$$;
revoke all on function public.store_best_sellers(uuid, integer) from public, anon;
grant execute on function public.store_best_sellers(uuid, integer) to authenticated, service_role;
