-- pgTAP for migration 0082. Local database only.
-- A 1.0 retry omits route_id. The service-area trigger fills it. The retry
-- must reuse the same order, including after that order is paid.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

create function public.claim_cart(
  p_attempt text,
  p_route text default null,
  p_qty int default 2
) returns jsonb language sql as $$
  select public.claim_retail_checkout(
    public.t_user(1),
    p_attempt,
    p_route,
    348 * p_qty,
    'wm1:' || p_qty || ':348',
    jsonb_build_array(jsonb_build_object(
      'product_id', 'wm1', 'retailer_id', 'walmart', 'name', 'Milk',
      'qty', p_qty, 'unit_price_cents', 348
    ))
  )
$$;

create function public.cart_orders() returns int language sql as $$
  select count(*)::int from public.retail_orders where user_id = public.t_user(1)
$$;

create temp table seen (
  order_id uuid,
  payment_intent_id text,
  status text
);

insert into seen (order_id, status)
select (public.claim_cart('11111111-1111-4111-8111-111111111111') ->> 'order_id')::uuid, 'pending_payment';

select isnt(
  (select route_id from public.retail_orders where id = (select order_id from seen)),
  null,
  'the server fills route_id when the 1.0 app omits it'
);
select is(
  (select route_id from public.retail_orders where id = (select order_id from seen)),
  'oc-newport-coast',
  'the filled route is the one on the member address'
);

select is(
  public.claim_cart('11111111-1111-4111-8111-111111111111') ->> 'outcome',
  'existing',
  'a 1.0 retry without route_id is the same checkout'
);
select is(
  public.claim_cart('11111111-1111-4111-8111-111111111111') ->> 'order_id',
  (select order_id::text from seen),
  'and the same order'
);
select is(public.cart_orders(), 1, 'the retry does not insert a second order');

select is(
  public.claim_cart('11111111-1111-4111-8111-111111111111', p_qty => 1) ->> 'outcome',
  'conflict',
  'a different cart under the same key is still refused'
);
select is(
  public.claim_cart(
    '11111111-1111-4111-8111-111111111111',
    (select id from public.routes where id <> 'oc-newport-coast' order by id limit 1)
  ) ->> 'outcome',
  'conflict',
  'a retry that sends a different route is still refused'
);

update public.retail_orders
  set status = 'paid',
      stripe_payment_intent_id = 'pi_cart_retry_1'
  where id = (select order_id from seen);
update seen set payment_intent_id = 'pi_cart_retry_1', status = 'paid';

select is(
  public.claim_cart('11111111-1111-4111-8111-111111111111') ->> 'outcome',
  'existing',
  'a paid checkout retry without route_id is still the same checkout'
);
select is(
  public.claim_cart('11111111-1111-4111-8111-111111111111') ->> 'order_id',
  (select order_id::text from seen),
  'the paid retry returns the same order'
);
select is(
  public.claim_cart('11111111-1111-4111-8111-111111111111') ->> 'stripe_payment_intent_id',
  'pi_cart_retry_1',
  'the paid retry returns the same PaymentIntent'
);
select is(
  public.claim_cart('11111111-1111-4111-8111-111111111111') ->> 'status',
  'paid',
  'the paid retry returns the same status'
);
select is(public.cart_orders(), 1, 'the paid retry does not insert a second order');

select is(public.claim_cart(null) ->> 'outcome', 'created', 'an older app can omit the attempt id');
select is(public.claim_cart(null) ->> 'outcome', 'existing', 'its retry without route_id finds that order');
select is(public.cart_orders(), 2, 'the derived retry is one more order, not two');

select ok(
  not has_function_privilege('authenticated', 'public.claim_retail_checkout(uuid,text,text,integer,text,jsonb)', 'execute')
    and has_function_privilege('service_role', 'public.claim_retail_checkout(uuid,text,text,integer,text,jsonb)', 'execute'),
  'members still cannot claim a checkout'
);

select * from finish();
rollback;
