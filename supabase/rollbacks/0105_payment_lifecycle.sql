-- Rolls back 0105. Existing hold, capture, care, and refund rows stay.

drop trigger if exists shop_refunds_payment_lifecycle on private.shop_refunds;
drop trigger if exists shop_payments_payment_lifecycle on private.shop_payments;
drop trigger if exists job_charges_payment_lifecycle on public.job_charges;
drop trigger if exists order_refunds_payment_lifecycle_retry on private.order_refunds;
drop trigger if exists order_refunds_payment_lifecycle on private.order_refunds;
drop trigger if exists claims_payment_lifecycle on public.claims;

drop function if exists private.guard_shop_refund();
drop function if exists private.guard_shop_capture();
drop function if exists private.guard_job_capture();
drop function if exists private.guard_refund_retry();
drop function if exists private.guard_damage_refund();
drop function if exists private.care_clock(uuid);
drop table if exists private.job_charge_refunds;

-- Restore refund recording from 0090.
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
drop function if exists private.guard_care_claim();
drop function if exists public.record_refund_webhook(text, text, text, jsonb);
drop function if exists private.note_lifecycle(text, uuid, text, text, integer, integer, text, jsonb);
drop table if exists private.payment_lifecycle_events;
drop function if exists public.capture_within_hold(integer, integer);
drop function if exists public.damage_within_cap(integer, integer);
drop function if exists public.care_window_open(timestamptz, timestamptz);
drop function if exists public.payment_lifecycle();
delete from public.app_settings where key = 'payment_lifecycle';
