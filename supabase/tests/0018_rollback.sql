-- Applies the 0018 rollback. Mirrored by 0018_rollback_body.sqlinc.

begin;
select plan(4);

\ir 0018_rollback_body.sqlinc

select hasnt_function('public', 'run_abandoned_cart_sweep', array[]::text[], 'the sweeper entry point is gone');
select hasnt_function('public', 'cancel_abandoned_retail_order', array['uuid', 'text'], 'the cancel rpc is gone');
select hasnt_table('private', 'cart_sweep_lease', 'the sweep lease is gone');
select hasnt_table('private', 'cart_sweep_run', 'the sweep heartbeat is gone');

select * from finish();
rollback;
