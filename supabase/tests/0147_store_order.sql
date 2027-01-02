-- pgTAP for migration 0147. Walmart and Costco sort ahead of the rest. Local database only.
begin;
select no_plan();
select is((select sort from public.chains where id = 'walmart'), 1, 'Walmart is first');
select is((select sort from public.chains where id = 'costco'), 2, 'and Costco is second');
select is((select string_agg(id, ',' order by sort, id) from public.chains where id in ('walmart', 'costco', 'target', 'cvs', 'sephora', 'best_buy', 'home_depot', 'dicks')), 'walmart,costco,target,cvs,sephora,best_buy,home_depot,dicks', 'then the rest keep their order');
select ok((select sort from public.chains where id = 'kohls') > (select sort from public.chains where id = 'dicks'), 'a store that is off still sorts after the launch stores');

\ir 0147_rollback_body.sqlinc
select is((select sort from public.chains where id = 'target'), 1, 'undo puts Target first again');
select is((select sort from public.chains where id = 'walmart'), 20, 'and Walmart back where it was');
\ir 0147_apply_body.sqlinc
select is((select sort from public.chains where id = 'walmart'), 1, 'and applying it again puts Walmart first');
select * from finish();
rollback;
