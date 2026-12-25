-- Rolls back 0084. Refund totals already written are dropped with the columns.

drop function if exists public.record_order_refund(text, integer, integer);
drop trigger if exists retail_orders_paid_payment_status on public.retail_orders;
drop function if exists public.retail_paid_sets_payment_status();

create or replace function public.shop_payment_captured(p_intent text, p_captured integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.shop_orders;
  p private.shop_payments;
begin
  perform private.server_only();
  select x.* into o from public.shop_orders x join private.shop_payments y on y.order_id = x.id where y.stripe_payment_intent_id = p_intent for update of x;
  if o.id is null then
    raise exception 'No order has that payment' using errcode = '22023';
  end if;
  select * into p from private.shop_payments where order_id = o.id for update;
  if p_captured is distinct from (case when p.status = 'captured' then p.captured_cents else private.shop_due(o) end) or o.state <> 'confirmed' then
    raise exception 'Stripe took a different amount than we asked for' using errcode = 'P0001', hint = 'amount';
  end if;
  update private.shop_payments set status = 'captured', captured_cents = p_captured, failure = null, leased_until = null, updated_at = now() where id = p.id and status <> 'captured';
end;
$$;

create or replace function public.finish_laundry_charge(p_order uuid, p_intent text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.orders%rowtype;
  n integer;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;
  if p_intent is null or pg_catalog.btrim(p_intent) = '' then
    raise exception 'payment intent required' using errcode = '22023';
  end if;

  select * into v from public.orders where id = p_order for update;
  if not found then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'missing');
  end if;
  if v.stripe_payment_intent_id is not null and v.stripe_payment_intent_id is distinct from p_intent then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'order_intent_mismatch');
  end if;

  update public.payments
    set status = 'succeeded',
        failure_reason = null,
        authentication_expires_at = null,
        sweep_leased_until = null,
        finished_at = coalesce(finished_at, pg_catalog.now())
    where order_id = p_order
      and stripe_payment_intent_id = p_intent
      and status in ('processing', 'succeeded');
  get diagnostics n = row_count;

  update public.orders
    set paid = true,
        payment_status = 'paid',
        stripe_payment_intent_id = p_intent
    where id = p_order
      and (paid is not true or payment_status is distinct from 'paid')
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);

  return pg_catalog.jsonb_build_object('applied', true, 'payments', n);
end;
$$;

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

create or replace function public.protect_retail_payment_fields()
returns trigger
language plpgsql
as $$
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status := 'pending_payment';
    new.stripe_payment_intent_id := null;
    new.subtotal_cents := 0;
    new.checkout_attempt_id := null;
    new.checkout_fingerprint := null;
    new.checkout_pi_attempt := 1;
    new.checkout_nonce := null;
    return new;
  end if;

  new.subtotal_cents := old.subtotal_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.user_id := old.user_id;
  new.checkout_attempt_id := old.checkout_attempt_id;
  new.checkout_fingerprint := old.checkout_fingerprint;
  new.checkout_pi_attempt := old.checkout_pi_attempt;
  new.checkout_nonce := old.checkout_nonce;
  if new.status = 'paid' and old.status is distinct from 'paid' then
    new.status := old.status;
  end if;
  if old.status in ('paid', 'out_for_delivery', 'delivered') and new.status = 'pending_payment' then
    new.status := old.status;
  end if;
  return new;
end;
$$;

update public.orders
  set payment_status = case when paid is true then 'paid' else 'unpaid' end
  where payment_status in ('partially_refunded', 'refunded');

alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders add constraint orders_payment_status_check
  check (payment_status in (
    'unpaid', 'none', 'method_saved', 'charging', 'processing',
    'authentication_required', 'payment_needed', 'charged', 'paid',
    'failed', 'canceled'
  ));

alter table public.orders drop constraint if exists orders_amount_refunded_check;
alter table public.orders drop constraint if exists orders_refund_status_check;
alter table public.retail_orders drop constraint if exists retail_orders_amount_refunded_check;
alter table public.retail_orders drop constraint if exists retail_orders_refund_status_check;
alter table public.retail_orders drop constraint if exists retail_orders_payment_status_check;
alter table public.shop_orders drop constraint if exists shop_orders_amount_refunded_check;
alter table public.shop_orders drop constraint if exists shop_orders_refund_status_check;
alter table public.shop_orders drop constraint if exists shop_orders_payment_status_check;

alter table public.orders drop column if exists amount_refunded, drop column if exists refund_status;
alter table public.retail_orders drop column if exists amount_refunded, drop column if exists refund_status, drop column if exists payment_status;
alter table public.shop_orders drop column if exists amount_refunded, drop column if exists refund_status, drop column if exists payment_status;
