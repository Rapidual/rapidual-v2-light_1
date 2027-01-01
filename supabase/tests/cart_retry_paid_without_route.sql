-- pgTAP for the cart retry already on main in 0080. Local database only.
-- A paid 1.0 retry omits route_id. The server filled the route on the first
-- insert. The retry must return the same paid order and PaymentIntent.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

create function public.claim_paid_retry(p_attempt text, p_qty int default 2) returns jsonb language sql as $$
  select public.claim_retail_checkout(
    public.t_user(1), p_attempt, null, 348 * p_qty, 'wm1:' || p_qty || ':348',
    jsonb_build_array(jsonb_build_object(
      'product_id', 'wm1', 'retailer_id', 'walmart', 'name', 'Milk',
      'qty', p_qty, 'unit_price_cents', 348
    ))
  )
$$;

create temp table seen (order_id uuid);

insert into seen
select (public.claim_paid_retry('22222222-2222-4222-8222-222222222222') ->> 'order_id')::uuid;

select isnt(
  (select route_id from public.retail_orders where id = (select order_id from seen)),
  null,
  'the first checkout fills the route the app omitted'
);

update public.retail_orders
  set status = 'paid', stripe_payment_intent_id = 'pi_cart_paid_retry'
  where id = (select order_id from seen);

select is(
  public.claim_paid_retry('22222222-2222-4222-8222-222222222222') ->> 'outcome',
  'existing',
  'a paid retry without route_id is the same checkout'
);
select is(
  public.claim_paid_retry('22222222-2222-4222-8222-222222222222') ->> 'order_id',
  (select order_id::text from seen),
  'the paid retry returns the same order'
);
select is(
  public.claim_paid_retry('22222222-2222-4222-8222-222222222222') ->> 'stripe_payment_intent_id',
  'pi_cart_paid_retry',
  'the paid retry returns the same PaymentIntent'
);
select is(
  public.claim_paid_retry('22222222-2222-4222-8222-222222222222') ->> 'status',
  'paid',
  'the paid retry returns the same status'
);
select is(
  (select count(*)::int from public.retail_orders where user_id = public.t_user(1)),
  1,
  'the paid retry does not insert a second order'
);
select is(
  public.claim_paid_retry('22222222-2222-4222-8222-222222222222', 1) ->> 'outcome',
  'conflict',
  'a different cart under the same key is refused and creates no order'
);
select is(
  (select count(*)::int from public.retail_orders where user_id = public.t_user(1)),
  1,
  'the refused retry leaves the one paid order'
);

select * from finish();
rollback;
