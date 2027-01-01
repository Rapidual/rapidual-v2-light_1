drop function if exists public.shop_tracking(uuid), public.swap_ideas(uuid, text), public.set_favorite(uuid, uuid, boolean);
drop table if exists public.shop_favorites;

do $$
declare
  v_open text := pg_get_functiondef('public.open_shop_order(uuid, uuid, jsonb, integer, uuid, text)'::regprocedure);
  v_orders text := pg_get_functiondef('public.store_orders(uuid)'::regprocedure);
begin
  execute replace(v_open, 'insert into public.shop_order_items (order_id, store_id, product_id, name, price_cents, qty, if_out)
    select o.id, x.store_id, x.id, x.name, x.price_cents, i.qty, case when i.if_out = ''swap'' and public.shop_plus() then ''swap'' else ''refund'' end from jsonb_to_recordset(p_items) i(product_id uuid, qty integer, if_out text)', 'insert into public.shop_order_items (order_id, store_id, product_id, name, price_cents, qty)
    select o.id, x.store_id, x.id, x.name, x.price_cents, i.qty from jsonb_to_recordset(p_items) i(product_id uuid, qty integer)');
  execute replace(v_orders, '''confirmed_qty'', i.confirmed_qty, ''if_out'', i.if_out, ''replaces'', i.replaces)', '''confirmed_qty'', i.confirmed_qty)');
end;
$$;

create or replace function public.answer_shop_order(p_order uuid, p_store uuid, p_items jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  t public.shop_order_stores;
  v_have integer;
begin
  if not public.runs_store(p_store) and not public.is_admin() then
    raise exception 'That isn''t your store' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Say what you have' using errcode = '22023';
  end if;
  select * into o from public.shop_orders where id = p_order for update;
  select * into t from public.shop_order_stores where order_id = p_order and store_id = p_store for update;
  if t.store_id is null or o.state = 'placing' then
    raise exception 'That order is gone' using errcode = '22023';
  end if;
  if o.state <> 'placed' or t.state <> 'waiting' then
    -- Sent twice, too late, or canceled. What's already written stands.
    return case when o.state in ('canceled', 'expired') then 'canceled' else t.state end;
  end if;
  if exists (select 1 from jsonb_to_recordset(p_items) x(id uuid, qty integer) left join public.shop_order_items i on i.id = x.id and i.order_id = p_order and i.store_id = p_store
             where i.id is null or x.qty is null or x.qty not between 0 and i.qty)
    or (select count(*) <> count(distinct x.id) from jsonb_to_recordset(p_items) x(id uuid)) then
    raise exception 'That doesn''t match the order' using errcode = '22023';
  end if;
  update public.shop_order_items i set confirmed_qty = coalesce((select x.qty from jsonb_to_recordset(p_items) x(id uuid, qty integer) where x.id = i.id), 0)
  where i.order_id = p_order and i.store_id = p_store;
  select sum(i.confirmed_qty) into v_have from public.shop_order_items i where i.order_id = p_order and i.store_id = p_store;
  update public.shop_order_stores set state = case when v_have > 0 then 'confirmed' else 'declined' end, answered_at = now(), answered_by = auth.uid()
  where order_id = p_order and store_id = p_store returning * into t;
  perform private.close_shop_order(p_order);
  return t.state;
end;
$$;

create or replace function private.close_shop_order(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  v_items integer;
  v_missing integer;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if o.state <> 'placed' or exists (select 1 from public.shop_order_stores t where t.order_id = p_order and t.state = 'waiting') then
    return;
  end if;
  select coalesce(sum(i.price_cents * i.confirmed_qty), 0), sum(i.qty - i.confirmed_qty) into v_items, v_missing from public.shop_order_items i where i.order_id = p_order;
  if v_items = 0 then
    update public.shop_orders set state = 'canceled', end_reason = 'stores', closed_at = now() where id = p_order;
    perform private.tell(o.user_id, 'Your order is canceled', 'The store doesn''t have what you picked. You weren''t charged.', '/shop/order/' || p_order, 'shop-none-' || p_order) where o.user_id is not null;
    return;
  end if;
  update public.shop_orders set state = 'confirmed', closed_at = now(), final_items_cents = v_items, final_tax_cents = round(v_items * o.tax_bps / 10000.0) where id = p_order;
  perform private.tell(o.user_id, 'Your order is confirmed',
    case when v_missing = 0 then 'Everything you picked is coming.' when v_missing = 1 then 'One item is out, so you won''t pay for it.' else v_missing || ' items are out, so you won''t pay for them.' end,
    '/shop/order/' || p_order, 'shop-confirmed-' || p_order) where o.user_id is not null;
end;
$$;

-- Swaps already sent stay on their orders as plain items. They were paid for.
drop index if exists public.shop_order_items_one_swap;
alter table public.shop_order_items drop constraint if exists shop_order_items_if_out, drop column if exists if_out, drop column if exists replaces;
drop function if exists public.shop_plus();
delete from public.app_settings where key = 'shop_plus';
