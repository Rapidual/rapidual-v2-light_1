-- Server-side checkout and pricing integrity. Off until checkout_integrity.enabled is true.
--
-- Main ends at 0093. 0094 and 0095 are held by #187 and #188. 0096 through 0098 and 0100 are held for Routing 3.0. 0099 is held by #189. This file is 0101.
--
-- While the switch is off, claim_laundry_payment and claim_retail_checkout keep the
-- 0016 and 0080 bodies, and promo redemption stays the 0087 trigger. Turning the
-- switch on makes Postgres recompute the laundry ladder and the retail catalog,
-- and records each promo redemption under a unique (user, code) row so two
-- concurrent bookings cannot both keep the code.
--
-- Safe to run twice.
-- Rollback: supabase/rollbacks/0101_checkout_integrity.sql

insert into public.app_settings (key, value) values
  ('checkout_integrity', '{"enabled": false}')
on conflict (key) do nothing;

create or replace function public.checkout_integrity()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'checkout_integrity'), false);
$$;

revoke all on function public.checkout_integrity() from public, anon;
grant execute on function public.checkout_integrity() to authenticated, service_role;

-- Same ladder as packages/utils/src/ladder.ts. 1 → 700, 5+ → 500. Every bag uses the tier.
create or replace function private.bag_tier_cents(p_bags integer)
returns integer
language sql
immutable
as $$
  select case
    when p_bags is null or p_bags < 1 then 0
    else greatest(500, 700 - 50 * (p_bags - 1))
  end;
$$;

create or replace function private.laundry_credit_cents(p_code text)
returns integer
language sql
immutable
as $$
  select case
    when p_code ~ '^CR[0-9]{3,4}-[A-Z0-9]{6}$'
     and substring(p_code from 3 for (case when p_code ~ '^CR[0-9]{4}-' then 4 else 3 end))::integer between 100 and 2500
    then substring(p_code from 3 for (case when p_code ~ '^CR[0-9]{4}-' then 4 else 3 end))::integer
    else null
  end;
$$;

-- Server quote. Promo codes stay in the database, same allow-list as billing.ts.
create or replace function public.quote_laundry_charge(p_bags integer, p_promo text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  n integer := greatest(0, coalesce(p_bags, 0));
  tier integer := case when n > 0 then private.bag_tier_cents(n) else 0 end;
  subtotal integer := case when n > 0 then n * tier else 0 end;
  code text := nullif(upper(btrim(coalesce(p_promo, ''))), '');
  credit integer;
  discount integer := 0;
  kept text := null;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'laundry quotes are service-role only' using errcode = '42501';
  end if;
  credit := private.laundry_credit_cents(code);
  if credit is not null then
    discount := least(credit, greatest(0, subtotal - 50));
    kept := code;
  elsif code = 'WELCOME15' or code = 'RAPID15' then
    discount := round(subtotal * 15 / 100.0);
    kept := code;
  elsif code = 'FREEDEL' then
    discount := least(subtotal, 500);
    kept := code;
  end if;
  return jsonb_build_object(
    'bags', n,
    'tier_cents', tier,
    'subtotal_cents', subtotal,
    'discount_cents', discount,
    'amount_cents', subtotal - discount,
    'promo_code', kept
  );
end;
$$;

revoke all on function public.quote_laundry_charge(integer, text) from public, anon, authenticated;
grant execute on function public.quote_laundry_charge(integer, text) to service_role;
revoke all on function private.bag_tier_cents(integer) from public, anon, authenticated;
revoke all on function private.laundry_credit_cents(text) from public, anon, authenticated;

create table if not exists private.promo_redemptions (
  user_id uuid not null,
  promo_code text not null,
  order_id uuid not null references public.orders (id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  primary key (user_id, promo_code)
);

comment on table private.promo_redemptions is
  'One row per customer and promo code while checkout_integrity is on. Deleted with the order, so a canceled pickup frees the code.';

insert into private.promo_redemptions (user_id, promo_code, order_id)
select distinct on (o.user_id, o.promo_code) o.user_id, o.promo_code, o.id
from public.orders o
where o.promo_code is not null and o.user_id is not null
order by o.user_id, o.promo_code, o.created_at, o.id
on conflict (user_id, promo_code) do nothing;

create or replace function public.enforce_promo_redemption()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from private.promo_redemptions where order_id = old.id;
    return old;
  end if;
  if not public.checkout_integrity() then
    return new;
  end if;
  if tg_op = 'UPDATE' and (new.promo_code is not distinct from old.promo_code) and (new.user_id is not distinct from old.user_id) then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    delete from private.promo_redemptions where order_id = old.id and (promo_code is distinct from new.promo_code or user_id is distinct from new.user_id);
  end if;
  if new.promo_code is null or new.user_id is null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('promo-redeem:' || new.user_id::text || ':' || new.promo_code, 0));
  begin
    insert into private.promo_redemptions (user_id, promo_code, order_id)
    values (new.user_id, new.promo_code, new.id);
  exception
    when unique_violation then
      raise exception 'You already used that code.' using hint = 'promo_used';
  end;
  return new;
end;
$$;

revoke all on function public.enforce_promo_redemption() from public, anon, authenticated;

drop trigger if exists orders_promo_redemption on public.orders;
create trigger orders_promo_redemption
  after insert or delete or update of promo_code, user_id on public.orders
  for each row execute function public.enforce_promo_redemption();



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
  v_quote jsonb;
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

  -- checkout_integrity on: the claimed cents must be the server ladder for this bag count and promo.
  if public.checkout_integrity() then
    v_quote := public.quote_laundry_charge(p_bags, v.promo_code);
    if p_amount is distinct from (v_quote ->> 'amount_cents')::integer then
      return jsonb_build_object(
        'action', 'price_mismatch',
        'amount_cents', (v_quote ->> 'amount_cents')::integer
      );
    end if;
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
  v_catalog_cents int;
  v_catalog_retailer text;
  v_catalog_active boolean;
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

  -- checkout_integrity on: catalog prices win. A caller total that does not
  -- match retail_products is refused, even when the lines add up.
  if public.checkout_integrity() then
    v_sum := 0;
    v_count := 0;
    for v_item in
      select * from jsonb_to_recordset(p_items) as x(
        product_id text, retailer_id text, name text, qty int, unit_price_cents int
      )
    loop
      v_count := v_count + 1;
      select p.unit_price_cents, p.retailer_id, p.active
        into v_catalog_cents, v_catalog_retailer, v_catalog_active
      from public.retail_products p
      where p.id = v_item.product_id;
      if not found
         or v_catalog_active is not true
         or v_catalog_cents is distinct from v_item.unit_price_cents
         or (v_item.retailer_id is not null and btrim(v_item.retailer_id) <> '' and v_catalog_retailer is distinct from v_item.retailer_id) then
        return jsonb_build_object('outcome', 'invalid');
      end if;
      v_sum := v_sum + v_item.qty::bigint * v_catalog_cents::bigint;
    end loop;
    if v_count = 0 or v_sum <> p_subtotal then
      return jsonb_build_object('outcome', 'invalid');
    end if;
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
