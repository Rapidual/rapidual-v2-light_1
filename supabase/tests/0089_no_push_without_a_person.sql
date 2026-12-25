-- pgTAP for migration 0089. Local database only.

begin;
select plan(9);

create function public.gone(p_kind text) returns uuid language plpgsql security definer as $$
declare v uuid := gen_random_uuid();
begin
  if p_kind = 'retail' then insert into public.retail_orders (id, status, subtotal_cents) values (v, 'paid', 1000); end if;
  return v;
end $$;
create temp table before as select (select count(*) from private.http_dispatch_errors) as errors, (select count(*) from public.push_dispatches) as pushes;
create temp table o as select public.gone('retail') as id;

select lives_ok($$ select public.dispatch_push(null, 'x:1', 'retail.delivered', '{}', 'home', '/orders/x') $$, 'no one to send to is not an error');
select lives_ok($$ update public.retail_orders set status = 'out_for_delivery' where id = (select id from o) $$, 'the order still moves');
select lives_ok($$ update public.retail_orders set status = 'delivered' where id = (select id from o) $$, 'and is delivered');
select is((select status::text from public.retail_orders where id = (select id from o)), 'delivered', 'it says so');
select is((select count(*) from private.http_dispatch_errors), (select errors from before), 'nothing lands in Ops');
select is((select count(*) from public.push_dispatches), (select pushes from before), 'nothing is queued');
select ok(not has_function_privilege('authenticated', 'public.dispatch_push(uuid, text, text, jsonb, text, text)', 'execute'), 'customers still can''t send a push');

\ir 0089_rollback_body.sqlinc
select throws_ok($$ select public.dispatch_push(null, 'x:2', 'retail.delivered', '{}', 'home', '/orders/x') $$, '23502', null, 'rolled back: as it was');
\ir 0089_apply_body.sqlinc
\ir 0089_apply_body.sqlinc
select lives_ok($$ select public.dispatch_push(null, 'x:3', 'retail.delivered', '{}', 'home', '/orders/x') $$, 'applied twice: fine');

select * from finish();
rollback;
