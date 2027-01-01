-- What two lines of work got wrong only when they met. Four small things, and nothing is turned on.
--   1. Deleting an account ends its tracking links, and takes the comments left on them. (0118 with 0104 and 0138)
--   2. The founder's list says a same-day store order is late only when nobody has started buying it. (0102 with 0120)
--   3. notify-transactional sends each message once, even after a restart, and never one the app already sends. (#196 with 0115 and 0130)
--   4. A local store's tools, and retailer_oos_apply(), can't answer an order we buy ourselves. They canceled it. (0086 and 0103 with 0120)
-- Safe to run twice. Rollback: supabase/rollbacks/0139_one_train.sql

-- ── 1. A link goes when the person does ────────────────────
create or replace function private.end_tracking_links()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  -- What people wrote about it goes too, with the link it came from.
  delete from public.order_tracking_tokens where order_id = old.id and order_kind = tg_argv[0];
  return null;
end;
$$;
drop trigger if exists orders_end_links on public.orders;
create trigger orders_end_links after update of user_id on public.orders for each row when (old.user_id is not null and new.user_id is null) execute function private.end_tracking_links('laundry');
drop trigger if exists shop_orders_end_links on public.shop_orders;
create trigger shop_orders_end_links after update of user_id on public.shop_orders for each row when (old.user_id is not null and new.user_id is null) execute function private.end_tracking_links('shop');
drop trigger if exists retail_orders_end_links on public.retail_orders;
create trigger retail_orders_end_links after update of user_id on public.retail_orders for each row when (old.user_id is not null and new.user_id is null) execute function private.end_tracking_links('retail');

-- ── 2. Late means nobody has started ───────────────────────
do $$
declare
  v_src text := pg_get_functiondef('private.founder_ops_kpis(date)'::regprocedure);
  v_was constant text := 'where o.state = ''placed'' and o.confirm_by is not null and o.confirm_by < now()';
begin
  if position('o.ops_started_at is null' in v_src) > 0 then return; end if;
  if position(v_was in v_src) = 0 then raise exception 'founder_ops_kpis() is not the version this migration knows'; end if;
  execute replace(v_src, v_was, v_was || ' and o.ops_started_at is null');
end;
$$;

-- ── 3. One message, once ───────────────────────────────────
create table if not exists private.txn_notices (
  key text primary key check (length(key) between 5 and 200),
  user_id uuid references auth.users (id) on delete cascade,
  at timestamptz not null default now()
);
create index if not exists txn_notices_user on private.txn_notices (user_id);
create index if not exists txn_notices_at on private.txn_notices (at);
alter table private.txn_notices enable row level security;
revoke all on table private.txn_notices from public, anon, authenticated;

/* Why notify-transactional should stay quiet, or null. The app's own pushes, and comms-dispatcher, got there first. */
create or replace function public.txn_notice_held(p_event text, p_channel text, p_user uuid)
returns text language plpgsql stable security definer set search_path = public
as $$
declare
  v_choice text := case p_event when 'order.confirmed' then 'order.confirmed' when 'driver.en_route' then 'laundry.driver_on_way' when 'laundry.checked_in' then 'laundry.at_washhq' when 'laundry.out_for_return' then 'laundry.out_for_return' end;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only' using errcode = '42501'; end if;
  if p_event = 'report.escalated' then return null; end if;
  if p_channel = 'push' and (p_event in ('driver.en_route', 'laundry.checked_in', 'laundry.out_for_return') or (p_event = 'order.confirmed' and private.switch_on('order_updates', p_user))) then return 'the app already sends this'; end if;
  if private.switch_on('comms_engine', p_user) then return 'comms-dispatcher sends this'; end if;
  if p_channel = 'push' and v_choice is not null and exists (select 1 from public.notification_choices c where c.user_id = p_user and v_choice = any (c.muted)) then return 'they turned it off'; end if;
  return null;
end;
$$;
/* True the first time. If the server stops between this and sending, the message is lost rather than sent twice. */
create or replace function public.claim_txn_notice(p_key text, p_user uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only' using errcode = '42501'; end if;
  -- Nothing here is asked about again after a week. Ninety days is plenty.
  delete from private.txn_notices where at < now() - interval '90 days';
  insert into private.txn_notices (key, user_id) values (p_key, p_user) on conflict (key) do nothing;
  return found;
end;
$$;
create or replace function public.release_txn_notice(p_key text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service role only' using errcode = '42501'; end if;
  delete from private.txn_notices where key = p_key;
end;
$$;

-- ── 4. Ours to buy, ours to answer ─────────────────────────
do $$
declare
  v_src text := pg_get_functiondef('public.answer_shop_order(uuid, uuid, jsonb)'::regprocedure);
  v_was constant text := 'select * into o from public.shop_orders where id = p_order for update;';
begin
  if position('o.kind = ''same_day''' in v_src) > 0 then return; end if;
  if position(v_was in v_src) = 0 then raise exception 'answer_shop_order() is not the version this migration knows'; end if;
  execute replace(v_src, v_was, v_was || E'\n  if o.kind = ''same_day'' then raise exception ''We buy this one. It''''s in Same-day orders.'' using errcode = ''22023'', hint = ''said''; end if;');
end;
$$;

revoke all on function private.end_tracking_links(), public.txn_notice_held(text, text, uuid), public.claim_txn_notice(text, uuid), public.release_txn_notice(text) from public, anon, authenticated;
grant execute on function public.txn_notice_held(text, text, uuid), public.claim_txn_notice(text, uuid), public.release_txn_notice(text) to service_role;
