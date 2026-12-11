-- A cart checkout inserted a new retail_orders row and created a PaymentIntent
-- with no idempotency key, so a double tap or a retry after a timeout charged
-- twice. The order id cannot be the key: it is created inside the request.
--
-- The client sends checkoutAttemptId (UUID v4) once per checkout and reuses
-- it on every retry. It is unique per user. The Stripe idempotency key is
-- cart-<user>-<attempt>, plus a suffix only after that PaymentIntent is
-- canceled. A malformed id is rejected and nothing is inserted.
--
-- Build 6 omits the id. claim_retail_checkout derives drv:<sha256> inside an
-- advisory lock from the user, the hashed cart, the route, and the last
-- terminal or expired order. The Stripe key is cart-<user>-<that id>.
-- REQUIRE_CHECKOUT_ATTEMPT_ID defaults off. Remove the compat path on
-- 2027-02-01. Each derived call inserts private.legacy_checkout_uses.
--
-- File order is 0013, then this 0014, then 0015. 0015 is not this migration.
-- Rollback: supabase/rollbacks/0014_cart_checkout_attempt.sql

alter table public.retail_orders
  add column if not exists checkout_attempt_id text,
  add column if not exists checkout_fingerprint text,
  add column if not exists checkout_pi_attempt integer not null default 1,
  add column if not exists checkout_nonce uuid;

-- An earlier draft of this migration used uuid. A legacy key is not a uuid.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'retail_orders'
      and column_name = 'checkout_attempt_id'
      and udt_name = 'uuid'
  ) then
    alter table public.retail_orders
      alter column checkout_attempt_id type text using checkout_attempt_id::text;
  end if;
end $$;

comment on column public.retail_orders.checkout_attempt_id is
  'Client UUID, or drv:<sha256> when the app omits checkoutAttemptId. Null on rows created before 0014.';

comment on column public.retail_orders.checkout_pi_attempt is
  'Suffix of the Stripe idempotency key after a canceled PaymentIntent. Stops at 3.';

-- A row already above the cap cannot take the check. Clamp, then constrain.
alter table public.retail_orders drop constraint if exists retail_orders_checkout_pi_attempt_cap;
update public.retail_orders
  set checkout_pi_attempt = 3
  where checkout_pi_attempt > 3;
alter table public.retail_orders add constraint retail_orders_checkout_pi_attempt_cap
  check (checkout_pi_attempt between 1 and 3);

create unique index if not exists retail_orders_user_checkout_attempt_uidx
  on public.retail_orders (user_id, checkout_attempt_id)
  where checkout_attempt_id is not null;

drop index if exists public.retail_orders_abandoned_pending_idx;
create index retail_orders_abandoned_pending_idx
  on public.retail_orders (created_at)
  where status = 'pending_payment'
    and (checkout_attempt_id is null or checkout_attempt_id like 'drv:%');

-- Clients cannot set the checkout key. Service role is the edge function.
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

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

drop function if exists public.claim_retail_checkout(uuid, uuid, text, integer, text, jsonb);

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
      and route_id is not distinct from v_route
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
      and route_id is not distinct from v_route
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
       or v_row.route_id is distinct from v_route then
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

