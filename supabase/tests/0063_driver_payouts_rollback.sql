-- Rollback for migration 0063, and applying it again. Local database only.

begin;
select no_plan();
\ir 0063_rollback_body.sqlinc
select hasnt_table('private', 'driver_ledger', 'rollback removes the ledger');
select hasnt_function('public', 'my_pay', 'and its screen');
select is((select count(*)::int from cron.job where jobname = 'driver-payouts'), 0, 'and the morning job');
\ir 0063_apply_body.sqlinc
select has_table('private', 'driver_ledger', 'and it applies again');
select * from finish();
rollback;
