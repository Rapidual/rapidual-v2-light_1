-- Rollback for migration 0064, and applying it again. Local database only.

begin;
select no_plan();
insert into public.shop_orders (id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents) values ('d6400000-0000-4000-8000-000000000009', gen_random_uuid(), '92660', 3000, 599, 775, 233);
insert into private.shop_payments (order_id, status, held_cents) values ('d6400000-0000-4000-8000-000000000009', 'held', 3832);
savepoint money;
\set ON_ERROR_STOP off
\ir 0064_rollback_body.sqlinc
\set ON_ERROR_STOP on
rollback to savepoint money;
select has_table('public', 'shop_orders', 'rollback refuses while money is held');
delete from private.shop_payments;
\ir 0148_rollback_body.sqlinc
\ir 0146_rollback_body.sqlinc
\ir 0137_rollback_body.sqlinc
\ir 0136_rollback_body.sqlinc
\ir 0135_rollback_body.sqlinc
\ir 0134_rollback_body.sqlinc
\ir 0133_rollback_body.sqlinc
\ir 0132_rollback_body.sqlinc
\ir 0131_rollback_body.sqlinc
-- As it was before 0131 added to it.
create temporary table before as select pg_get_functiondef('public.account_deletion_block_reason(uuid)'::regprocedure) as src;
\ir 0130_rollback_body.sqlinc
\ir 0129_rollback_body.sqlinc
\ir 0128_rollback_body.sqlinc
\ir 0127_rollback_body.sqlinc
\ir 0126_rollback_body.sqlinc
\ir 0125_rollback_body.sqlinc
\ir 0124_rollback_body.sqlinc
\ir 0123_rollback_body.sqlinc
\ir 0122_rollback_body.sqlinc
\ir 0121_rollback_body.sqlinc
\ir 0120_rollback_body.sqlinc
\ir 0104_rollback_body.sqlinc
\ir 0103_rollback_body.sqlinc
\ir 0093_rollback_body.sqlinc
drop policy if exists "customer reads own shop stops" on public.stops;
\ir 0067_rollback_body.sqlinc
\ir 0066_rollback_body.sqlinc
\ir 0065_rollback_body.sqlinc
\ir 0064_rollback_body.sqlinc
select hasnt_table('public', 'shop_orders', 'and works once it is settled');
select hasnt_table('private', 'shop_payments', 'with nothing left behind');
select is((select count(*)::int from cron.job where jobname = 'shop-orders'), 0, 'and no timer');
select unalike(pg_get_functiondef('public.account_deletion_block_reason(uuid)'::regprocedure), '%shop_order_open%', 'account deletion is as it was');
\ir 0064_apply_body.sqlinc
\ir 0065_apply_body.sqlinc
\ir 0066_apply_body.sqlinc
\ir 0067_apply_body.sqlinc
\ir 0104_apply_body.sqlinc
select is(pg_get_functiondef('public.account_deletion_block_reason(uuid)'::regprocedure), (select src from before), 'and it applies again');
select * from finish();
rollback;
