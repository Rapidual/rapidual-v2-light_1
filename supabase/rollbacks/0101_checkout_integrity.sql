-- Undoes 0101. Restores the 0016 laundry claim and the 0080 cart claim.
-- Promo redemption rows go with the table.

drop trigger if exists orders_promo_redemption on public.orders;
drop function if exists public.enforce_promo_redemption();
drop table if exists private.promo_redemptions;
drop function if exists public.quote_laundry_charge(integer, text);
drop function if exists private.laundry_credit_cents(text);
drop function if exists private.bag_tier_cents(integer);

create or replace function public.claim_laundry_payment(p_order uuid, p_amount integer, p_bags integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.orders%rowtype;
  existing public.payments%rowtype;
  new_id uuid;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry payments are service-role only' using errcode = '42501';
  end if;

  select * into v from public.orders where id = p_order for update;
  if not found then
    return jsonb_build_object('action', 'missing');
  end if;
  if v.paid is true or v.payment_status = 'charged' then
    return jsonb_build_object(
      'action', 'already_paid',
      'payment_intent_id', v.stripe_payment_intent_id
    );
  end if;

  update public.payments
    set status = 'canceled',
        failure_reason = 'abandoned_before_intent',
        finished_at = now()
    where order_id = p_order
      and status = 'processing'
      and stripe_payment_intent_id is null
      and created_at < now() - interval '2 minutes';

  select * into existing
  from public.payments
  where order_id = p_order
    and status in ('processing', 'succeeded')
  order by created_at desc
  limit 1
  for update;

  if found then
    return jsonb_build_object(
      'action', case when existing.status = 'succeeded' then 'already_paid' else 'in_flight' end,
      'payment_id', existing.id,
      'payment_intent_id', existing.stripe_payment_intent_id,
      'bag_count', existing.bag_count
    );
  end if;

  begin
    insert into public.payments (order_id, status, amount_cents, bag_count)
    values (p_order, 'processing', p_amount, p_bags)
    returning id into new_id;
  exception
    when unique_violation then
      select * into existing
      from public.payments
      where order_id = p_order
        and status in ('processing', 'succeeded')
      order by created_at desc
      limit 1;
      return jsonb_build_object(
        'action', case when existing.status = 'succeeded' then 'already_paid' else 'in_flight' end,
        'payment_id', existing.id,
        'payment_intent_id', existing.stripe_payment_intent_id,
        'bag_count', existing.bag_count
      );
  end;

  return jsonb_build_object('action', 'claimed', 'payment_id', new_id);
end;
$$;

create or replace function public.claim_retail_checkout(
  p_user uuid,
  p_attempt text,
  p_route text,
  p_subtotal integer,
  p_fingerprint text,
  p_items jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_row public.retail_orders%rowtype;
  v_sum bigint := 0;
  v_count int := 0;
  v_item record;
  v_route text;
  v_fp text;
  v_gen text;
  v_prev uuid;
  v_nonce uuid;
  v_found boolean := false;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'retail checkout is service-role only' using errcode = '42501';
  end if;
  if p_user is null or p_fingerprint is null or btrim(p_fingerprint) = '' then
    return jsonb_build_object('outcome', 'invalid');
  end if;
  if p_subtotal is null or p_subtotal < 50 or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('outcome', 'invalid');
  end if;
  v_route := nullif(btrim(coalesce(p_route, '')), '');
  if v_route is not null and not exists (select 1 from public.routes where id = v_route) then
    return jsonb_build_object('outcome', 'route_invalid');
  end if;
  -- Hash the full canonical string. Do not truncate it first.
  v_fp := encode(extensions.digest(convert_to(p_fingerprint, 'UTF8'), 'sha256'), 'hex');

  for v_item in
    select * from jsonb_to_recordset(p_items) as x(
      product_id text, retailer_id text, name text, qty int, unit_price_cents int
    )
  loop
    v_count := v_count + 1;
    if v_count > 40
       or v_item.product_id is null or btrim(v_item.product_id) = ''
       or v_item.qty is null or v_item.qty < 1 or v_item.qty > 99
       or v_item.unit_price_cents is null or v_item.unit_price_cents < 0 then
      return jsonb_build_object('outcome', 'invalid');
    end if;
    v_sum := v_sum + v_item.qty::bigint * v_item.unit_price_cents::bigint;
  end loop;
  if v_count = 0 or v_sum <> p_subtotal then
    return jsonb_build_object('outcome', 'invalid');
  end if;

  if p_attempt is null or btrim(p_attempt) = '' then
    -- Generation is resolved here, under the user lock. No time bucket outside.
    perform pg_advisory_xact_lock(hashtextextended('drv-checkout:' || p_user::text, 0));
    select * into v_row
    from public.retail_orders
    where user_id = p_user
      and checkout_fingerprint = v_fp
      and (v_route is null or route_id = v_route)
      and checkout_attempt_id like 'drv:%'
      and status = 'pending_payment'
      and created_at > now() - interval '30 minutes'
    order by created_at desc
    limit 1
    for update;
    v_found := found;

    if v_found then
      if v_row.subtotal_cents is distinct from p_subtotal then
        return jsonb_build_object('outcome', 'conflict', 'order_id', v_row.id);
      end if;
      insert into private.legacy_checkout_uses (user_id, attempt_id)
      values (p_user, v_row.checkout_attempt_id);
      return jsonb_build_object(
        'outcome', 'existing',
        'order_id', v_row.id,
        'status', v_row.status,
        'subtotal_cents', v_row.subtotal_cents,
        'stripe_payment_intent_id', v_row.stripe_payment_intent_id,
        'checkout_pi_attempt', v_row.checkout_pi_attempt,
        'attempt_id', v_row.checkout_attempt_id,
        'route_id', v_row.route_id
      );
    end if;

    select id into v_prev
    from public.retail_orders
    where user_id = p_user
      and checkout_fingerprint = v_fp
      and (v_route is null or route_id = v_route)
      and checkout_attempt_id like 'drv:%'
    order by created_at desc
    limit 1;
    v_gen := coalesce(v_prev::text, '0');
    v_nonce := gen_random_uuid();
    p_attempt := 'drv:' || encode(extensions.digest(convert_to(
      p_user::text || '|' || v_fp || '|' || coalesce(v_route, '') || '|' || v_gen || '|' || v_nonce::text,
      'UTF8'
    ), 'sha256'), 'hex');
    insert into private.legacy_checkout_uses (user_id, attempt_id)
    values (p_user, p_attempt);
  elsif lower(p_attempt) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return jsonb_build_object('outcome', 'invalid');
  else
    p_attempt := lower(p_attempt);
  end if;

  insert into public.retail_orders (
    user_id, route_id, subtotal_cents, checkout_attempt_id, checkout_fingerprint, checkout_pi_attempt, checkout_nonce
  )
  values (
    p_user, v_route, p_subtotal, p_attempt, v_fp, 1, v_nonce
  )
  on conflict (user_id, checkout_attempt_id) where checkout_attempt_id is not null
  do nothing
  returning id into v_id;

  if v_id is null then
    select * into v_row
    from public.retail_orders
    where user_id = p_user and checkout_attempt_id = p_attempt
    for update;
    if not found then
      return jsonb_build_object('outcome', 'invalid');
    end if;
    if v_row.subtotal_cents is distinct from p_subtotal
       or v_row.checkout_fingerprint is distinct from v_fp
       or (v_route is not null and v_row.route_id is distinct from v_route) then
      return jsonb_build_object('outcome', 'conflict', 'order_id', v_row.id, 'attempt_id', v_row.checkout_attempt_id);
    end if;
    return jsonb_build_object(
      'outcome', 'existing',
      'order_id', v_row.id,
      'status', v_row.status,
      'subtotal_cents', v_row.subtotal_cents,
      'stripe_payment_intent_id', v_row.stripe_payment_intent_id,
      'checkout_pi_attempt', v_row.checkout_pi_attempt,
      'attempt_id', v_row.checkout_attempt_id,
      'route_id', v_row.route_id
    );
  end if;

  insert into public.retail_order_items (
    retail_order_id, retailer_id, product_id, name, qty, unit_price_cents
  )
  select
    v_id,
    left(x.retailer_id, 80),
    left(x.product_id, 80),
    left(coalesce(x.name, x.product_id), 200),
    x.qty,
    x.unit_price_cents
  from jsonb_to_recordset(p_items) as x(
    product_id text, retailer_id text, name text, qty int, unit_price_cents int
  );

  return jsonb_build_object(
    'outcome', 'created',
    'order_id', v_id,
    'status', 'pending_payment',
    'subtotal_cents', p_subtotal,
    'stripe_payment_intent_id', null,
    'checkout_pi_attempt', 1,
    'attempt_id', p_attempt,
    'route_id', v_route
  );
end;
$$;

drop function if exists public.checkout_integrity();
delete from public.app_settings where key = 'checkout_integrity';
