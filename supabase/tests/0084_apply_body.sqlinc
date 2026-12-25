-- Record Stripe refunds on laundry, cart, and store orders.
--
-- Main ends at 0070. Open PRs hold 0071-0083. This file is 0084 for now.
-- The CTO is folding the routing stack into a single Routing 1.0 PR starting
-- at 0071 that merges first, then #158. This migration will be renumbered to
-- come right after them at merge time. 0071-0083 are reserved so this
-- checkout can apply while those files are still only on the other open PRs.
--
-- A dashboard refund never reached the app: stripe-webhook did not subscribe
-- to charge.refunded, and a refunded laundry or cart order stayed paid.
-- Totals come from Stripe's cumulative charge.amount_refunded, so a replay
-- or an out-of-order delivery writes the same cents. Bookings stay as they
-- are: stage, retail status, and shop state are not rolled back.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0084_stripe_charge_refunded.sql

alter table public.orders
  add column if not exists amount_refunded integer not null default 0,
  add column if not exists refund_status text not null default 'none';

alter table public.retail_orders
  add column if not exists amount_refunded integer not null default 0,
  add column if not exists refund_status text not null default 'none',
  add column if not exists payment_status text not null default 'unpaid';

alter table public.shop_orders
  add column if not exists amount_refunded integer not null default 0,
  add column if not exists refund_status text not null default 'none',
  add column if not exists payment_status text not null default 'unpaid';

-- Paid cart and store rows keep their fulfillment state. payment_status is the
-- paid signal a refund moves, the same way laundry uses orders.payment_status.
update public.retail_orders
  set payment_status = 'paid'
  where payment_status = 'unpaid'
    and status in ('paid', 'out_for_delivery', 'delivered');

update public.shop_orders o
  set payment_status = 'paid'
  where o.payment_status = 'unpaid'
    and exists (
      select 1 from private.shop_payments p
      where p.order_id = o.id and p.status = 'captured'
    );

alter table public.orders drop constraint if exists orders_amount_refunded_check;
alter table public.orders add constraint orders_amount_refunded_check
  check (amount_refunded >= 0);
alter table public.orders drop constraint if exists orders_refund_status_check;
alter table public.orders add constraint orders_refund_status_check
  check (refund_status in ('none', 'partial', 'full'));

alter table public.retail_orders drop constraint if exists retail_orders_amount_refunded_check;
alter table public.retail_orders add constraint retail_orders_amount_refunded_check
  check (amount_refunded >= 0);
alter table public.retail_orders drop constraint if exists retail_orders_refund_status_check;
alter table public.retail_orders add constraint retail_orders_refund_status_check
  check (refund_status in ('none', 'partial', 'full'));
alter table public.retail_orders drop constraint if exists retail_orders_payment_status_check;
alter table public.retail_orders add constraint retail_orders_payment_status_check
  check (payment_status in ('unpaid', 'paid', 'partially_refunded', 'refunded'));

alter table public.shop_orders drop constraint if exists shop_orders_amount_refunded_check;
alter table public.shop_orders add constraint shop_orders_amount_refunded_check
  check (amount_refunded >= 0);
alter table public.shop_orders drop constraint if exists shop_orders_refund_status_check;
alter table public.shop_orders add constraint shop_orders_refund_status_check
  check (refund_status in ('none', 'partial', 'full'));
alter table public.shop_orders drop constraint if exists shop_orders_payment_status_check;
alter table public.shop_orders add constraint shop_orders_payment_status_check
  check (payment_status in ('unpaid', 'paid', 'partially_refunded', 'refunded'));

comment on column public.orders.amount_refunded is
  'Stripe charge.amount_refunded in cents. Written only by record_order_refund.';
comment on column public.orders.refund_status is
  'none, partial, or full. Customers can read their own row. Clients cannot write it.';
comment on column public.retail_orders.amount_refunded is
  'Stripe charge.amount_refunded in cents. Written only by record_order_refund.';
comment on column public.retail_orders.refund_status is
  'none, partial, or full. Customers can read their own row. Clients cannot write it.';
comment on column public.retail_orders.payment_status is
  'paid, partially_refunded, or refunded. Fulfillment status stays. Clients cannot write it.';
comment on column public.shop_orders.amount_refunded is
  'Stripe charge.amount_refunded in cents. Written only by record_order_refund.';
comment on column public.shop_orders.refund_status is
  'none, partial, or full. Customers can read their own row. Clients cannot write it.';
comment on column public.shop_orders.payment_status is
  'paid, partially_refunded, or refunded. Shop state stays. Clients cannot write it.';

