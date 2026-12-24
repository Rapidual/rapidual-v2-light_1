-- Forward fix after 0015. 0015 stays the file QA signed at a657147.
--
-- supabase db push runs this file as one transaction. A raise anywhere rolls
-- the whole file back, so a guard reinstall earlier in the file does not
-- survive a later failure. The duplicate check is therefore the first
-- statement and changes nothing. It raises 23505 and names the order ids.
-- The full guard and the index rebuild run only after that check finds no
-- duplicate. On failure the guard is whatever was already committed.
--
-- 0023 is reserved for the Shop hold-then-capture migration. This file is 0024.
-- 0016–0019 and 0020–0022 are used on other open branches.

-- Read-only. No DDL before this.
do $$
declare
  v_ids text;
begin
  select string_agg(d.order_id::text, ', ' order by d.order_id::text)
    into v_ids
  from (
    select p.order_id
    from public.payments p
    where p.status in ('processing', 'succeeded')
    group by p.order_id
    having count(*) > 1
  ) d;
  if v_ids is not null then
    raise exception
      'payments_one_live_charge cannot be rebuilt: orders with more than one live charge: %',
      v_ids
      using errcode = '23505';
  end if;
end $$;

create or replace function public.protect_order_payment_fields()
returns trigger
language plpgsql
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.paid := false;
    new.amount_cents := null;
    new.stripe_payment_intent_id := null;
    new.stripe_payment_method_id := null;
    new.stripe_tip_payment_intent_id := null;
    new.pending_tip_cents := 0;
    new.tip_cents := 0;
    new.payment_status := 'unpaid';
    new.counted_at := null;
    new.payment_failed_at := null;
    new.charge_retry_count := 0;
    new.charge_last_attempt_at := null;
    new.laundry_charge_token := null;
    new.laundry_charge_locked_at := null;
    new.tip_status := 'none';
    new.tip_charged_at := null;
    return new;
  end if;

  new.paid := old.paid;
  new.amount_cents := old.amount_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.stripe_payment_method_id := old.stripe_payment_method_id;
  new.stripe_tip_payment_intent_id := old.stripe_tip_payment_intent_id;
  new.pending_tip_cents := old.pending_tip_cents;
  new.tip_cents := old.tip_cents;
  new.payment_status := old.payment_status;
  new.counted_at := old.counted_at;
  new.payment_failed_at := old.payment_failed_at;
  new.charge_retry_count := old.charge_retry_count;
  new.charge_last_attempt_at := old.charge_last_attempt_at;
  new.laundry_charge_token := old.laundry_charge_token;
  new.laundry_charge_locked_at := old.laundry_charge_locked_at;
  new.tip_status := old.tip_status;
  new.tip_charged_at := old.tip_charged_at;
  if old.counted_at is not null then
    new.bag_count := old.bag_count;
    new.per_bag_price := old.per_bag_price;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_protect_payment on public.orders;
create trigger orders_protect_payment
  before insert or update on public.orders
  for each row execute procedure public.protect_order_payment_fields();

create or replace function public.raise_if_duplicate_live_charges()
returns void
language plpgsql
as $$
declare
  v_ids text;
begin
  select string_agg(d.order_id::text, ', ' order by d.order_id::text)
    into v_ids
  from (
    select p.order_id
    from public.payments p
    where p.status in ('processing', 'succeeded')
    group by p.order_id
    having count(*) > 1
  ) d;
  if v_ids is not null then
    raise exception
      'payments_one_live_charge cannot be rebuilt: orders with more than one live charge: %',
      v_ids
      using errcode = '23505';
  end if;
end;
$$;

revoke all on function public.raise_if_duplicate_live_charges() from public, anon, authenticated;
grant execute on function public.raise_if_duplicate_live_charges() to service_role;

do $$
declare
  v_def text;
begin
  select indexdef into v_def
  from pg_indexes
  where schemaname = 'public'
    and indexname = 'payments_one_live_charge';
  if v_def is null
     or v_def !~* 'unique'
     or v_def !~* '\(order_id\)'
     or v_def !~* 'processing'
     or v_def !~* 'succeeded'
     or v_def ~* 'failed'
     or v_def ~* 'canceled' then
    -- The opening check already passed. Repeat it immediately before the drop
    -- so a row inserted between the two statements still blocks the rebuild.
    perform public.raise_if_duplicate_live_charges();
    execute 'drop index if exists public.payments_one_live_charge';
    execute $idx$
      create unique index payments_one_live_charge
        on public.payments (order_id)
        where status in ('processing', 'succeeded')
    $idx$;
  end if;
end $$;
