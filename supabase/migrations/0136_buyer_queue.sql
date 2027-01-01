-- One branch at a time: every paid order to buy there, one shelf list, and how long each has left.
-- Each order still has its own checkout, its own receipt, and its own hold. Nothing here lets anyone buy before the money's held.
-- Off: app_settings 'buyer_queue'.
insert into public.app_settings (key, value) values ('buyer_queue', '{"enabled": false, "testers": []}') on conflict (key) do nothing;

/* What someone has found on the shelf, so two people don't look for the same thing. */
create table if not exists private.shelf_finds (
  item_id uuid primary key references public.shop_order_items (id) on delete cascade,
  by_id uuid references auth.users (id) on delete set null,
  at timestamptz not null default now()
);
alter table private.shelf_finds enable row level security;
revoke all on table private.shelf_finds from public, anon, authenticated;

/* When it has to be at the door: with their laundry when it rides along, or by the end of the day. */
create or replace function private.store_deliver_by(o public.shop_orders)
returns timestamptz language sql stable security definer set search_path = public
as $$ select coalesce((select private.stop_due(s) from public.stops s where s.order_id = o.laundry_order_id and s.service_date = o.deliver_on and s.status in ('pending', 'enroute') order by s.service_date, s.seq limit 1), (o.deliver_on + time '18:00') at time zone 'America/Los_Angeles') $$;

/* What same_day_queue doesn't say: the server's clock, each deadline, each question's, and what's been found. */
create or replace function public.buying_board()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if not private.switch_on('buyer_queue', auth.uid()) then return jsonb_build_object('on', false); end if;
  return jsonb_build_object('on', true, 'now', now(),
    'orders', coalesce((select jsonb_object_agg(o.id, jsonb_build_object('deliver_by', private.store_deliver_by(o), 'buyer', case when o.ops_by is not null then split_part(p.full_name, ' ', 1) end)) from public.shop_orders o left join public.profiles p on p.id = o.ops_by where o.kind = 'same_day' and o.state = 'placed'), '{}'),
    'asked', coalesce((select jsonb_object_agg(f.item_id, jsonb_build_object('name', f.name, 'answer_by', f.answer_by)) from public.shop_swap_offers f join public.shop_orders o on o.id = f.order_id where f.status = 'asked' and o.state = 'placed'), '{}'),
    'found', coalesce((select jsonb_agg(s.item_id) from private.shelf_finds s join public.shop_order_items i on i.id = s.item_id join public.shop_orders o on o.id = i.order_id where o.state = 'placed'), '[]'));
end;
$$;
/* Every order in a run, at once. One that someone else has, or whose money isn't held, is left out and says why. */
create or replace function public.start_run(p_orders uuid[])
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid; v_started integer := 0; v_skipped jsonb := '[]';
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if coalesce(cardinality(p_orders), 0) not between 1 and 40 then raise exception 'Pick up to 40 orders.' using errcode = '22023', hint = 'said'; end if;
  -- Always in the same order, so two people starting the same run can't lock each other out.
  for v_id in select distinct x from unnest(p_orders) x order by x loop
    begin
      perform public.ops_start_same_day(v_id);
      v_started := v_started + 1;
    exception when sqlstate 'P0001' or sqlstate '22023' then
      v_skipped := v_skipped || jsonb_build_object('code', private.shop_code(v_id), 'why', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('started', v_started, 'skipped', v_skipped);
end;
$$;
create or replace function public.mark_found(p_items uuid[], p_found boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if p_found then
    insert into private.shelf_finds (item_id, by_id)
      select i.id, auth.uid() from public.shop_order_items i join public.shop_orders o on o.id = i.order_id and o.state = 'placed' and o.ops_started_at is not null join public.shop_order_stores t on t.order_id = i.order_id and t.store_id = i.store_id and t.state = 'waiting' where i.id = any (p_items)
      on conflict (item_id) do nothing;
  else delete from private.shelf_finds where item_id = any (p_items); end if;
end;
$$;
/* The same thing is out for everyone who wanted it. Each customer is asked, and answers for themselves. */
create or replace function public.offer_swap_all(p_items uuid[], p_instead uuid, p_price_cents integer)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  r record; v_asked integer := 0; v_skipped jsonb := '[]';
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if coalesce(cardinality(p_items), 0) not between 1 and 40 then raise exception 'Pick up to 40 items.' using errcode = '22023', hint = 'said'; end if;
  for r in select i.id, i.order_id, i.qty from public.shop_order_items i where i.id = any (p_items) order by i.order_id, i.id loop
    begin
      perform public.ops_offer_swap(r.id, p_instead, p_price_cents, r.qty);
      v_asked := v_asked + 1;
    exception when sqlstate 'P0001' or sqlstate '22023' then
      v_skipped := v_skipped || jsonb_build_object('code', private.shop_code(r.order_id), 'why', sqlerrm);
    end;
  end loop;
  delete from private.shelf_finds where item_id = any (p_items);
  return jsonb_build_object('asked', v_asked, 'skipped', v_skipped);
end;
$$;

revoke all on function private.store_deliver_by(public.shop_orders) from public, anon, authenticated;
revoke all on function public.buying_board(), public.start_run(uuid[]), public.mark_found(uuid[], boolean), public.offer_swap_all(uuid[], uuid, integer) from public, anon, authenticated;
grant execute on function public.buying_board(), public.start_run(uuid[]), public.mark_found(uuid[], boolean), public.offer_swap_all(uuid[], uuid, integer) to authenticated;