alter table public.orders drop constraint if exists orders_payment_status_check;
alter table public.orders add constraint orders_payment_status_check
  check (payment_status in (
    'unpaid', 'none', 'method_saved', 'charging', 'processing',
    'authentication_required', 'payment_needed', 'charged', 'paid',
    'failed', 'canceled', 'partially_refunded', 'refunded'
  ));

comment on column public.orders.payment_status is
  'Owner-readable laundry payment signal, keyed by orders.id. New success writes paid. charged remains valid for rows settled earlier. A refund writes partially_refunded or refunded. A failed or canceled refund can return the row to paid. The orders_protect_payment trigger rejects authenticated and anon updates, including the owner, a driver, and WashHQ.';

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
    new.amount_refunded := 0;
    new.refund_status := 'none';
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
  new.amount_refunded := old.amount_refunded;
  new.refund_status := old.refund_status;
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
    new.amount_refunded := 0;
    new.refund_status := 'none';
    new.payment_status := 'unpaid';
    return new;
  end if;

  new.subtotal_cents := old.subtotal_cents;
  new.stripe_payment_intent_id := old.stripe_payment_intent_id;
  new.user_id := old.user_id;
  new.checkout_attempt_id := old.checkout_attempt_id;
  new.checkout_fingerprint := old.checkout_fingerprint;
  new.checkout_pi_attempt := old.checkout_pi_attempt;
  new.checkout_nonce := old.checkout_nonce;
  new.amount_refunded := old.amount_refunded;
  new.refund_status := old.refund_status;
  new.payment_status := old.payment_status;
  if new.status = 'paid' and old.status is distinct from 'paid' then
    new.status := old.status;
  end if;
  if old.status in ('paid', 'out_for_delivery', 'delivered') and new.status = 'pending_payment' then
    new.status := old.status;
  end if;
  return new;
end;
$$;

-- A succeeded replay must not move a refunded order back to paid.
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
      and payment_status not in ('partially_refunded', 'refunded')
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);

  return pg_catalog.jsonb_build_object('applied', true, 'payments', n);
end;
$$;

-- A cart that becomes paid after this migration gets the same paid signal.
create or replace function public.retail_paid_sets_payment_status()
returns trigger
language plpgsql
as $$
begin
  if new.status in ('paid', 'out_for_delivery', 'delivered')
     and new.payment_status = 'unpaid' then
    new.payment_status := 'paid';
  end if;
  return new;
end;
$$;

drop trigger if exists retail_orders_paid_payment_status on public.retail_orders;
create trigger retail_orders_paid_payment_status
  before insert or update of status, payment_status on public.retail_orders
  for each row execute procedure public.retail_paid_sets_payment_status();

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
  update public.shop_orders
    set payment_status = 'paid'
    where id = o.id
      and payment_status = 'unpaid';
end;
$$;