create or replace function public.attach_retail_payment_intent(
  p_order uuid,
  p_user uuid,
  p_intent text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'retail checkout is service-role only' using errcode = '42501';
  end if;
  update public.retail_orders
    set stripe_payment_intent_id = p_intent
    where id = p_order
      and user_id = p_user
      and status = 'pending_payment'
      and (stripe_payment_intent_id is null or stripe_payment_intent_id = p_intent);
  return found;
end;
$$;

drop function if exists public.note_canceled_retail_payment(uuid, uuid, text);
drop function if exists public.note_canceled_retail_payment(uuid, uuid);

-- Clears the PaymentIntent only when it is still the one the caller canceled,
-- or when nothing is linked and checkout_pi_attempt is the attempt the caller
-- is rolling. A stale attempt leaves the row alone. The counter stops at 3,
-- and that refusal is terminal.
create function public.note_canceled_retail_payment(
  p_order uuid,
  p_user uuid,
  p_expected text,
  p_expected_attempt integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pi text;
  v_attempt integer;
  v_expected text := nullif(btrim(coalesce(p_expected, '')), '');
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'retail checkout is service-role only' using errcode = '42501';
  end if;
  if v_expected is null or p_expected_attempt is null or p_expected_attempt < 1 then
    return jsonb_build_object('cleared', false, 'payment_intent_id', null, 'pi_attempt', 0, 'terminal', false);
  end if;

  select stripe_payment_intent_id, checkout_pi_attempt
    into v_pi, v_attempt
  from public.retail_orders
  where id = p_order
    and user_id = p_user
    and status = 'pending_payment'
  for update;
  if not found or v_attempt >= 3 then
    return jsonb_build_object(
      'cleared', false,
      'payment_intent_id', v_pi,
      'pi_attempt', coalesce(v_attempt, 0),
      'terminal', v_attempt is not null and v_attempt >= 3
    );
  end if;

  -- Equality is the live PaymentIntent the caller saw canceled.
  -- A null id clears only for the attempt the caller is rolling, including
  -- attempt 2 or 3 when that PaymentIntent was never linked.
  if v_pi is distinct from v_expected
     and not (v_pi is null and v_attempt = p_expected_attempt) then
    return jsonb_build_object(
      'cleared', false,
      'payment_intent_id', v_pi,
      'pi_attempt', v_attempt,
      'terminal', false
    );
  end if;

  update public.retail_orders
    set checkout_pi_attempt = checkout_pi_attempt + 1,
        stripe_payment_intent_id = null
    where id = p_order
      and checkout_pi_attempt = v_attempt
      and stripe_payment_intent_id is not distinct from v_pi
    returning checkout_pi_attempt into v_attempt;
  if not found then
    select stripe_payment_intent_id, checkout_pi_attempt
      into v_pi, v_attempt
    from public.retail_orders
    where id = p_order;
    return jsonb_build_object(
      'cleared', false,
      'payment_intent_id', v_pi,
      'pi_attempt', coalesce(v_attempt, 0),
      'terminal', coalesce(v_attempt, 0) >= 3
    );
  end if;
  return jsonb_build_object('cleared', true, 'payment_intent_id', null, 'pi_attempt', v_attempt, 'terminal', false);
end;
$$;

create schema if not exists private;

create table if not exists private.legacy_checkout_uses (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid not null,
  attempt_id text not null
);

comment on table private.legacy_checkout_uses is
  'One row per build-6 cart checkout that omitted checkoutAttemptId. Empty means those apps are gone.';

alter table private.legacy_checkout_uses enable row level security;
revoke all on table private.legacy_checkout_uses from public, anon, authenticated;
grant select, insert on table private.legacy_checkout_uses to service_role;

create or replace function public.note_legacy_checkout(p_user uuid, p_attempt text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') then
    raise exception 'retail checkout is service-role only' using errcode = '42501';
  end if;
  if p_user is null or p_attempt is null or btrim(p_attempt) = '' then
    return;
  end if;
  insert into private.legacy_checkout_uses (user_id, attempt_id)
  values (p_user, left(btrim(p_attempt), 80));
end;
$$;

revoke all on function public.claim_retail_checkout(uuid, text, text, integer, text, jsonb) from public, anon, authenticated;
revoke all on function public.attach_retail_payment_intent(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.note_canceled_retail_payment(uuid, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.note_legacy_checkout(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_retail_checkout(uuid, text, text, integer, text, jsonb) to service_role;
grant execute on function public.attach_retail_payment_intent(uuid, uuid, text) to service_role;
grant execute on function public.note_canceled_retail_payment(uuid, uuid, text, integer) to service_role;
grant execute on function public.note_legacy_checkout(uuid, text) to service_role;
