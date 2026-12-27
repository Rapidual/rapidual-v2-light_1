-- Undoes 0120. Refuses while a same-day order has ever held or moved money: those are records. Deletes the retailers, branches, items, and waitlist.
do $$
begin
  if exists (select 1 from public.shop_orders o join private.shop_payments p on p.order_id = o.id where o.kind = 'same_day' and p.status in ('held', 'captured')) then
    raise exception 'Same-day orders have money on record. Settle them, and keep this migration.';
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then perform cron.unschedule(jobid) from cron.job where jobname = 'same-day'; end if;
end;
$$;
drop policy if exists "order owner reads store photo" on storage.objects;
drop policy if exists "admins add retail files" on storage.objects;
drop policy if exists "admins replace retail files" on storage.objects;
drop policy if exists "admins read receipts" on storage.objects;
-- The buckets go only when they're empty. A receipt is a record.
do $$
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.buckets b where b.id in ('retail-assets', 'retail-receipts') and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
end;
$$;
drop trigger if exists shop_orders_same_day on public.shop_orders;
drop trigger if exists shop_orders_forget_door on public.shop_orders;
drop function if exists public.shop_door_photo(uuid), public.can_see_shop_photo(text), private.forget_same_day_door(), public.same_day_numbers(date, date), public.confirm_branch(uuid, boolean),
  public.save_branch(text, text, text, text, double precision, double precision, jsonb, text, text), public.set_chain(text, text, text, text), public.set_chain_item(uuid, text, text, text), public.save_chain_items(text, jsonb),
  public.same_day_queue(), public.same_day_tick(), public.refund_same_day_items(uuid, jsonb, text), public.ops_ready_same_day(uuid, uuid), public.ops_cancel_same_day(uuid),
  public.ops_log_receipt(uuid, uuid, jsonb, integer, integer, text, text, text), public.answer_swap(uuid, boolean), public.ops_offer_swap(uuid, uuid, integer, integer), public.ops_clear_total(uuid, uuid, integer), public.ops_start_same_day(uuid),
  public.mark_shop_money(uuid, boolean), public.open_same_day_order(uuid, uuid, jsonb, integer, uuid, boolean, jsonb, jsonb), public.quote_same_day(uuid, uuid, jsonb, boolean, jsonb), public.same_day_branches(uuid, uuid, jsonb, boolean),
  public.join_pharmacy_waitlist(), public.same_day_shop(), public.my_laundry_run();
create or replace function private.shop_paid()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  perform private.make_shop_stops(new.order_id);
  return null;
end;
$$;
do $$
begin
  execute replace(pg_get_functiondef('public.shop_tracking(uuid)'::regprocedure), 'if (o.kind <> ''same_day'' and not public.shop_plus()) or', 'if not public.shop_plus() or');
  execute replace(pg_get_functiondef('public.admin_shop_orders(integer)'::regprocedure), 'where o.kind = ''local'' and o.placed_at', 'where o.placed_at');
  execute replace(pg_get_functiondef('public.shop_orders_tick()'::regprocedure), 'where o.kind = ''local'' and o.state = ''placed''', 'where o.state = ''placed''');
end;
$$;
do $$
begin
  execute (select replace(pg_get_functiondef(p.oid), 's.partner_id is not null and (p_partner is null', '(p_partner is null') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.prokind = 'f' and p.prosrc like '%insert into private.partner_ledger%' and p.prosrc like '%s.partner_id is not null and (p_partner is null%');
end;
$$;
drop function if exists private.make_same_day_stops(uuid), private.same_day_room(public.shop_orders, uuid), private.same_day_secured(uuid), private.same_day_steps(), private.price_same_day(uuid, uuid, jsonb, boolean, jsonb), private.next_laundry_stop(uuid), private.branch_detour(uuid, uuid), private.flat_miles(double precision, double precision, double precision, double precision);
drop table if exists public.shop_swap_offers;
delete from private.shop_payments p using public.shop_orders o where o.id = p.order_id and o.kind = 'same_day';
delete from public.shop_orders where kind = 'same_day';
create or replace function private.shop_due(o public.shop_orders)
returns integer language sql immutable
as $$
  select case
    when o.state in ('placing', 'placed') then o.items_cents + o.tax_cents + o.delivery_cents
    when o.state = 'confirmed' then o.final_items_cents + o.final_tax_cents + o.delivery_cents
    else 0 end;
$$;
alter table private.shop_payments drop column if exists live_money;
alter table public.shop_order_items drop column if exists chain_item_id, drop column if exists detail, drop column if exists image_path, drop column if exists line_cents;
alter table public.shop_order_stores drop column if exists cleared_cents, drop column if exists cleared_at, drop column if exists pickup_number, drop column if exists pickup_name, drop column if exists receipt_cents, drop column if exists receipt_tax_cents, drop column if exists receipt_path, drop column if exists ready_at;
alter table public.shop_orders drop constraint if exists shop_orders_check;
alter table public.shop_orders drop column if exists kind, drop column if exists buffer_cents, drop column if exists deliver_on, drop column if exists laundry_order_id, drop column if exists gate_code, drop column if exists handoff, drop column if exists ops_started_at, drop column if exists ops_by;
alter table public.shop_orders add constraint shop_orders_check check (coalesce(final_items_cents, 0) <= items_cents and coalesce(final_tax_cents, 0) <= tax_cents);
alter table public.shop_orders drop constraint if exists shop_orders_end_reason_check;
alter table public.shop_orders add constraint shop_orders_end_reason_check check (end_reason in ('customer', 'stores', 'payment', 'unpaid'));
delete from public.stores where chain_id is not null;
drop policy if exists "shown or admin" on public.chains;
drop policy if exists "live or admin" on public.chain_items;
drop function if exists public.can_see_chain(text), private.chain_shown(text);
drop table if exists public.pharmacy_waitlist, public.chain_items;
alter table public.stores drop constraint if exists stores_one_owner, drop constraint if exists stores_branch_confirmed;
alter table public.stores drop column if exists chain_id, drop column if exists source_url, drop column if exists confirmed_at, drop column if exists confirmed_by;
alter table public.stores alter column partner_id set not null;
drop table if exists public.chains;
drop function if exists private.oc_now(), private.same_day_on(uuid), private.same_day_int(text), private.same_day(text);
delete from public.app_settings where key = 'same_day';
create or replace function private.set_commission()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  select case when now() < p.approved_at + make_interval(days => coalesce(private.shop_int('commission_free_days'), 0)) then 0 else p.commission_bps end
  into new.commission_bps from public.stores s join public.partners p on p.id = s.partner_id where s.id = new.store_id;
  return new;
end;
$$;
alter table if exists private.tracking_link_hits disable row level security;
