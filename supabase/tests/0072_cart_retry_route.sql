-- pgTAP for migration 0072. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

create function public.claim(p_attempt text, p_route text default null, p_qty int default 1) returns jsonb language sql as $$
  select public.claim_retail_checkout(public.t_user(1), p_attempt, p_route, 348 * p_qty, 'wm1:' || p_qty,
    jsonb_build_array(jsonb_build_object('product_id', 'wm1', 'retailer_id', 'walmart', 'name', 'Milk', 'qty', p_qty, 'unit_price_cents', 348)))
$$;
create function public.carts() returns int language sql as $$ select count(*)::int from public.retail_orders where user_id = public.t_user(1) $$;
create temp table seen (id text);

insert into seen select public.claim('11111111-1111-4111-8111-111111111111') ->> 'order_id';
select isnt((select route_id from public.retail_orders where id = (select id::uuid from seen)), null, 'the server fills in the route the app didn''t send');
select is(public.claim('11111111-1111-4111-8111-111111111111') ->> 'outcome', 'existing', 'the same checkout again is the same checkout');
select is(public.claim('11111111-1111-4111-8111-111111111111') ->> 'order_id', (select id from seen), 'and the same order');
select is(public.claim('11111111-1111-4111-8111-111111111111', p_qty => 2) ->> 'outcome', 'conflict', 'a different cart under the same id is still refused');
select is(public.claim('11111111-1111-4111-8111-111111111111', (select id from public.routes where id <> (select route_id from public.retail_orders where id = (select id::uuid from seen)) order by id limit 1)) ->> 'outcome', 'conflict', 'and so is a different route, when one is sent');
select is(public.carts(), 1, 'one order so far');

select is(public.claim(null) ->> 'outcome', 'created', 'an older app sends no id');
select is(public.claim(null) ->> 'outcome', 'existing', 'its retry finds the first one');
select is(public.carts(), 2, 'so it''s one more order, not two');

-- Again, and back.
\ir 0072_apply_body.sqlinc
select is(public.claim('11111111-1111-4111-8111-111111111111') ->> 'outcome', 'existing', 'running it again changes nothing');
\ir 0072_rollback_body.sqlinc
select is(public.claim('11111111-1111-4111-8111-111111111111') ->> 'outcome', 'conflict', 'rolling back brings the old body back');
select ok(not has_function_privilege('authenticated', 'public.claim_retail_checkout(uuid,text,text,integer,text,jsonb)', 'execute'), 'members still can''t call it');
select * from finish();
rollback;
