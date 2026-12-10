-- Applies the 0018 rollback. Mirrored by 0018_rollback_body.sqlinc.

begin;
select plan(3);

\ir 0018_rollback_body.sqlinc

select hasnt_function('public', 'run_abandoned_cart_sweep', array[]::text[], 'the sweeper entry point is gone');
select hasnt_function('public', 'list_abandoned_retail_orders', array[]::text[], 'the abandoned list is gone');
select hasnt_table('private', 'cart_sweep_lease', 'the sweep lease is gone');

select * from finish();
rollback;
