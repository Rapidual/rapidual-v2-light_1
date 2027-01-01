-- Rollback for 0067. It refuses while a store order is still out, because its stops
-- are the only record of where it is.
do $$
declare
  v_src text;
begin
  if exists (select 1 from public.shop_orders where delivery in ('waiting', 'on_the_way', 'problem')) then
    raise exception 'Store orders are still being delivered. Finish those first.';
  end if;
  select pg_get_functiondef('private.price_shop_order(uuid, uuid, jsonb)'::regprocedure) into v_src;
  v_src := replace(v_src, 'when not public.is_service_day((now() at time zone ''America/Los_Angeles'')::date) then ''closed''
    when (now() at time zone ''America/Los_Angeles'')::time < (private.shop_setting(''order_from'') #>> ''{}'')::time or (now() at time zone ''America/Los_Angeles'')::time >= (private.shop_setting(''order_until'') #>> ''{}'')::time then ''hours''',
    'when public.closed_date_name((now() at time zone ''America/Los_Angeles'')::date) is not null then ''closed''');
  v_src := replace(v_src, ', ''order_from'', private.shop_setting(''order_from''), ''order_until'', private.shop_setting(''order_until''))', ')');
  execute v_src;
end;
$$;
drop trigger if exists stops_shop_follow on public.stops;
drop trigger if exists stops_shop_before_door on public.stops;
drop trigger if exists stops_shop_together on public.stops;
drop trigger if exists shop_payments_paid on private.shop_payments;
drop function if exists private.shop_follow_stops();
drop function if exists private.shop_before_door();
drop function if exists private.keep_shop_order_together();
drop function if exists private.shop_paid();
drop function if exists public.resolve_shop_delivery(uuid, boolean);
drop function if exists private.make_shop_stops(uuid);
drop function if exists private.next_seq_on(uuid, date);
drop function if exists public.suggest_drivers(uuid);
drop function if exists private.rank_shop_drivers(uuid);
drop function if exists private.shop_code(uuid);
delete from public.stops where shop_order_id is not null;
drop function if exists public.store_orders(uuid);
create or replace function public.store_orders(p_store uuid)
returns table (order_id uuid, state text, order_state text, confirm_by timestamptz, placed_at timestamptz, items jsonb)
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
  select o.id, t.state, o.state, o.confirm_by, o.placed_at,
    (select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'price_cents', i.price_cents, 'qty', i.qty, 'confirmed_qty', i.confirmed_qty) order by i.name, i.id)
     from public.shop_order_items i where i.order_id = o.id and i.store_id = p_store)
  from public.shop_order_stores t join public.shop_orders o on o.id = t.order_id
  where t.store_id = p_store and o.placed_at is not null
  order by (t.state = 'waiting' and o.state = 'placed') desc, o.placed_at desc limit 100;
end;
$$;
revoke all on function public.store_orders(uuid) from public, anon;
grant execute on function public.store_orders(uuid) to authenticated;
drop function if exists public.admin_shop_orders(integer);
create or replace function public.admin_shop_orders(p_limit integer default 50)
returns table (order_id uuid, state text, placed_at timestamptz, customer text, phone text, line1 text, city text, paid_cents integer, refunded_cents integer, stores jsonb)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return query
  select o.id, o.state, o.placed_at, u.full_name, u.phone, o.line1, o.city, pay.captured_cents,
    coalesce((select sum(r.cents)::integer from private.shop_refunds r where r.order_id = o.id and r.status <> 'failed'), 0),
    (select jsonb_agg(jsonb_build_object('id', t.store_id, 'name', t.store_name, 'state', t.state, 'phone', s.phone, 'items',
        (select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'price_cents', i.price_cents, 'qty', i.qty, 'confirmed_qty', i.confirmed_qty, 'refunded_qty', i.refunded_qty) order by i.name, i.id)
         from public.shop_order_items i where i.order_id = o.id and i.store_id = t.store_id)) order by t.store_name)
     from public.shop_order_stores t join public.stores s on s.id = t.store_id where t.order_id = o.id)
  from public.shop_orders o join private.shop_payments pay on pay.order_id = o.id left join public.profiles u on u.id = o.user_id
  where o.placed_at is not null order by o.placed_at desc limit least(greatest(p_limit, 1), 200);
end;
$$;
revoke all on function public.admin_shop_orders(integer) from public, anon;
grant execute on function public.admin_shop_orders(integer) to authenticated;
create or replace function private.shop_order_open(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.shop_orders o join private.shop_payments p on p.order_id = o.id
    where o.user_id = p_user and (o.state = 'placed' or (o.state = 'confirmed' and p.status <> 'captured') or p.status = 'held'
      or exists (select 1 from private.shop_refunds r where r.order_id = o.id and r.status = 'new'))
  );
$$;
create or replace function private.forget_shop_address()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.line1 := null; new.line2 := null; new.city := null; new.lat := null; new.lng := null; new.instructions := null;
  return new;
end;
$$;
alter table public.stops drop constraint stops_one_subject;
alter table public.stops drop column if exists shop_order_id, drop column if exists store_id;
alter table public.stops add constraint stops_one_subject check (
  (kind in ('laundry_pickup', 'laundry_return') and order_id is not null and retail_order_id is null)
  or (kind in ('retail_store_pickup', 'retail_dropoff') and retail_order_id is not null and order_id is null)
);
alter table public.shop_orders drop column if exists delivery, drop column if exists delivered_at;
update public.app_settings set value = value - 'auto_assign' - 'auto_assign_minutes' - 'order_from' - 'order_until' where key = 'shop';