create or replace function public.record_order_refund(
  p_intent text,
  p_amount_refunded integer,
  p_charge_amount integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_intent text := left(btrim(coalesce(p_intent, '')), 255);
  v_refunded integer := p_amount_refunded;
  v_charge integer := p_charge_amount;
  v_status text;
  v_laundry public.orders%rowtype;
  v_retail public.retail_orders%rowtype;
  v_shop public.shop_orders%rowtype;
  v_pay private.shop_payments%rowtype;
  v_next_payment text;
  v_paid_like boolean;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'order refunds are service-role only' using errcode = '42501';
  end if;
  if v_intent = '' or v_refunded is null or v_charge is null or v_refunded < 0 or v_charge <= 0 then
    raise exception 'refund totals require an intent and a positive charge' using errcode = '22023';
  end if;
  if v_refunded > v_charge then
    return jsonb_build_object(
      'outcome', 'over_refund',
      'intent', v_intent,
      'amount_refunded', v_refunded,
      'charge_amount', v_charge
    );
  end if;

  v_status := case
    when v_refunded = 0 then 'none'
    when v_refunded = v_charge then 'full'
    else 'partial'
  end;

  select * into v_laundry
    from public.orders
    where stripe_payment_intent_id = v_intent
    for update;
  if found then
    if v_laundry.paid is not true
       and v_laundry.payment_status not in ('paid', 'charged', 'partially_refunded', 'refunded') then
      return jsonb_build_object(
        'outcome', 'illegal',
        'kind', 'laundry',
        'order_id', v_laundry.id,
        'payment_status', v_laundry.payment_status
      );
    end if;
    v_next_payment := case
      when v_status = 'full' then 'refunded'
      when v_status = 'partial' then 'partially_refunded'
      when v_laundry.payment_status = 'charged' then 'charged'
      else 'paid'
    end;
    -- paid/charged -> partially_refunded/refunded, and the reverse when a refund fails.
    -- Stage and booking stay as they are.
    if v_laundry.payment_status in ('paid', 'charged')
       and v_next_payment not in ('paid', 'charged', 'partially_refunded', 'refunded') then
      return jsonb_build_object('outcome', 'illegal', 'kind', 'laundry', 'order_id', v_laundry.id);
    end if;
    if v_laundry.payment_status = 'partially_refunded'
       and v_next_payment not in ('paid', 'charged', 'partially_refunded', 'refunded') then
      return jsonb_build_object('outcome', 'illegal', 'kind', 'laundry', 'order_id', v_laundry.id);
    end if;
    if v_laundry.payment_status = 'refunded'
       and v_next_payment not in ('paid', 'charged', 'partially_refunded', 'refunded') then
      return jsonb_build_object('outcome', 'illegal', 'kind', 'laundry', 'order_id', v_laundry.id);
    end if;
    update public.orders
      set amount_refunded = v_refunded,
          refund_status = v_status,
          payment_status = v_next_payment
      where id = v_laundry.id;
    return jsonb_build_object(
      'outcome', 'applied',
      'kind', 'laundry',
      'order_id', v_laundry.id,
      'amount_refunded', v_refunded,
      'refund_status', v_status,
      'payment_status', v_next_payment
    );
  end if;

  select * into v_retail
    from public.retail_orders
    where stripe_payment_intent_id = v_intent
    for update;
  if found then
    v_paid_like := v_retail.payment_status in ('paid', 'partially_refunded', 'refunded')
      or v_retail.status in ('paid', 'out_for_delivery', 'delivered');
    if not v_paid_like then
      return jsonb_build_object(
        'outcome', 'illegal',
        'kind', 'cart',
        'order_id', v_retail.id,
        'status', v_retail.status,
        'payment_status', v_retail.payment_status
      );
    end if;
    v_next_payment := case
      when v_status = 'full' then 'refunded'
      when v_status = 'partial' then 'partially_refunded'
      else 'paid'
    end;
    -- paid -> partially_refunded/refunded, and the reverse when a refund fails.
    -- Fulfillment status stays. A refund does not cancel the cart booking.
    if v_retail.payment_status in ('paid', 'partially_refunded', 'refunded', 'unpaid')
       and v_next_payment not in ('paid', 'partially_refunded', 'refunded') then
      return jsonb_build_object('outcome', 'illegal', 'kind', 'cart', 'order_id', v_retail.id);
    end if;
    update public.retail_orders
      set amount_refunded = v_refunded,
          refund_status = v_status,
          payment_status = v_next_payment
      where id = v_retail.id;
    return jsonb_build_object(
      'outcome', 'applied',
      'kind', 'cart',
      'order_id', v_retail.id,
      'amount_refunded', v_refunded,
      'refund_status', v_status,
      'payment_status', v_next_payment,
      'status', v_retail.status
    );
  end if;

  select * into v_pay
    from private.shop_payments
    where stripe_payment_intent_id = v_intent
    for update;
  if found then
    select * into v_shop from public.shop_orders where id = v_pay.order_id for update;
    if v_pay.status is distinct from 'captured'
       and v_shop.payment_status not in ('paid', 'partially_refunded', 'refunded') then
      return jsonb_build_object(
        'outcome', 'illegal',
        'kind', 'shop',
        'order_id', v_shop.id,
        'payment_status', v_shop.payment_status
      );
    end if;
    v_next_payment := case
      when v_status = 'full' then 'refunded'
      when v_status = 'partial' then 'partially_refunded'
      else 'paid'
    end;
    -- Shop state stays. A refund does not cancel the store booking.
    update public.shop_orders
      set amount_refunded = v_refunded,
          refund_status = v_status,
          payment_status = v_next_payment
      where id = v_shop.id;
    return jsonb_build_object(
      'outcome', 'applied',
      'kind', 'shop',
      'order_id', v_shop.id,
      'amount_refunded', v_refunded,
      'refund_status', v_status,
      'payment_status', v_next_payment,
      'state', v_shop.state
    );
  end if;

  return jsonb_build_object('outcome', 'unknown', 'intent', v_intent);
end;
$$;

revoke all on function public.record_order_refund(text, integer, integer) from public, anon, authenticated;
grant execute on function public.record_order_refund(text, integer, integer) to service_role;
